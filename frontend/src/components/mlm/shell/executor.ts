/**
 * The Instantiate executor (architecture §5.2; plan Task 17): carries out a plan of the pure core as ONE undo step.
 *
 * `executeInstantiate` follows the nine steps of §5.2 (thesis spike T2.2 §4 with decision 0009's changes):
 *   1. plan: readDeepModel, buildIndex, planInstantiate; a refusal returns stage 'plan';
 *   2. pre-flight: the metaclasses resolve, `needs.existingIds` are in idlookup, `needs.freeNames` are free; otherwise
 *      stage 'preflight'. Nothing is touched before this point;
 *   3. flush, then beginUndoGroup (inUndoGroup, settle.ts);
 *   4. create the clabject with createInstance (name, potency and both flags in the seed); `ok` and `id` checked;
 *   5. wait for its `features` slot, then create each field (name, potency and, for d = 0 fields, the form's value);
 *   6. wait for the `types` slots, then write the references: `types` on the clabject and the fields, `type` on the
 *      attributes. No `instances` or `owner` writes (0009 item 2);
 *   7. placement: the optional `executorHooks.placeNewNode` (S7, §6.5); nothing until then;
 *   8. close: flush, 300 ms, flush, endUndoGroup;
 *   9. a host failure after step 3: close the group, then delete what was created, in reverse, once its deferred
 *      initialisation has run (T2.2 §6.4 method "delete"); stage 'host' with the number deleted.
 * `executeAddLevel` and `executeAddAttribute` follow the same steps with one object.
 * A module-level flag lets one MLM operation run at a time: a second one is refused (Review Focus 3).
 */
import { LPointerTargetable, store } from '../../../joiner';
import type { DState } from '../../../joiner';
import { buildIndex } from '../../../model/mlm/deepIndex';
import { planAddAttribute, planAddLevel, planInstantiate } from '../../../model/mlm/plans';
import type { PreflightNeeds } from '../../../model/mlm/plans';
import type { Id, Potency, StoredPotency } from '../../../model/mlm/types';
import { classIdOf, createInstance } from '../../editor-v2/hooks/createAdapter';
import { readDeepModel } from './deepModelReader';
import { flushCommit, inUndoGroup, waitForSlot } from './settle';

export type ExecResult =
    | { readonly ok: true; readonly created: readonly Id[] }
    | { readonly ok: false; readonly stage: 'plan' | 'preflight' | 'host'; readonly message: string; readonly cleanup?: { readonly deleted: number } };

/** Optional hooks of the executor. `placeNewNode` is step 7 (placement, §6.5), set in slice S7; absent, nothing is placed. */
export const executorHooks: { placeNewNode?: (modelId: Id, elementId: Id) => void | Promise<void> } = {};

/** The refusal of an operation while another one runs (Review Focus 3). */
export const BUSY_MESSAGE = 'Another MLM operation is running.';

type Raw = Record<string, any>;
type Seed = Record<string, string | number | boolean>;

let running = false;

/** True while an MLM operation (an execute*, or an async edit of edits.ts) runs. */
export function isExecuting(): boolean {
    return running;
}

/** Runs `fn` as the one MLM operation of the moment; refuses with stage 'plan' while another runs. */
export async function runExclusive(fn: () => Promise<ExecResult>): Promise<ExecResult> {
    if (running) return { ok: false, stage: 'plan', message: BUSY_MESSAGE };
    running = true;
    try {
        return await fn();
    } finally {
        running = false;
    }
}

const idl = (): Record<string, Raw | undefined> => (store.getState() as unknown as { idlookup: Record<string, Raw | undefined> }).idlookup;
const L = (id: Id): Raw => LPointerTargetable.fromPointer(id as never) as unknown as Raw;
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The names of the objects directly contained by `containerId` (a DModel's root objects, or an object's children). */
function namesIn(containerId: Id): string[] {
    const lookup = idl();
    const c = lookup[containerId];
    if (c?.className === 'DModel') return ((c.objects ?? []) as Id[]).map((x) => lookup[x]?.name).filter((n): n is string => typeof n === 'string');
    const out: string[] = [];
    for (const d of Object.values(lookup)) {
        if (d?.className === 'DObject' && lookup[d.father]?.className === 'DValue' && lookup[d.father]?.father === containerId && typeof d.name === 'string') out.push(d.name);
    }
    return out;
}

/** Step 2 (0009 item 5): the reason the host cannot carry the plan out, or null. */
export function preflight(modelId: Id, needs: PreflightNeeds): string | null {
    for (const cls of needs.metaclasses) if (!classIdOf(modelId, cls)) return `The MLM language of this model has no class '${cls}'.`;
    const lookup = idl();
    for (const id of needs.existingIds) if (!lookup[id]) return `'${id}' is not in the model (a type, data type or container is missing).`;
    for (const { containerId, names } of needs.freeNames) {
        const taken = new Set(namesIn(containerId));
        const clash = names.find((n) => taken.has(n));
        if (clash !== undefined) return `The name '${clash}' is already used there.`;
    }
    return null;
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

/** Steps 4 and 5: one createInstance whose `ok` and `id` are checked (T2.1 B.6); throws on a host failure. */
function create(modelId: Id, cls: string, ownerId: Id | null, childKey: string | null, seed: Seed, created: Id[]): Id {
    const r = createInstance(modelId, cls, ownerId, childKey, seed);
    if (!r.ok || !r.id) throw new Error(`Jjodel did not create the ${cls} '${String(seed.name)}' (${r.reason ?? 'no reason given'}).`);
    created.push(r.id);
    return r.id;
}

/** Step 6: waits for the slot, then writes the reference (`$slot.values = [ids]`, model/CLAUDE.md §9.3). */
async function writeRef(id: Id, slot: string, ids: Id[]): Promise<void> {
    if (!(await waitForSlot(id, slot))) throw new Error(`The slot '${slot}' of '${id}' did not appear.`);
    L(id)['$' + slot].values = ids;
}

/** Step 9: deletes the created objects in reverse, each once its deferred initialisation has run (T2.2 §6.4). */
async function rollback(created: readonly Id[]): Promise<number> {
    let deleted = 0;
    for (const id of [...created].reverse()) {
        if (!idl()[id]) continue;
        await waitForSlot(id, 'name');
        await flushCommit();
        try {
            L(id).delete();
            deleted++;
        } catch (e) {
            console.warn('[mlm] executor rollback: could not delete', id, e);
        }
    }
    await flushCommit();
    return deleted;
}

/** Steps 3 to 9 around `build`, which pushes every id it creates. */
async function carryOut(build: (created: Id[]) => Promise<void>): Promise<ExecResult> {
    const created: Id[] = [];
    try {
        await inUndoGroup(() => build(created));
    } catch (e) {
        const deleted = await rollback(created);
        return { ok: false, stage: 'host', message: messageOf(e), cleanup: { deleted } };
    }
    return { ok: true, created };
}

const read = (modelId: Id) => {
    const m = readDeepModel(store.getState() as unknown as DState, modelId);
    return { m, ix: buildIndex(m) };
};

export function executeInstantiate(modelId: Id, req: { typeId: Id; targetModelId: Id; name: string; values?: Readonly<Record<string, string>> }): Promise<ExecResult> {
    return runExclusive(async () => {
        const { m, ix } = read(modelId);
        const plan = planInstantiate(m, ix, req);
        if (!plan.ok) return { ok: false, stage: 'plan', message: plan.message };
        const pf = preflight(modelId, plan.needs);
        if (pf) return { ok: false, stage: 'preflight', message: pf };
        return carryOut(async (created) => {
            const c = plan.clabject;
            const y = create(modelId, 'Clabject', plan.targetModelId, 'elements', { name: c.name, ...potSeed(c.pot), isAbstract: false, isMultiType: false }, created);
            if (!(await waitForSlot(y, 'features'))) throw new Error(`The slot 'features' of '${c.name}' did not appear.`);
            const fields = plan.fields.map((f) => ({
                f,
                id: create(modelId, f.cls, y, 'features', { name: f.name, ...potSeed(f.pot), ...(f.cls === 'Attribute' && f.value !== undefined ? { value: f.value } : {}) }, created),
            }));
            await writeRef(y, 'types', [plan.typeId]);
            for (const { f, id } of fields) {
                await writeRef(id, 'types', [f.typeOf]);
                if (f.cls === 'Attribute' && f.dataType) await writeRef(id, 'type', [f.dataType]);
            }
            await executorHooks.placeNewNode?.(modelId, y);
        });
    });
}

export function executeAddLevel(modelId: Id, req: { typeModelId: Id; name?: string }): Promise<ExecResult> {
    return runExclusive(async () => {
        const { m, ix } = read(modelId);
        const plan = planAddLevel(m, ix, req);
        if (!plan.ok) return { ok: false, stage: 'plan', message: plan.message };
        const pf = preflight(modelId, plan.needs);
        if (pf) return { ok: false, stage: 'preflight', message: pf };
        return carryOut(async (created) => {
            // A root object of the M1 model, as the builder creates O0 (createAdapter.ts:491-497): its container is null.
            const id = create(modelId, 'Model', null, null, { name: plan.name, level: plan.level, ...potSeed(plan.pot) }, created);
            await writeRef(id, 'types', [plan.typeModelId]);
            await executorHooks.placeNewNode?.(modelId, id);
        });
    });
}

export function executeAddAttribute(modelId: Id, req: { ownerId: Id; name: string; dataType: Id; pot?: StoredPotency }): Promise<ExecResult> {
    return runExclusive(async () => {
        const { m, ix } = read(modelId);
        const plan = planAddAttribute(m, ix, req);
        if (!plan.ok) return { ok: false, stage: 'plan', message: plan.message };
        const pf = preflight(modelId, plan.needs);
        if (pf) return { ok: false, stage: 'preflight', message: pf };
        return carryOut(async (created) => {
            if (!(await waitForSlot(plan.ownerId, 'features'))) throw new Error(`The slot 'features' of '${plan.ownerId}' did not appear.`);
            // FR-4.4 (Elias, choice C5 of run S5-M0): a field name the owner already uses is allowed (WF-17 reports it), but
            // Jjodel's addObject refuses a taken explicit name (LModelElement.tsx:7398-7407). Such a field is created
            // without a name, and its name slot is written in the same group.
            const taken = namesIn(plan.ownerId).includes(plan.name);
            const id = create(modelId, 'Attribute', plan.ownerId, 'features', { ...(taken ? {} : { name: plan.name }), ...potSeed(plan.pot) }, created);
            if (taken) {
                if (!(await waitForSlot(id, 'name'))) throw new Error(`The slot 'name' of the new attribute '${plan.name}' did not appear.`);
                L(id).$name.value = plan.name;
            }
            await writeRef(id, 'type', [plan.dataType]);
        });
    });
}
