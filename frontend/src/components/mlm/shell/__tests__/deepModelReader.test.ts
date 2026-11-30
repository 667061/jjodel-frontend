/**
 * Marker and D-layer reader (thesis plan Task 14; architecture §4.1 reader contract, §5.1, §6.1).
 * Runs in node Vitest on a hand-built DState fragment: plain records in `idlookup`, field names as in
 * LModelElement.tsx (DObject: father, instanceof, features, name; DValue: father, instanceof, values;
 * DModel: objects, instanceof, isMetamodel; DEnumerator: literals). A contained object's father is the
 * DValue of its container's containment slot.
 * Fixture: TC1a-sized (Thing -> Room -> room101) with an enumeration Kind used by Thing.kind and an
 * enumeration Size that no attribute uses.
 */
import { describe, expect, it } from 'vitest';
import type { DState } from '../../../../joiner';
import { MLM_LANGUAGE } from '../../../../model/mlm/languageSpec';
import { buildIndex } from '../../../../model/mlm/deepIndex';
import { planAddEnumeration } from '../../../../model/mlm/plans';
import type { DeepAttribute, DeepClabject, DeepLevel } from '../../../../model/mlm/types';
import { deepModelSignature, readDeepModel } from '../deepModelReader';
import { isMlmLanguage, isMlmModel, markerOf } from '../mlmMarker';

/** A raw D-record: every record has an id and a className; the other fields are read as unknown. */
type Rec = Record<string, unknown> & { id: string; className: string };
/** A `_state.mlm` value as stored, well-formed or not. */
type Marker = Record<string, unknown>;
type Slots = Record<string, unknown[]>;

const ATTRS = ['start', 'end', 'depth', 'name', 'level', 'isAbstract', 'isMultiType', 'value', 'min', 'max'];
const REFS = ['types', 'elements', 'ownedEnumerations', 'card', 'supers', 'features', 'target', 'type'];
const CLASSES = ['DeepElement', 'TypedElement', 'Model', 'ModelElement', 'Cardinality', 'Clabject', 'Feature', 'Reference', 'Attribute'];
const NONE = { start: null, end: null, depth: null };

interface Opts { mmMarker?: Marker | null; mmName?: string; m1Marker?: Marker | null; m1IsMetamodel?: boolean; tweak?: (b: Builder) => void }

/** The ids listed in a record's array field (`objects`, `values`), for the builder to append to. */
const listOf = (r: Rec, field: string): string[] => r[field] as string[];

class Builder {
    idl: Record<string, Rec> = {};
    put(r: Rec): string { this.idl[r.id] = r; return r.id; }
    /** A DObject of MLM class `cls` with one DValue per slot; `father` is the model id or `<container>#<slot>`. */
    obj(id: string, cls: string, father: string, slots: Slots, jjName?: string): string {
        const features = Object.keys(slots).map((s) => this.put({ id: `${id}#${s}`, className: 'DValue', father: id, instanceof: `feat/${s}`, values: [...slots[s]] }));
        this.put({ id, className: 'DObject', name: jjName ?? id, father, instanceof: `cls/${cls}`, features });
        const f = this.idl[father];
        if (f?.className === 'DModel') listOf(f, 'objects').push(id);
        else if (f?.className === 'DValue') listOf(f, 'values').push(id);
        return id;
    }
    slot(id: string, s: string): Rec { return this.idl[`${id}#${s}`]; }
}

const pot = (s: unknown[], e: unknown[], d: unknown[]): Slots => ({ start: s, end: e, depth: d });

function build(o: Opts = {}): { b: Builder; state: DState } {
    const b = new Builder();
    const mmMarker = o.mmMarker === undefined ? { language: MLM_LANGUAGE, version: 1, role: 'language' } : o.mmMarker;
    b.put({ id: 'mm', className: 'DModel', name: o.mmName ?? 'MLM language', isMetamodel: true, objects: [], packages: ['mm/pkg'], _state: mmMarker ? { mlm: mmMarker } : {} });
    b.put({ id: 'mm/pkg', className: 'DPackage', name: 'default', father: 'mm' });
    for (const c of CLASSES) b.put({ id: `cls/${c}`, className: 'DClass', name: c, father: 'mm/pkg' });
    for (const a of ATTRS) b.put({ id: `feat/${a}`, className: 'DAttribute', name: a });
    for (const r of REFS) b.put({ id: `feat/${r}`, className: 'DReference', name: r });
    for (const p of ['EString', 'EInt', 'EDouble', 'EBoolean', 'EVoid']) b.put({ id: `prim/${p}`, className: 'DClass', name: p });
    b.put({ id: 'm1', className: 'DModel', name: 'TC1a', isMetamodel: o.m1IsMetamodel ?? false, instanceof: 'mm', objects: [], packages: ['m1/mlmTypes'],
        _state: o.m1Marker ? { mlm: o.m1Marker } : {} });
    b.put({ id: 'm1/mlmTypes', className: 'DPackage', name: 'mlmTypes', father: 'm1' });
    b.put({ id: 'enum/Kind', className: 'DEnumerator', name: 'Kind', father: 'm1/mlmTypes', literals: ['lit/office', 'lit/lab'] });
    b.put({ id: 'lit/office', className: 'DEnumLiteral', name: 'office', father: 'enum/Kind' });
    b.put({ id: 'lit/lab', className: 'DEnumLiteral', name: 'lab', father: 'enum/Kind' });
    b.put({ id: 'enum/Size', className: 'DEnumerator', name: 'Size', father: 'm1/mlmTypes', literals: ['lit/small'] });
    b.put({ id: 'lit/small', className: 'DEnumLiteral', name: 'small', father: 'enum/Size' });

    // O0: Thing (1-1-2) with number: EInt and kind: Kind; a Cardinality in Thing.card (increment 2, omitted).
    b.obj('O0', 'Model', 'm1', { name: ['O0'], level: [0], ...pot([], [], []), types: [], elements: [], ownedEnumerations: ['enum/Kind', 'enum/Size'] });
    b.obj('Thing', 'Clabject', 'O0#elements', { name: ['Thing'], ...pot([1], [1], [2]), types: [], isAbstract: [], isMultiType: [], supers: [], features: [], card: [] });
    b.obj('Thing.number', 'Attribute', 'Thing#features', { name: ['number'], ...pot([1], [1], [2]), types: [], type: ['prim/EInt'], value: [] });
    b.obj('Thing.kind', 'Attribute', 'Thing#features', { name: ['kind'], ...pot([1], [1], [2]), types: [], type: ['enum/Kind'], value: [] });
    b.obj('Thing.card', 'Cardinality', 'Thing#card', { ...pot([], [], []), min: [], max: [] });
    // O1: Room : Thing (1-1-1), its field number; a partly filled potency on O1 itself.
    b.obj('O1', 'Model', 'm1', { name: ['O1'], level: [1], ...pot([1], [], []), types: ['O0'], elements: [], ownedEnumerations: [] });
    b.obj('Room', 'Clabject', 'O1#elements', { name: ['Room'], ...pot([1], [1], [1]), types: ['Thing'], isAbstract: [false], isMultiType: [], supers: [], features: [] });
    b.obj('Room.number', 'Attribute', 'Room#features', { name: ['number'], ...pot([1], [1], [1]), types: ['Thing.number'], type: ['prim/EInt'], value: [] });
    // O2: room101 : Room with a slot number = "101" (depth-0 stores 1-1-0).
    b.obj('O2', 'Model', 'm1', { name: ['O2'], level: [2], ...pot([], [], []), types: ['O1'], elements: [], ownedEnumerations: [] });
    b.obj('room101', 'Clabject', 'O2#elements', { name: ['room101'], ...pot([1], [1], [0]), types: ['Room'], isAbstract: [], isMultiType: [], supers: [], features: [] });
    b.obj('room101.number', 'Attribute', 'room101#features', { name: ['number'], ...pot([1], [1], [0]), types: ['Room.number'], type: ['prim/EInt'], value: ['101'] });

    // An unrelated two-level model with one object (signature test).
    b.put({ id: 'other', className: 'DModel', name: 'persons', isMetamodel: false, instanceof: 'otherMm', objects: [], _state: {} });
    b.put({ id: 'otherMm', className: 'DModel', name: 'persons_mm', isMetamodel: true, objects: [], _state: {} });
    b.put({ id: 'feat/age', className: 'DAttribute', name: 'age' });
    b.put({ id: 'alice#age', className: 'DValue', father: 'alice', instanceof: 'feat/age', values: [42] });
    b.put({ id: 'alice', className: 'DObject', name: 'alice', father: 'other', instanceof: 'cls/Person', features: ['alice#age'] });
    listOf(b.idl.other, 'objects').push('alice');

    o.tweak?.(b);
    return { b, state: { idlookup: b.idl } as unknown as DState };
}

const read = (o?: Opts) => readDeepModel(build(o).state, 'm1');

describe('readDeepModel (reader contract, architecture §4.1)', () => {
    it('reads a clabject with potency, types and container', () => {
        const m = read();
        const room = m.elements.get('Room') as DeepClabject;
        expect(room).toMatchObject({ id: 'Room', cls: 'Clabject', name: 'Room', pot: { start: 1, end: 1, depth: 1 }, types: ['Thing'], container: 'O1', features: ['Room.number'], supers: [], isAbstract: false });
        expect(m.elements.get('Room.number')).toMatchObject({ cls: 'Attribute', container: 'Room', types: ['Thing.number'] });
        expect(m.elements.get('O1')).toMatchObject({ cls: 'Model', level: 1, container: null, types: ['O0'], elements: ['Room'] });
        expect(m.modelId).toBe('m1');
        expect(m.languageVersion).toBe(1);
    });

    it('reads an empty potency as NONE and empty booleans as null', () => {
        const m = read();
        expect(m.elements.get('O0')!.pot).toEqual(NONE);
        expect(m.elements.get('O1')!.pot).toEqual({ start: 1, end: null, depth: null }); // partly filled: passed through (WF-9 reports it)
        const thing = m.elements.get('Thing') as DeepClabject;
        expect([thing.isAbstract, thing.isMultiType]).toEqual([null, null]);
        expect((m.elements.get('Thing.number') as DeepAttribute).value).toBeNull();
        expect((m.elements.get('room101.number') as DeepAttribute).value).toBe('101');
    });

    it('resolves a primitive data type and an enumerator with its literals', () => {
        const m = read();
        expect((m.elements.get('Thing.number') as DeepAttribute).dataType).toEqual({ kind: 'primitive', id: 'prim/EInt', name: 'EInt' });
        expect((m.elements.get('Thing.kind') as DeepAttribute).dataType).toEqual({ kind: 'enum', id: 'enum/Kind', name: 'Kind', literals: ['office', 'lab'] });
    });

    it('keeps dangling type ids (Review Focus 2)', () => {
        const m = read({ tweak: (b) => {
            b.slot('room101', 'types').values = ['Room', 'gone/1'];
            b.slot('room101.number', 'type').values = ['gone/type'];
        } });
        expect(m.elements.get('room101')!.types).toEqual(['Room', 'gone/1']);
        expect((m.elements.get('room101.number') as DeepAttribute).dataType).toEqual({ kind: 'unresolved', id: 'gone/type' });
        expect(() => buildIndex(m)).not.toThrow();
    });

    it('leaves Cardinality objects out (contract item 1)', () => {
        const m = read();
        expect(m.elements.has('Thing.card')).toBe(false);
        expect([...m.elements.keys()].sort()).toEqual(['O0', 'O1', 'O2', 'Room', 'Room.number', 'Thing', 'Thing.kind', 'Thing.number', 'room101', 'room101.number']);
        expect(new Set(m.order)).toEqual(new Set(m.elements.keys()));
    });

    it('contract item 7: an enumeration no attribute uses reaches enumerations, and planAddEnumeration sees its name', () => {
        const m = read();
        expect(m.enumerations?.get('enum/Size')).toEqual({ kind: 'enum', id: 'enum/Size', name: 'Size', literals: ['small'] });
        expect(m.enumerations?.get('enum/Kind')).toEqual({ kind: 'enum', id: 'enum/Kind', name: 'Kind', literals: ['office', 'lab'] });
        const r = planAddEnumeration(m, buildIndex(m), { levelId: 'O0', name: 'Size', literals: ['large'] });
        expect(r.ok).toBe(false);
    });

    it('signature changes when a value changes and not when an unrelated object changes', () => {
        const { b, state } = build();
        const s0 = deepModelSignature(state, 'm1');
        b.slot('room101.number', 'value').values = ['102'];
        const s1 = deepModelSignature({ idlookup: { ...b.idl } } as unknown as DState, 'm1');
        expect(s1).not.toBe(s0);
        b.idl['alice#age'] = { ...b.idl['alice#age'], values: [43] };
        b.idl.alice = { ...b.idl.alice, name: 'alicia' };
        const s2 = deepModelSignature({ idlookup: { ...b.idl } } as unknown as DState, 'm1');
        expect(s2).toBe(s1);
    });

    it('signature changes when only the language version changes', () => {
        const v1 = build();
        const v2 = build({ mmMarker: { language: MLM_LANGUAGE, version: 2, role: 'language' } });
        expect(readDeepModel(v2.state, 'm1').languageVersion).toBe(2);
        expect(deepModelSignature(v2.state, 'm1')).not.toBe(deepModelSignature(v1.state, 'm1'));
    });

    it('reads an object of the model that DModel.objects does not list (the father-chain fallback)', () => {
        const m = read({ tweak: (b) => { b.slot('O2', 'elements').values = []; } });
        expect(m.elements.get('room101')).toMatchObject({ cls: 'Clabject', container: 'O2', types: ['Room'] });
        expect(m.elements.get('room101.number')).toMatchObject({ cls: 'Attribute', container: 'room101' });
        expect((m.elements.get('O2') as DeepLevel).elements).toEqual([]);
        expect(m.elements.has('alice')).toBe(false);
    });

    it('follows instanceof in the form the store writes (a string) and in no other: an array or an orphan\'s "" is not followed', () => {
        // The store form: every fixture pointer is a string, and the reader resolves classes and slot names through it.
        expect((read().elements.get('room101') as DeepClabject).cls).toBe('Clabject');
        // An orphaned object (common/Dummy.ts writes instanceof '') has no MLM class and is left out.
        expect(read({ tweak: (b) => { b.idl.room101.instanceof = ''; } }).elements.has('room101')).toBe(false);
        // An array-form pointer is not a form the D-layer writes, so it is not followed.
        expect(read({ tweak: (b) => { b.idl.room101.instanceof = ['cls/Clabject']; } }).elements.has('room101')).toBe(false);
        const arraySlot = read({ tweak: (b) => { b.slot('room101', 'name').instanceof = ['feat/name']; } });
        expect(arraySlot.elements.get('room101')!.name).toBe('');
        // An array-form metamodel pointer on the model: the language version falls back to the default.
        const { state } = build({ mmMarker: { language: MLM_LANGUAGE, version: 2, role: 'language' }, tweak: (b) => { b.idl.m1.instanceof = ['mm']; } });
        expect(readDeepModel(state, 'm1').languageVersion).toBe(1);
    });

    it('Q14.1: a potency slot holding the text "1" reads as the number 1', () => {
        const m = read({ tweak: (b) => { b.slot('Room', 'start').values = ['1']; } });
        expect(m.elements.get('Room')!.pot.start).toBe(1);
    });

    it('QR.1: only plain integer text reads as a number; "1.5" and " 1 " read as empty', () => {
        const m = read({ tweak: (b) => { b.slot('Room', 'start').values = ['1.5']; b.slot('Room', 'end').values = [' 1 ']; b.slot('Room', 'depth').values = ['-1']; } });
        expect(m.elements.get('Room')!.pot).toEqual({ start: null, end: null, depth: -1 });
    });

    it('Q14.3: an empty name slot reads as "", not the Jjodel object name', () => {
        const m = read({ tweak: (b) => { b.slot('Room', 'name').values = []; b.idl.Room.name = 'Room'; } });
        expect(m.elements.get('Room')!.name).toBe('');
    });

    it('Q14.4: a boolean slot holding the text "true" reads as true', () => {
        const m = read({ tweak: (b) => { b.slot('Room', 'isAbstract').values = ['true']; } });
        expect((m.elements.get('Room') as DeepClabject).isAbstract).toBe(true);
    });

    it('the reader never writes (contract item 6)', () => {
        const { b, state } = build();
        const before = JSON.stringify(b.idl);
        readDeepModel(state, 'm1');
        deepModelSignature(state, 'm1');
        expect(JSON.stringify(b.idl)).toBe(before);
    });

    it('reads a level with its elements and ownedEnumerations as stored', () => {
        const o0 = read().elements.get('O0') as DeepLevel;
        expect(o0).toMatchObject({ level: 0, elements: ['Thing'], ownedEnumerations: ['enum/Kind', 'enum/Size'], types: [] });
    });
});

describe('mlmMarker (architecture §6.1, Review Focus 5)', () => {
    it('Review Focus 5: a metamodel named "MLM language" without the marker is not MLM', () => {
        const { state } = build({ mmMarker: null, mmName: 'MLM language' });
        expect(isMlmModel(state, 'm1')).toBe(false);
        expect(isMlmLanguage(state, 'mm')).toBe(false);
        expect(markerOf(state, 'mm')).toBeNull();
    });

    it('marker on the metamodel makes its M1 model MLM', () => {
        const { state } = build();
        expect(isMlmModel(state, 'm1')).toBe(true);
        expect(markerOf(state, 'mm')).toEqual({ language: MLM_LANGUAGE, version: 1, role: 'language' });
    });

    it('the M1 model\'s own deepModel marker makes it MLM; a metamodel never is an MLM model', () => {
        const own = build({ mmMarker: null, m1Marker: { language: MLM_LANGUAGE, version: 1, role: 'deepModel' } }).state;
        expect(isMlmModel(own, 'm1')).toBe(true);
        const m2 = build({ mmMarker: null, m1IsMetamodel: true, m1Marker: { language: MLM_LANGUAGE, version: 1, role: 'deepModel' } }).state;
        expect(isMlmModel(m2, 'm1')).toBe(false);
        expect(isMlmModel(build().state, 'mm')).toBe(false);
    });

    it('isMlmLanguage is true for the marked metamodel only', () => {
        const { state } = build({ m1Marker: { language: MLM_LANGUAGE, version: 1, role: 'deepModel' } });
        expect(isMlmLanguage(state, 'mm')).toBe(true);
        expect(isMlmLanguage(state, 'm1')).toBe(false);
        expect(isMlmLanguage(state, 'otherMm')).toBe(false);
        expect(isMlmModel(state, 'other')).toBe(false);
    });

    it('a marker of another language is not an MLM marker', () => {
        const { state } = build({ mmMarker: { language: 'other-lang', version: 1, role: 'language' } });
        expect(markerOf(state, 'mm')).toBeNull();
        expect(isMlmModel(state, 'm1')).toBe(false);
    });

    it('Q14.2: a language marker of version 2 still makes the M1 model MLM', () => {
        const { state } = build({ mmMarker: { language: MLM_LANGUAGE, version: 2, role: 'language' } });
        expect(isMlmModel(state, 'm1')).toBe(true);
    });

    it('a marker whose version is NaN or Infinity is no marker', () => {
        for (const version of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
            const { state } = build({ mmMarker: { language: MLM_LANGUAGE, version, role: 'language' } });
            expect(markerOf(state, 'mm')).toBeNull();
            expect(isMlmModel(state, 'm1')).toBe(false);
        }
    });

    it('an array-form metamodel pointer is not followed: the model is MLM only through its own marker', () => {
        const arr = build({ tweak: (b) => { b.idl.m1.instanceof = ['mm']; } }).state;
        expect(isMlmModel(arr, 'm1')).toBe(false);
        const own = build({ m1Marker: { language: MLM_LANGUAGE, version: 1, role: 'deepModel' }, tweak: (b) => { b.idl.m1.instanceof = ['mm']; } }).state;
        expect(isMlmModel(own, 'm1')).toBe(true);
    });
});
