/**
 * The MLM executor (thesis plan Task 17; architecture §5.2): carries out a plan of the pure core as ONE undo step.
 *
 * `executeInstantiate` follows the nine steps of §5.2 (thesis spike T2.2 §4 with decision 0009's changes):
 *   1. plan: readDeepModel, buildIndex, planInstantiate; a refusal returns stage 'plan';
 *   2. pre-flight (`preflightProblem`): the metaclasses resolve, `needs.existingIds` are in idlookup, `needs.freeNames`
 *      are free; otherwise stage 'preflight'. Nothing is touched before this point;
 *   3. flush, then beginUndoGroup (inUndoGroup, settle.ts);
 *   4. create the clabject with createInstance (name, the potency slots that are set, both flags in the seed); `ok` and
 *      `id` checked, and the id recorded at once, before any wait, so a failure later can delete it;
 *   5. wait for its `features` slot, then create each field (name, potency and, for d = 0 attributes, the form's value);
 *   6. wait for each slot, then write the references: `types` on the clabject and the fields, `type` on the attributes.
 *      No `instances` or `owner` writes (0009 item 2);
 *   7. placement: the optional `executorHooks.placeNewNode` (S7, §6.5); nothing until then;
 *   8. before the group closes, every seeded and written slot reads back from the store (`slotsLanded`: attribute
 *      values as text, references as their ids); then flush, 300 ms, flush, endUndoGroup;
 *   9. a host failure after step 3: close the group, then delete what was created, in reverse, once its deferred
 *      initialisation has run (T2.2 §6.4 method "delete"); stage 'host' with the number deleted.
 * `executeAddLevel` and `executeAddAttribute` follow the same steps with one object.
 * One MLM operation runs at a time (C5): `runExclusive` refuses a second one with BUSY_MESSAGE.
 * Combined from runs S5-M0 (lifecycle, placement hook, read-back of all writes) and S5-M2 (pure pre-flight with its
 * messages, explicit reference read-back), 2026-12-07.
 */
import { LPointerTargetable, store } from '../../../joiner';
import type { DState } from '../../../joiner';
import { createInstance } from '../../editor-v2/hooks/createAdapter';
import { buildIndex } from '../../../model/mlm/deepIndex';
import type { DeepIndex } from '../../../model/mlm/deepIndex';
import { planAddAttribute, planAddLevel, planInstantiate } from '../../../model/mlm/plans';
import type { PreflightNeeds, Refusal } from '../../../model/mlm/plans';
import type { DeepModel, Id, Potency, StoredPotency } from '../../../model/mlm/types';
import { readDeepModel } from './deepModelReader';
import { pointerOf } from './mlmMarker';
import { flushCommit, inUndoGroup, waitFor, waitForSlot } from './settle';

export type ExecResult =
    | { readonly ok: true; readonly created: readonly Id[] }
    | { readonly ok: false; readonly stage: 'plan' | 'preflight' | 'host'; readonly message: string; readonly cleanup?: { readonly deleted: number } };

/** Optional hooks of the executor. `placeNewNode` is step 7 (placement, §6.5), set in slice S7; absent, nothing is placed. */
export const executorHooks: { placeNewNode?: (modelId: Id, elementId: Id) => void | Promise<void> } = {};

/** The message of every refusal and alert caused by a running operation (C5). */
export const BUSY_MESSAGE = 'Another MLM operation is running.';

// ---------------------------------------------------------------- the operation lock (C5)

let running = false;

/** True while one of the async MLM operations is running. */
export function isExecuting(): boolean {
    return running;
}

/** Runs fn as the only MLM operation; when one is already running it resolves at once with the BUSY refusal and does not call fn. */
export async function runExclusive(fn: () => Promise<ExecResult>): Promise<ExecResult> {
    if (running) return { ok: false, stage: 'plan', message: BUSY_MESSAGE };
    running = true;
    try {
        return await fn();
    } finally {
        running = false;
    }
}

// ---------------------------------------------------------------- raw D-layer reads (pure)

type Raw = Record<string, any>;
type Seed = Record<string, string | number | boolean>;
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const idsOf = (vals: unknown[] | undefined): Id[] => (vals ?? []).filter((x): x is string => typeof x === 'string' && x.length > 0);

/** The raw values of the slot `slot` of object `objId` (the DValue whose feature has that name), or undefined. */
function slotValues(idl: Raw, objId: Id, slot: string): unknown[] | undefined {
    const d = idl[objId];
    if (!d) return undefined;
    for (const f of arr(d.features)) {
        const v = typeof f === 'string' ? idl[f] : undefined;
        const feature = pointerOf(v?.instanceof);
        if (v && feature && idl[feature]?.name === slot) return arr(v.values);
    }
    return undefined;
}

/** An object's MLM name (its name slot), else the record's name, else its id. */
function nameOf(idl: Raw, id: Id): string {
    const v = slotValues(idl, id, 'name')?.[0];
    if (typeof v === 'string') return v;
    const n = idl[id]?.name;
    return typeof n === 'string' ? n : id;
}

/** The class names of a metamodel: the classes of its packages and their subpackages. */
function classNamesOf(idl: Raw, metamodelId: Id | undefined): Set<string> {
    const out = new Set<string>();
    if (!metamodelId) return out;
    const seen = new Set<string>();
    const visit = (pkgId: unknown): void => {
        if (typeof pkgId !== 'string' || seen.has(pkgId)) return;
        seen.add(pkgId);
        const pkg = idl[pkgId];
        if (!pkg) return;
        for (const c of arr(pkg.classes)) {
            const n = typeof c === 'string' ? idl[c]?.name : undefined;
            if (typeof n === 'string') out.add(n);
        }
        for (const s of arr(pkg.subpackages)) visit(s);
    };
    for (const p of arr(idl[metamodelId]?.packages)) visit(p);
    return out;
}

/** The names taken in a container: for the deep model, its root Model objects; for a level, the objects in its `elements` slot. */
function takenNames(idl: Raw, modelId: Id, containerId: Id): Set<string> {
    const ids = containerId === modelId
        ? idsOf(arr(idl[modelId]?.objects)).filter((o) => idl[o]?.className === 'DObject' && idl[pointerOf(idl[o]?.instanceof) ?? '']?.name === 'Model')
        : idsOf(slotValues(idl, containerId, 'elements')).filter((o) => idl[o]?.className === 'DObject');
    return new Set(ids.map((o) => nameOf(idl, o)));
}

/**
 * Pre-flight (architecture §5.2 step 2): null when the host can carry out a plan with these needs; otherwise the
 * first problem as a message. `dataTypeNames` maps a data type id to the field or attribute that uses it.
 */
export function preflightProblem(idlookup: Record<string, any>, modelId: Id, needs: PreflightNeeds, dataTypeNames: Readonly<Record<Id, string>> = {}): string | null {
    const idl = idlookup as Raw;
    const classes = classNamesOf(idl, pointerOf(idl[modelId]?.instanceof));
    for (const mc of needs.metaclasses) if (!classes.has(mc)) return `The MLM language has no class '${mc}'.`;
    for (const id of needs.existingIds) {
        if (idl[id]) continue;
        return Object.prototype.hasOwnProperty.call(dataTypeNames, id)
            ? `The data type of '${dataTypeNames[id]}' (${id}) is not in the project.`
            : `'${id}' is not in the project.`;
    }
    for (const { containerId, names } of needs.freeNames) {
        const taken = takenNames(idl, modelId, containerId);
        const clash = names.find((n) => taken.has(n));
        if (clash !== undefined) {
            const container = containerId === modelId ? String(idl[modelId]?.name ?? modelId) : nameOf(idl, containerId);
            return `'${container}' already has an element named '${clash}'.`;
        }
    }
    return null;
}

// ---------------------------------------------------------------- host helpers

const L = (id: Id): any => LPointerTargetable.fromPointer(id as never) as any;
const idl = (): Raw => (store.getState() as unknown as { idlookup: Raw }).idlookup;
const msgOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const refused = (r: Refusal): ExecResult => ({ ok: false, stage: 'plan', message: r.message });

function deepNow(modelId: Id): { m: DeepModel; ix: DeepIndex } {
    const m = readDeepModel(store.getState() as DState, modelId);
    return { m, ix: buildIndex(m) };
}

/** The names of the objects directly contained by `containerId` (a DModel's root objects, or an object's children), by
 *  their father links (model/CLAUDE.md §3.6). */
function namesIn(containerId: Id): string[] {
    const lookup = idl();
    const c = lookup[containerId];
    if (c?.className === 'DModel') return ((c.objects ?? []) as Id[]).map((x) => lookup[x]?.name).filter((n): n is string => typeof n === 'string');
    const out: string[] = [];
    for (const d of Object.values(lookup) as Raw[]) {
        if (d?.className === 'DObject' && lookup[d.father]?.className === 'DValue' && lookup[d.father]?.father === containerId && typeof d.name === 'string') out.push(d.name);
    }
    return out;
}

/** The seed keys of a potency: only the slots that are set (a stored potency is all three or none, 0009 item 1). */
function potSeed(p: Potency | StoredPotency | null | undefined): Seed {
    const out: Seed = {};
    if (!p) return out;
    if (p.start !== null) out.start = p.start;
    if (p.end !== null) out.end = p.end;
    if (p.depth !== null) out.depth = p.depth;
    return out;
}

/** What an operation wrote and must read back before its group closes: slot name -> the first value (attributes, a
 *  scalar) or the ids (references, an array). */
export interface Written { readonly id: Id; readonly slots: Readonly<Record<string, unknown>> }

/** True when every slot in `w` reads back as written: an attribute's first value (compared as text), or a reference's
 *  ids, in order, with the falsy entries of the raw values dropped (model/CLAUDE.md §9.3: an unset single-valued
 *  reference reads `[null]`). */
export function readsBack(lookup: Record<string, any>, w: Written): boolean {
    return Object.entries(w.slots).every(([slot, want]) => {
        const have = slotValues(lookup as Raw, w.id, slot);
        if (!have) return false;
        if (Array.isArray(want)) {
            const got = idsOf(have);
            return got.length === want.length && want.every((t, i) => got[i] === t);
        }
        return have.length > 0 && String(have[0]) === String(want);
    });
}

const LANDED_MS = 10000;

/** Waits until all of `ws` read back from the store. Jjodel writes a new object's seeded slots in a deferred
 *  initialisation that can run after the creating call has returned (measured in run S5-M0: a new clabject's name
 *  slot was still empty when createTopClabject returned, and the next Instantiate copied the empty name; S5-M2
 *  measured ~600 ms), so without this wait they land after the group as a second undo entry. */
export async function slotsLanded(ws: readonly Written[], timeoutMs = LANDED_MS): Promise<void> {
    await flushCommit();
    await waitFor('the new elements and their slots to read back from the store', () => ws.every((w) => readsBack(idl(), w)), timeoutMs);
}

/** The writes of the running operation (one at a time, runExclusive). */
let written: Written[] = [];

/** Steps 4 and 5: one createInstance whose `ok` and `id` are checked (T2.1 B.6); the id is recorded at once. Throws on a
 *  host failure. */
function create(modelId: Id, cls: string, ownerId: Id | null, childKey: string | null, seed: Seed, created: Id[]): Id {
    const r = createInstance(modelId, cls, ownerId, childKey, seed);
    if (!r.ok || !r.id) throw new Error(`Jjodel did not create the ${cls} '${String(seed.name ?? '')}' (${r.reason ?? 'no reason given'}).`);
    created.push(r.id);
    written.push({ id: r.id, slots: seed });
    return r.id;
}

/** Waits for `L(id)['$' + slot]`; throws with a message when it does not appear. */
async function slotReady(id: Id, slot: string, what = `'${id}'`): Promise<void> {
    if (!(await waitForSlot(id, slot))) throw new Error(`The slot '${slot}' of ${what} did not appear.`);
}

/** Step 6: a reference write (`$slot.values = [ids]`, model/CLAUDE.md §9.3), after the slot resolves; read back later. */
async function writeRef(id: Id, slot: string, ids: readonly Id[]): Promise<void> {
    await slotReady(id, slot);
    L(id)['$' + slot].values = [...ids];
    written.push({ id, slots: { [slot]: [...ids] } });
}

/** Step 9: deletes the created objects in reverse, each once its deferred initialisation has run (T2.2 §6.4). */
export async function rollback(created: readonly Id[]): Promise<number> {
    let deleted = 0;
    for (const id of [...created].reverse()) {
        if (!idl()[id]) continue;
        await waitForSlot(id, 'name');
        await flushCommit();
        try {
            L(id).delete();
            deleted++;
        } catch (e) {
            console.warn('[mlm] rollback: could not delete', id, e);
        }
    }
    await flushCommit();
    return deleted;
}

/** Steps 3 to 9 around `build`, which records every id it creates. Before the group closes, everything the build wrote
 *  reads back from the store, so the next operation plans on it and nothing lands after the group. */
async function carryOut(build: (created: Id[]) => Promise<void>): Promise<ExecResult> {
    const created: Id[] = [];
    written = [];
    try {
        await inUndoGroup(async () => {
            await build(created);
            await slotsLanded(written);
        });
    } catch (e) {
        const deleted = await rollback(created);
        return { ok: false, stage: 'host', message: msgOf(e), cleanup: { deleted } };
    }
    return { ok: true, created };
}

// ---------------------------------------------------------------- the three operations

/** Creates a clabject named req.name on req.targetModelId typed by req.typeId, with one field per planned field (R-INST-3). */
export function executeInstantiate(modelId: Id, req: { typeId: Id; targetModelId: Id; name: string; values?: Readonly<Record<string, string>> }): Promise<ExecResult> {
    return runExclusive(async () => {
        const { m, ix } = deepNow(modelId);
        const plan = planInstantiate(m, ix, req);
        if (!plan.ok) return refused(plan);
        const dataTypeNames: Record<Id, string> = {};
        for (const f of plan.fields) if (f.dataType && !(f.dataType in dataTypeNames)) dataTypeNames[f.dataType] = f.name;
        const problem = preflightProblem(idl(), modelId, plan.needs, dataTypeNames);
        if (problem) return { ok: false, stage: 'preflight', message: problem };

        return carryOut(async (created) => {
            const c = plan.clabject;
            const cid = create(modelId, 'Clabject', plan.targetModelId, 'elements', { name: c.name, ...potSeed(c.pot), isAbstract: false, isMultiType: false }, created);
            await slotReady(cid, 'features', `'${c.name}'`);
            const fields = plan.fields.map((f) => ({
                f,
                id: create(modelId, f.cls, cid, 'features', {
                    name: f.name, ...potSeed(f.pot), ...(f.cls === 'Attribute' && f.value !== undefined ? { value: f.value } : {}),
                }, created),
            }));
            await writeRef(cid, 'types', [plan.typeId]);
            for (const { f, id } of fields) {
                await writeRef(id, 'types', [f.typeOf]);
                if (f.cls === 'Attribute' && f.dataType) await writeRef(id, 'type', [f.dataType]);
            }
            await executorHooks.placeNewNode?.(modelId, cid);
        });
    });
}

/** Creates a level (Model) typed by req.typeModelId, one level below it, named req.name or 'O<level>' ('O<level>_2', … on a clash). */
export function executeAddLevel(modelId: Id, req: { typeModelId: Id; name?: string }): Promise<ExecResult> {
    return runExclusive(async () => {
        const { m, ix } = deepNow(modelId);
        const plan = planAddLevel(m, ix, req);
        if (!plan.ok) return refused(plan);
        const problem = preflightProblem(idl(), modelId, plan.needs);
        if (problem) return { ok: false, stage: 'preflight', message: problem };

        return carryOut(async (created) => {
            // A root object of the M1 model, as the builder creates O0 (createAdapter.ts:491-497): its container is null.
            const lid = create(modelId, 'Model', null, null, { name: plan.name, level: plan.level, ...potSeed(plan.pot) }, created);
            await writeRef(lid, 'types', [plan.typeModelId]);
            await executorHooks.placeNewNode?.(modelId, lid);
        });
    });
}

/** Creates an untyped attribute req.name on req.ownerId with data type req.dataType and the given potency slots (none when pot is absent). */
export function executeAddAttribute(modelId: Id, req: { ownerId: Id; name: string; dataType: Id; pot?: StoredPotency }): Promise<ExecResult> {
    return runExclusive(async () => {
        const { m, ix } = deepNow(modelId);
        const plan = planAddAttribute(m, ix, req);
        if (!plan.ok) return refused(plan);
        const problem = preflightProblem(idl(), modelId, plan.needs, { [plan.dataType]: plan.name });
        if (problem) return { ok: false, stage: 'preflight', message: problem };

        return carryOut(async (created) => {
            await slotReady(plan.ownerId, 'features');
            // FR-4.4: a field name the owner already uses is allowed (WF-17 reports it), but Jjodel's create refuses an
            // explicit name already used in the container (R-S1-2, LModelElement.tsx get_addObject). Such a field is
            // created without a name and its name slot is written in the same group; the slot -> name propagation is a
            // direct field write (model/CLAUDE.md §3.12) (Elias: S5-M0 C5, S5-M2 C15).
            const taken = namesIn(plan.ownerId).includes(plan.name);
            const aid = create(modelId, 'Attribute', plan.ownerId, 'features', { ...(taken ? {} : { name: plan.name }), ...potSeed(plan.pot) }, created);
            if (taken) {
                await slotReady(aid, 'name', `the new attribute '${plan.name}'`);
                L(aid).$name.value = plan.name;
                written.push({ id: aid, slots: { name: plan.name } });
            }
            await writeRef(aid, 'type', [plan.dataType]);
        });
    });
}
