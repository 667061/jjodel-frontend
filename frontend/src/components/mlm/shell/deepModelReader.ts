/**
 * Reader adapter, D-layer -> plain data (architecture §5.1; reader contract §4.1, items 1-7; plan Task 14).
 * Reads raw D-records from `state.idlookup` (object -> features -> DValue.values; a slot's name is the `name` of
 * the DAttribute/DReference its DValue's `instanceof` points at; an object's MLM class is the `name` of its
 * DObject's `instanceof` class), not L-proxies, as useConformance's signature does. It never writes.
 * Imports from `joiner` are `import type` only, so it runs in node Vitest.
 */
import type { DState } from '../../../joiner';
import { MLM_LANGUAGE_VERSION } from '../../../model/mlm/languageSpec';
import { MLM_PRIMITIVES } from '../../../model/mlm/values';
import type { DataTypeRef, DeepElement, DeepModel, Id, MlmClass, StoredPotency } from '../../../model/mlm/types';
import { markerOf } from './mlmMarker';

type Raw = {
    id?: string; className?: string; name?: unknown; father?: string; instanceof?: unknown;
    objects?: unknown; features?: unknown; values?: unknown; literals?: unknown;
} | undefined;
type Lookup = Record<string, Raw>;

/** Increment 1 reads these classes; Cardinality objects are omitted (contract item 1). */
const READ_CLASSES: readonly MlmClass[] = ['Model', 'Clabject', 'Attribute', 'Reference'];

const lookupOf = (state: DState): Lookup => ((state?.idlookup ?? {}) as unknown as Lookup);
const ptr = (p: unknown): string | undefined => (Array.isArray(p) ? p[0] : p) as string | undefined;
const list = (p: unknown): string[] => (Array.isArray(p) ? p.filter((x): x is string => typeof x === 'string') : []);

/** The model's MLM objects in a stable order: depth first from `model.objects`, then through contained slot values. */
function mlmObjects(L: Lookup, modelId: Id): { id: Id; cls: MlmClass; rec: NonNullable<Raw> }[] {
    const out: { id: Id; cls: MlmClass; rec: NonNullable<Raw> }[] = [];
    const seen = new Set<string>();
    const visit = (id: string) => {
        if (seen.has(id)) return;
        const rec = L[id];
        if (rec?.className !== 'DObject') return;
        seen.add(id);
        const cls = L[ptr(rec.instanceof) ?? '']?.name as MlmClass | undefined;
        if (cls && READ_CLASSES.includes(cls)) out.push({ id, cls, rec });
        for (const vid of list(rec.features)) {
            for (const child of list(L[vid]?.values)) if (L[child]?.father === vid) visit(child);
        }
    };
    for (const id of list(L[modelId]?.objects)) visit(id);
    return out;
}

/** Slot name -> stored values of one object. */
function slotsOf(L: Lookup, rec: NonNullable<Raw>): Map<string, unknown[]> {
    const m = new Map<string, unknown[]>();
    for (const vid of list(rec.features)) {
        const v = L[vid];
        const name = L[ptr(v?.instanceof) ?? '']?.name;
        if (typeof name === 'string' && !m.has(name)) m.set(name, Array.isArray(v?.values) ? (v!.values as unknown[]) : []);
    }
    return m;
}

const first = (vals: unknown[] | undefined): unknown => (vals && vals.length > 0 ? vals[0] : undefined);

function int(v: unknown): number | null {
    if (v === undefined || v === null || v === '') return null;
    const n = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(n) ? n : null;
}

function bool(v: unknown): boolean | null {
    if (v === true || v === 'true') return true;
    if (v === false || v === 'false') return false;
    return null;
}

function str(v: unknown): string | null {
    return v === undefined || v === null ? null : String(v);
}

function enumRef(L: Lookup, id: Id): DataTypeRef {
    const rec = L[id];
    if (rec?.className !== 'DEnumerator') return { kind: 'unresolved', id };
    const literals = list(rec.literals).map((l) => L[l]?.name).filter((n): n is string => typeof n === 'string');
    return { kind: 'enum', id, name: String(rec.name ?? ''), literals };
}

/** Contract item 4: a primitive classifier by its Jjodel name, an enumerator with its literal names in order. */
function dataTypeOf(L: Lookup, id: unknown): DataTypeRef | null {
    if (typeof id !== 'string') return null;
    const rec = L[id];
    if (rec?.className === 'DEnumerator') return enumRef(L, id);
    if (rec && typeof rec.name === 'string' && MLM_PRIMITIVES.includes(rec.name)) return { kind: 'primitive', id, name: rec.name };
    return { kind: 'unresolved', id };
}

/** Contract item 5: the containment parent from Jjodel's `father` (a DValue's owner), null for a root object. */
function containerOf(L: Lookup, rec: NonNullable<Raw>): Id | null {
    const f = L[rec.father ?? ''];
    if (f?.className === 'DValue') return f.father ?? null;
    return null;
}

export function readDeepModel(state: DState, modelId: Id): DeepModel {
    const L = lookupOf(state);
    const elements = new Map<Id, DeepElement>();
    const order: Id[] = [];
    const enumerations = new Map<Id, DataTypeRef>();
    for (const { id, cls, rec } of mlmObjects(L, modelId)) {
        const s = slotsOf(L, rec);
        const base = {
            id, name: str(first(s.get('name'))) ?? '',
            pot: { start: int(first(s.get('start'))), end: int(first(s.get('end'))), depth: int(first(s.get('depth'))) } as StoredPotency,
            types: list(s.get('types')),
            container: containerOf(L, rec),
        };
        let el: DeepElement;
        if (cls === 'Model') {
            const owned = list(s.get('ownedEnumerations'));
            for (const e of owned) if (!enumerations.has(e)) enumerations.set(e, enumRef(L, e));
            el = { ...base, cls, level: int(first(s.get('level'))), elements: list(s.get('elements')), ownedEnumerations: owned };
        } else if (cls === 'Clabject') {
            el = { ...base, cls, isAbstract: bool(first(s.get('isAbstract'))), isMultiType: bool(first(s.get('isMultiType'))),
                supers: list(s.get('supers')), features: list(s.get('features')) };
        } else if (cls === 'Attribute') {
            el = { ...base, cls, dataType: dataTypeOf(L, first(s.get('type'))), value: str(first(s.get('value'))) };
        } else {
            el = { ...base, cls: 'Reference', target: (first(s.get('target')) as string | undefined) ?? null };
        }
        elements.set(id, el);
        order.push(id);
    }
    const mm = ptr(L[modelId]?.instanceof);
    const version = markerOf(state, modelId)?.version ?? (mm ? markerOf(state, mm)?.version : undefined) ?? MLM_LANGUAGE_VERSION;
    return { modelId, languageVersion: version, elements, order, enumerations };
}

/** Per MLM object: its id, class, father and the raw values of its slots; then the names and literals of the
 *  enumerators the model owns. Changes when the reader's output can change; ignores other models. */
export function deepModelSignature(state: DState, modelId: Id): string {
    const L = lookupOf(state);
    let sig = `${modelId};`;
    const enums = new Set<string>();
    for (const { id, cls, rec } of mlmObjects(L, modelId)) {
        sig += `${id}:${cls}:${rec.father ?? ''}`;
        for (const [name, vals] of slotsOf(L, rec)) {
            sig += `|${name}=${JSON.stringify(vals)}`;
            if (name === 'ownedEnumerations' || name === 'type') for (const v of list(vals)) enums.add(v);
        }
        sig += ';';
    }
    for (const e of enums) {
        const rec = L[e];
        sig += `e${e}=${String(rec?.name ?? '')}:${rec?.className ?? ''}:${list(rec?.literals).map((l) => L[l]?.name ?? '').join(',')};`;
    }
    return sig;
}
