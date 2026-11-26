import { describe, expect, it } from 'vitest';
import type { DState } from '../../../../joiner';
import { deepModelSignature, readDeepModel } from '../deepModelReader';
import { isMlmLanguage, isMlmModel, markerOf } from '../mlmMarker';
import { buildIndex } from '../../../../model/mlm/deepIndex';
import { planAddEnumeration } from '../../../../model/mlm/plans';
import { MLM_LANGUAGE } from '../../../../model/mlm/languageSpec';

/*
 * A hand-built DState fragment: raw D-records in `idlookup`, with the field names of LModelElement.tsx
 * (DModel: objects, instanceof, isMetamodel, packages; DObject: father, instanceof, features, name;
 * DValue: father, instanceof, values; DEnumerator: literals) and `_state` (joiner/classes.ts).
 * The language metamodel has the classes Model, Clabject, Attribute; its features are DAttribute and
 * DReference records looked up by `name`, as in Jjodel, where a DValue's `instanceof` is the feature.
 * The M1 model is TC1a-sized: O0 (level 0) holds Thing; O1 (level 1, typed by O0) holds Room : Thing with
 * the field `area : EDouble` and its slot value.
 */
type Rec = Record<string, unknown> & { id: string; className: string };

const FEATURES = ['start', 'end', 'depth', 'name', 'level', 'isAbstract', 'isMultiType', 'value'] as const;
const REFS = ['types', 'elements', 'ownedEnumerations', 'supers', 'features', 'type', 'target'] as const;
const SLOTS: Record<string, readonly string[]> = {
    Model: ['start', 'end', 'depth', 'name', 'types', 'level', 'elements', 'ownedEnumerations'],
    Clabject: ['start', 'end', 'depth', 'name', 'types', 'isAbstract', 'isMultiType', 'supers', 'features'],
    Attribute: ['start', 'end', 'depth', 'name', 'types', 'value', 'type'],
};

interface Builder { state: DState; lookup: Record<string, Rec>; mmId: string; m1Id: string; obj: (id: string) => Rec; slot: (obj: string, name: string) => Rec }

/** Builds the fragment; `withMarker` false leaves the metamodel without `_state.mlm`. */
function build(opts: { withMarker?: boolean; mmName?: string } = {}): Builder {
    const lookup: Record<string, Rec> = {};
    const put = (r: Rec) => { lookup[r.id] = r; return r; };
    const mmId = 'mm';
    const m1Id = 'm1';
    put({ id: mmId, className: 'DModel', name: opts.mmName ?? 'MLM language', isMetamodel: true, packages: ['pkg'], objects: [],
        _state: opts.withMarker === false ? {} : { mlm: { language: MLM_LANGUAGE, version: 1, role: 'language' } } });
    put({ id: 'pkg', className: 'DPackage', name: 'default', father: mmId, classes: ['cls_Model', 'cls_Clabject', 'cls_Attribute'] });
    for (const f of FEATURES) put({ id: `f_${f}`, className: 'DAttribute', name: f, father: 'cls_Model' });
    for (const r of REFS) put({ id: `f_${r}`, className: 'DReference', name: r, father: 'cls_Model' });
    for (const c of ['Model', 'Clabject', 'Attribute']) put({ id: `cls_${c}`, className: 'DClass', name: c, father: 'pkg' });
    // Primitive classifiers and an enumeration in the M1 package mlmTypes (E1).
    put({ id: 'prim_EDouble', className: 'DClass', name: 'EDouble' });
    put({ id: 'tpkg', className: 'DPackage', name: 'mlmTypes', father: m1Id, enumerators: ['enum_Mat', 'enum_Unused'] });
    put({ id: 'enum_Mat', className: 'DEnumerator', name: 'FrameMaterial', father: 'tpkg', literals: ['lit_steel', 'lit_carbon'] });
    put({ id: 'lit_steel', className: 'DEnumLiteral', name: 'steel', father: 'enum_Mat' });
    put({ id: 'lit_carbon', className: 'DEnumLiteral', name: 'carbon', father: 'enum_Mat' });
    put({ id: 'enum_Unused', className: 'DEnumerator', name: 'Colour', father: 'tpkg', literals: ['lit_red'] });
    put({ id: 'lit_red', className: 'DEnumLiteral', name: 'red', father: 'enum_Unused' });
    put({ id: m1Id, className: 'DModel', name: 'Bicycle', isMetamodel: false, instanceof: mmId, packages: ['tpkg'], objects: ['O0', 'O1'], _state: {} });

    /** One DObject of class `cls` with a DValue per slot; `vals` gives the stored values by slot name. */
    const object = (id: string, cls: string, father: string, vals: Record<string, unknown[]>) => {
        const features = SLOTS[cls].map((s) => {
            const vid = `${id}.${s}`;
            put({ id: vid, className: 'DValue', father: id, instanceof: `f_${s}`, values: vals[s] ?? [] });
            return vid;
        });
        put({ id, className: 'DObject', name: (vals.name?.[0] as string) ?? id, father, instanceof: `cls_${cls}`, features, _state: {} });
    };
    object('O0', 'Model', m1Id, { name: ['O0'], level: [0], elements: ['Thing'], ownedEnumerations: ['enum_Mat', 'enum_Unused'] });
    object('Thing', 'Clabject', 'O0.elements', { name: ['Thing'], start: [1], end: [1], depth: [2] });
    object('O1', 'Model', m1Id, { name: ['O1'], level: [1], types: ['O0'], elements: ['Room'], start: [1], end: [1], depth: [1] });
    object('Room', 'Clabject', 'O1.elements', { name: ['Room'], types: ['Thing', 'gone_404'], start: [1], end: [1], depth: [1],
        isAbstract: [true], features: ['area', 'mat'] });
    object('area', 'Attribute', 'Room.features', { name: ['area'], start: [1], end: [1], depth: [0], type: ['prim_EDouble'], value: ['920.0'] });
    object('mat', 'Attribute', 'Room.features', { name: ['mat'], type: ['enum_Mat'] });
    // An unrelated object of another model.
    put({ id: 'other', className: 'DModel', name: 'other', isMetamodel: false, instanceof: 'mm2', objects: ['x1'] });
    put({ id: 'x1', className: 'DObject', name: 'x1', father: 'other', features: ['x1.v'], instanceof: 'cx' });
    put({ id: 'x1.v', className: 'DValue', father: 'x1', instanceof: 'fx', values: [1] });

    const state = { idlookup: lookup } as unknown as DState;
    return { state, lookup, mmId, m1Id, obj: (i) => lookup[i], slot: (o, n) => lookup[`${o}.${n}`] };
}

describe('deepModelReader (architecture §4.1 reader contract, §5.1)', () => {
    it('reads a clabject with potency, types and container', () => {
        const b = build();
        const m = readDeepModel(b.state, b.m1Id);
        const room = m.elements.get('Room');
        expect(room).toEqual({ id: 'Room', cls: 'Clabject', name: 'Room', pot: { start: 1, end: 1, depth: 1 }, types: ['Thing', 'gone_404'],
            container: 'O1', isAbstract: true, isMultiType: null, supers: [], features: ['area', 'mat'] });
        expect(m.elements.get('O0')).toMatchObject({ cls: 'Model', level: 0, container: null, elements: ['Thing'], ownedEnumerations: ['enum_Mat', 'enum_Unused'] });
        expect(m.elements.get('area')).toMatchObject({ cls: 'Attribute', container: 'Room', value: '920.0', pot: { start: 1, end: 1, depth: 0 } });
        expect(m.modelId).toBe('m1');
        expect(m.languageVersion).toBe(1);
        expect([...m.order].sort()).toEqual(['O0', 'O1', 'Room', 'Thing', 'area', 'mat']);
        expect(m.elements.has('x1')).toBe(false);
    });

    it('reads an empty potency as NONE and empty booleans as null', () => {
        const b = build();
        const m = readDeepModel(b.state, b.m1Id);
        expect(m.elements.get('O0')!.pot).toEqual({ start: null, end: null, depth: null });
        expect(m.elements.get('mat')!.pot).toEqual({ start: null, end: null, depth: null });
        expect(m.elements.get('Thing')).toMatchObject({ isAbstract: null, isMultiType: null });
        expect(m.elements.get('mat')).toMatchObject({ value: null });
        // A partly filled potency is passed through (contract item 2; WF-9 reports it).
        (b.slot('Thing', 'end').values as unknown[]) = [];
        expect(readDeepModel(b.state, b.m1Id).elements.get('Thing')!.pot).toEqual({ start: 1, end: null, depth: 2 });
    });

    it('resolves a primitive data type and an enumerator with its literals', () => {
        const b = build();
        const m = readDeepModel(b.state, b.m1Id);
        expect(m.elements.get('area')).toMatchObject({ dataType: { kind: 'primitive', id: 'prim_EDouble', name: 'EDouble' } });
        expect(m.elements.get('mat')).toMatchObject({ dataType: { kind: 'enum', id: 'enum_Mat', name: 'FrameMaterial', literals: ['steel', 'carbon'] } });
        // Not a known primitive, and not an enumerator: unresolved. An empty type slot: null.
        b.lookup.prim_EDouble.name = 'Person';
        (b.slot('mat', 'type').values as unknown[]) = [];
        const m2 = readDeepModel(b.state, b.m1Id);
        expect(m2.elements.get('area')).toMatchObject({ dataType: { kind: 'unresolved', id: 'prim_EDouble' } });
        expect(m2.elements.get('mat')).toMatchObject({ dataType: null });
    });

    it('keeps dangling type ids (Review Focus 2)', () => {
        const b = build();
        (b.slot('area', 'type').values as unknown[]) = ['deleted_type'];
        const m = readDeepModel(b.state, b.m1Id);
        expect(m.elements.get('Room')!.types).toEqual(['Thing', 'gone_404']);
        expect(m.elements.get('area')).toMatchObject({ dataType: { kind: 'unresolved', id: 'deleted_type' } });
    });

    it('fills enumerations with every enumeration a Model owns, used or not (contract item 7, S1 review item 4)', () => {
        const b = build();
        const m = readDeepModel(b.state, b.m1Id);
        expect(m.enumerations?.get('enum_Unused')).toEqual({ kind: 'enum', id: 'enum_Unused', name: 'Colour', literals: ['red'] });
        expect(m.enumerations?.get('enum_Mat')).toMatchObject({ kind: 'enum', name: 'FrameMaterial' });
        const plan = planAddEnumeration(m, buildIndex(m), { levelId: 'O0', name: 'Colour', literals: ['blue'] });
        expect(plan.ok).toBe(false);
    });

    it('signature changes when a value changes and not when an unrelated object changes', () => {
        const b = build();
        const s0 = deepModelSignature(b.state, b.m1Id);
        (b.slot('x1', 'v') ?? b.lookup['x1.v']).values = [2];
        expect(deepModelSignature(b.state, b.m1Id)).toBe(s0);
        (b.slot('area', 'value').values as unknown[]) = ['921.0'];
        expect(deepModelSignature(b.state, b.m1Id)).not.toBe(s0);
    });

    it('never writes (contract item 6)', () => {
        const b = build();
        const before = JSON.stringify(b.lookup);
        readDeepModel(b.state, b.m1Id);
        deepModelSignature(b.state, b.m1Id);
        expect(JSON.stringify(b.lookup)).toBe(before);
    });
});

describe('mlmMarker (architecture §6.1; Review Focus 5)', () => {
    it('Review Focus 5: a metamodel named "MLM language" without the marker is not MLM', () => {
        const b = build({ withMarker: false });
        expect(isMlmModel(b.state, b.m1Id)).toBe(false);
        expect(isMlmLanguage(b.state, b.mmId)).toBe(false);
    });

    it('marker on the metamodel makes its M1 model MLM', () => {
        const b = build({ mmName: 'some other name' });
        expect(isMlmModel(b.state, b.m1Id)).toBe(true);
        expect(isMlmLanguage(b.state, b.mmId)).toBe(true);
        expect(markerOf(b.state, b.mmId)).toEqual({ language: MLM_LANGUAGE, version: 1, role: 'language' });
    });

    it("the model's own deepModel marker makes it MLM", () => {
        const b = build({ withMarker: false });
        b.lookup[b.m1Id]._state = { mlm: { language: MLM_LANGUAGE, version: 1, role: 'deepModel' } };
        expect(isMlmModel(b.state, b.m1Id)).toBe(true);
        expect(isMlmLanguage(b.state, b.m1Id)).toBe(false);
    });

    it('the language metamodel itself is not a deep model, and a marker of another language is no marker', () => {
        const b = build();
        expect(isMlmModel(b.state, b.mmId)).toBe(false);
        b.lookup[b.mmId]._state = { mlm: { language: 'other-language', version: 1, role: 'language' } };
        expect(markerOf(b.state, b.mmId)).toBeNull();
        expect(isMlmModel(b.state, b.m1Id)).toBe(false);
        expect(isMlmModel(b.state, 'no-such-id')).toBe(false);
        expect(isMlmLanguage(b.state, 'no-such-id')).toBe(false);
    });
});
