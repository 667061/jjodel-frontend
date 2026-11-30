/**
 * Reader adapter, D-layer -> plain DeepModel (architecture §5.1; reader contract items 1-7 of §4.1; plan Task 14).
 * Reads raw D-records from `state.idlookup` (object -> features -> DValue.values; a slot's name is the name of the
 * DAttribute/DReference its DValue.instanceof points at; an object's MLM class is the name of its DObject.instanceof
 * class). Every `instanceof` is read with `pointerOf` (mlmMarker.ts). Imports from `joiner` with `import type` only,
 * so it runs in node Vitest. It never writes.
 * Lexical forms (Elias, 2026-11-30): an int slot holding the text "1" reads as 1 (Q14.1), other text such as "1.5" or
 * " 1 " as null (QR.1); a boolean slot holding the
 * text "true"/"false" reads as a boolean (Q14.4); an empty name slot reads as "" (Q14.3).
 */
import type { DState } from '../../../joiner';
import { MLM_LANGUAGE_VERSION } from '../../../model/mlm/languageSpec';
import type { DataTypeRef, DeepElement, DeepModel, Id, MlmClass, StoredPotency } from '../../../model/mlm/types';
import { MLM_PRIMITIVES } from '../../../model/mlm/values';
import { markerOf, pointerOf } from './mlmMarker';

type Rec = { id?: string; className?: string; name?: unknown; father?: unknown; instanceof?: unknown; features?: unknown; values?: unknown; objects?: unknown; literals?: unknown };
type Lookup = Record<string, Rec | undefined>;

/** Classes the reader keeps; Cardinality is omitted in increment 1 (contract item 1). */
const READ: readonly string[] = ['Model', 'Clabject', 'Attribute', 'Reference'];
const MAX_DEPTH = 200;

const lookupOf = (state: DState): Lookup => ((state?.idlookup ?? {}) as unknown) as Lookup;
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const str = (x: unknown): string | undefined => (typeof x === 'string' ? x : undefined);

/** The name of the record an `instanceof` points at (a DObject's class, a DValue's feature). */
const typeNameOf = (idl: Lookup, d: Rec | undefined): string | undefined => {
    const t = pointerOf(d?.instanceof);
    return t ? str(idl[t]?.name) : undefined;
};

/** True when the record's father chain reaches the model (cycle-safe). */
function inModel(idl: Lookup, d: Rec, modelId: Id): boolean {
    let cur: Rec | undefined = d;
    for (let n = 0; cur && n < MAX_DEPTH; n++) {
        if (cur.id === modelId) return true;
        const f = str(cur.father);
        cur = f ? idl[f] : undefined;
    }
    return false;
}

/** The model's DObjects in a stable order: depth first from `DModel.objects`, children in the order of their
 *  container's slots and values; then any object of the model the walk did not reach, in lookup order. */
function objectsOf(idl: Lookup, modelId: Id): Rec[] {
    const model = idl[modelId];
    if (!model || model.className !== 'DModel') return [];
    const out: Rec[] = [];
    const seen = new Set<string>();
    const visit = (id: unknown, depth: number): void => {
        const d = typeof id === 'string' ? idl[id] : undefined;
        if (!d || d.className !== 'DObject' || seen.has(id as string) || depth > MAX_DEPTH) return;
        seen.add(id as string);
        out.push(d);
        for (const v of arr(d.features)) {
            const slot = typeof v === 'string' ? idl[v] : undefined;
            for (const c of arr(slot?.values)) if (typeof c === 'string' && idl[c]?.father === v) visit(c, depth + 1);
        }
    };
    for (const id of arr(model.objects)) visit(id, 0);
    for (const id of Object.keys(idl)) {
        const d = idl[id];
        if (d?.className === 'DObject' && !seen.has(id) && inModel(idl, d, modelId)) { seen.add(id); out.push(d); }
    }
    return out;
}

/** Slot name -> raw values, first slot of a name wins. */
function slotsOf(idl: Lookup, d: Rec): Map<string, unknown[]> {
    const m = new Map<string, unknown[]>();
    for (const v of arr(d.features)) {
        const rec = typeof v === 'string' ? idl[v] : undefined;
        const name = typeNameOf(idl, rec);
        if (name !== undefined && !m.has(name)) m.set(name, arr(rec!.values));
    }
    return m;
}

const first = (vals: unknown[] | undefined): unknown => (vals && vals.length > 0 ? vals[0] : undefined);

function intOf(vals: unknown[] | undefined): number | null {
    const v = first(vals);
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    if (typeof v === 'string' && /^-?\d+$/.test(v)) return Number(v);   // plain integer text only (Elias, QR.1)
    return null;
}

function boolOf(vals: unknown[] | undefined): boolean | null {
    const v = first(vals);
    if (typeof v === 'boolean') return v;
    if (v === 'true') return true;
    if (v === 'false') return false;
    return null;
}

function textOf(vals: unknown[] | undefined): string | null {
    const v = first(vals);
    if (v === undefined || v === null) return null;
    return typeof v === 'string' ? v : String(v);
}

const idsOf = (vals: unknown[] | undefined): Id[] => (vals ?? []).filter((x): x is string => typeof x === 'string');

function enumOf(idl: Lookup, id: Id): DataTypeRef {
    const d = idl[id];
    if (d?.className !== 'DEnumerator') return { kind: 'unresolved', id };
    const literals = arr(d.literals).map((l) => (typeof l === 'string' ? str(idl[l]?.name) : undefined)).filter((x): x is string => x !== undefined);
    return { kind: 'enum', id, name: str(d.name) ?? '', literals };
}

/** Contract item 4: a primitive classifier by its Jjodel name (in MLM_PRIMITIVES), an enumerator with its literals. */
function dataTypeOf(idl: Lookup, id: Id): DataTypeRef {
    const d = idl[id];
    if (d?.className === 'DEnumerator') return enumOf(idl, id);
    const name = str(d?.name);
    if (d && name !== undefined && MLM_PRIMITIVES.includes(name)) return { kind: 'primitive', id, name };
    return { kind: 'unresolved', id };
}

function clsOf(idl: Lookup, d: Rec): MlmClass | null {
    const name = typeNameOf(idl, d);
    return name !== undefined && READ.includes(name) ? (name as MlmClass) : null;
}

function elementOf(idl: Lookup, d: Rec, cls: MlmClass): DeepElement {
    const s = slotsOf(idl, d);
    const fatherRec = typeof d.father === 'string' ? idl[d.father] : undefined;
    const pot: StoredPotency = { start: intOf(s.get('start')), end: intOf(s.get('end')), depth: intOf(s.get('depth')) };
    const base = {
        id: d.id as Id,
        name: textOf(s.get('name')) ?? '',
        pot,
        types: idsOf(s.get('types')),
        container: fatherRec?.className === 'DValue' ? str(fatherRec.father) ?? null : null,  // contract item 5
    };
    switch (cls) {
        case 'Model':
            return { ...base, cls, level: intOf(s.get('level')), elements: idsOf(s.get('elements')), ownedEnumerations: idsOf(s.get('ownedEnumerations')) };
        case 'Clabject':
            return { ...base, cls, isAbstract: boolOf(s.get('isAbstract')), isMultiType: boolOf(s.get('isMultiType')), supers: idsOf(s.get('supers')), features: idsOf(s.get('features')) };
        case 'Attribute': {
            const t = first(s.get('type'));
            return { ...base, cls, dataType: typeof t === 'string' ? dataTypeOf(idl, t) : null, value: textOf(s.get('value')) };
        }
        default:
            return { ...base, cls: 'Reference', target: idsOf(s.get('target'))[0] ?? null };
    }
}

function languageVersionOf(state: DState, modelId: Id): number {
    const own = markerOf(state, modelId);
    if (own) return own.version;
    const mm = pointerOf(lookupOf(state)[modelId]?.instanceof);
    return (mm ? markerOf(state, mm)?.version : undefined) ?? MLM_LANGUAGE_VERSION;
}

export function readDeepModel(state: DState, modelId: Id): DeepModel {
    const idl = lookupOf(state);
    const elements = new Map<Id, DeepElement>();
    const order: Id[] = [];
    const enumerations = new Map<Id, DataTypeRef>();
    for (const d of objectsOf(idl, modelId)) {
        const cls = clsOf(idl, d);
        if (!cls || typeof d.id !== 'string') continue;
        const e = elementOf(idl, d, cls);
        elements.set(e.id, e);
        order.push(e.id);
        if (e.cls === 'Model') for (const x of e.ownedEnumerations) if (!enumerations.has(x)) enumerations.set(x, enumOf(idl, x)); // contract item 7
    }
    return { modelId, languageVersion: languageVersionOf(state, modelId), elements, order, enumerations };
}

/** Per object of the model: its id, class name, father and every slot's raw values; per referenced data type its
 *  name and literal names; and the language version. Changes exactly when readDeepModel's output can change [I]. */
export function deepModelSignature(state: DState, modelId: Id): string {
    const idl = lookupOf(state);
    const parts: string[] = [`v${languageVersionOf(state, modelId)}`];
    const types = new Set<string>();
    for (const d of objectsOf(idl, modelId)) {
        const clsName = typeNameOf(idl, d) ?? '';
        const slots: string[] = [];
        for (const [name, vals] of slotsOf(idl, d)) {
            slots.push(`${name}=${JSON.stringify(vals)}`);
            if (name === 'type' || name === 'ownedEnumerations') for (const x of idsOf(vals)) types.add(x);
        }
        parts.push(`o${d.id}:${clsName}:${String(d.father)}|${slots.join('|')}`);
    }
    for (const t of types) parts.push(`t${t}=${JSON.stringify(dataTypeOf(idl, t))}`);
    return parts.join(';');
}
