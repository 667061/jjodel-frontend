/**
 * The MLM executor (thesis plan Task 17; architecture §5.2; design 02-design.md §2.2, §2.3, §3, §9.2).
 * Each operation runs the nine steps of §5.2: plan (pure core) -> pre-flight against the host -> undo group ->
 * create the clabject or level -> create its fields -> write its references -> placement (no-op until S7) ->
 * close the group -> on a host failure, clean up after the group has closed.
 * No `instances` or `owner` slot is ever written (architecture §3.1). No creator is wrapped in a TRANSACTION
 * (rule 12): `createInstance` opens its own; an undo group is not a TRANSACTION.
 * One MLM operation runs at a time (C5): `runExclusive` refuses a second one with BUSY_MESSAGE.
 */
import { LPointerTargetable, store } from '../../../joiner';
import type { DState } from '../../../joiner';
import { createInstance } from '../../editor-v2/hooks/createAdapter';
import { buildIndex } from '../../../model/mlm/deepIndex';
import type { DeepIndex } from '../../../model/mlm/deepIndex';
import { planAddAttribute, planAddLevel, planInstantiate } from '../../../model/mlm/plans';
import type { PreflightNeeds, Refusal } from '../../../model/mlm/plans';
import type { DeepModel, Id, StoredPotency } from '../../../model/mlm/types';
import { readDeepModel } from './deepModelReader';
import { pointerOf } from './mlmMarker';
import { WAIT_MS, inUndoGroup, waitFor, waitForSlot } from './settle';

export type ExecResult =
    | { readonly ok: true; readonly created: readonly Id[] }
    | { readonly ok: false; readonly stage: 'plan' | 'preflight' | 'host'; readonly message: string; readonly cleanup?: { readonly deleted: number } };

/** The message of every refusal and alert caused by a running operation (C5). */
export const BUSY_MESSAGE = 'Another MLM operation is running.';

// ---------------------------------------------------------------- the operation lock (C5)

let running = false;

/** True while one of the six async MLM operations is running. */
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

// ---------------------------------------------------------------- host helpers (not exported)

const L = (id: Id): any => LPointerTargetable.fromPointer(id as never) as any;
const idl = (): Raw => (store.getState() as unknown as { idlookup: Raw }).idlookup;
const msgOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const refused = (r: Refusal): ExecResult => ({ ok: false, stage: 'plan', message: r.message });

/** Placement, architecture §5.2 step 7: does nothing until S7 (plan Task 23) replaces it. */
const placeNewNode: (id: Id) => void = () => {};

function deepNow(modelId: Id): { m: DeepModel; ix: DeepIndex } {
    const m = readDeepModel(store.getState() as DState, modelId);
    return { m, ix: buildIndex(m) };
}

/** Checks a createInstance result and waits until the new object is a DObject in idlookup (§5.2 step 4). */
async function createdId(r: ReturnType<typeof createInstance>, what: string): Promise<Id> {
    if (!r.ok || !r.id) throw new Error(`${what} was not created: ${(r as { reason?: string }).reason ?? 'the host created no instance'}`);
    const id = r.id as Id;
    await waitFor(`${what} (${id}) in idlookup`, () => idl()[id]?.className === 'DObject');
    return id;
}

/** A reference write (`$slot.values = [ids]`, model/CLAUDE.md §9.3), after the slot resolves. */
async function writeRef(id: Id, slot: string, targets: readonly Id[], pending: Array<[Id, string, readonly Id[]]>): Promise<void> {
    await waitForSlot(id, slot);
    L(id)['$' + slot].values = [...targets];
    pending.push([id, slot, targets]);
}

/** Waits until every written reference reads back from the raw D-records (ids, falsy entries dropped). */
async function readBack(pending: ReadonlyArray<[Id, string, readonly Id[]]>): Promise<void> {
    await waitFor('the written references to read back', () => pending.every(([id, slot, targets]) => {
        const got = idsOf(slotValues(idl(), id, slot));
        return got.length === targets.length && targets.every((t, i) => got[i] === t);
    }));
}

/**
 * Steps 3-9: runs body inside one undo group; an error in it is a host failure, cleaned up after the group has
 * closed by deleting the created objects in reverse order (§5.2 step 9; untested, C8).
 */
async function hosted(made: Id[], body: () => Promise<void>): Promise<ExecResult> {
    const fail: { msg: string | null } = { msg: null };
    try {
        await inUndoGroup(async () => {
            try { await body(); } catch (e) { fail.msg = msgOf(e); }
        });
    } catch (e) {
        if (fail.msg === null) fail.msg = msgOf(e);
    }
    if (fail.msg === null) return { ok: true, created: [...made] };
    let deleted = 0;
    for (const id of [...made].reverse()) {
        try {
            await waitFor(`${id} in idlookup for the cleanup`, () => !!idl()[id], WAIT_MS);
            L(id).delete();
            deleted++;
        } catch { /* left for the known-limit report */ }
    }
    return { ok: false, stage: 'host', message: fail.msg, cleanup: { deleted } };
}

/** The potency slots of a stored potency that are set, as seed keys. */
function potSeed(p: StoredPotency | null | undefined): Record<string, number> {
    const out: Record<string, number> = {};
    if (!p) return out;
    if (p.start !== null) out.start = p.start;
    if (p.end !== null) out.end = p.end;
    if (p.depth !== null) out.depth = p.depth;
    return out;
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

        const made: Id[] = [];
        return hosted(made, async () => {
            const c = plan.clabject;
            const cid = await createdId(createInstance(modelId, 'Clabject', plan.targetModelId, 'elements', {
                name: c.name, start: c.pot.start, end: c.pot.end, depth: c.pot.depth, isAbstract: false, isMultiType: false,
            }), `clabject '${c.name}'`);
            made.push(cid);
            await waitForSlot(cid, 'features');
            const fieldIds: Id[] = [];
            for (const f of plan.fields) {
                const fid = await createdId(createInstance(modelId, f.cls, cid, 'features', {
                    name: f.name, start: f.pot.start, end: f.pot.end, depth: f.pot.depth,
                    ...(f.value !== undefined ? { value: f.value } : {}),
                }), `field '${f.name}'`);
                made.push(fid);
                fieldIds.push(fid);
            }
            const pending: Array<[Id, string, readonly Id[]]> = [];
            await writeRef(cid, 'types', [plan.typeId], pending);
            for (let i = 0; i < plan.fields.length; i++) {
                const f = plan.fields[i];
                await writeRef(fieldIds[i], 'types', [f.typeOf], pending);
                if (f.dataType) await writeRef(fieldIds[i], 'type', [f.dataType], pending);
            }
            await readBack(pending);
            placeNewNode(cid);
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

        const made: Id[] = [];
        return hosted(made, async () => {
            const lid = await createdId(createInstance(modelId, 'Model', null, null, {
                name: plan.name, level: plan.level, ...potSeed(plan.pot),
            }), `level '${plan.name}'`);
            made.push(lid);
            const pending: Array<[Id, string, readonly Id[]]> = [];
            await writeRef(lid, 'types', [plan.typeModelId], pending);
            await readBack(pending);
            placeNewNode(lid);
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

        // FR-4.4 / G-Q1: a duplicate name is created (WF-17 reports it). Jjodel's create refuses an explicit name already
        // used in the container (R-S1-2, LModelElement.tsx get_addObject), so a taken name is created unnamed and then
        // written to the name slot, whose slot -> name propagation is a direct field write (Elias C15, 04-implementation.md).
        const taken = idsOf(slotValues(idl(), plan.ownerId, 'features')).some((f) => nameOf(idl(), f) === plan.name);
        const made: Id[] = [];
        return hosted(made, async () => {
            await waitForSlot(plan.ownerId, 'features');
            const aid = await createdId(createInstance(modelId, 'Attribute', plan.ownerId, 'features', {
                ...(taken ? {} : { name: plan.name }), ...potSeed(plan.pot),
            }), `attribute '${plan.name}'`);
            made.push(aid);
            if (taken) {
                await waitForSlot(aid, 'name');
                L(aid).$name.value = plan.name;
                await waitFor(`the name of attribute ${aid} to read back`, () => slotValues(idl(), aid, 'name')?.[0] === plan.name);
            }
            const pending: Array<[Id, string, readonly Id[]]> = [];
            await writeRef(aid, 'type', [plan.dataType], pending);
            await readBack(pending);
        });
    });
}
