/**
 * MLM edits (architecture §5.3; plan Task 18).
 *
 * Single-gesture edits (`setPotency`, `setValue`, `setFlag`, `rename`, `setDataType`) are plain synchronous L-proxy
 * writes: they land in one 300 ms commit and form one undo delta, with no undo group (§5.3). `setLiterals` is an
 * async operation in an undo group (choice C8).
 * Attribute slots are written `$slot.value = v` and cleared with `$slot.value = null` (stored as `[null]`, read as
 * null; `$slot.values = []` leaves an attribute slot as it was, measured in run S5-M0); reference slots are written
 * `$slot.values = [id]` (model/CLAUDE.md §9.3).
 * `rename` writes the name slot, which Jjodel copies onto the object's name without its uniqueness gate (Elias,
 * choice C6 of run S5-M0: duplicates are the checker's business).
 * They become their own undo entry once Jjodel's `statehistory.globalcanundostate` is set, which its document
 * `mouseup` handler does on a click outside the canvas (reducer.ts:1349, :1506) [measured in run S5-M0].
 * `createTopClabject` and `addEnumeration` create objects, so they run as one MLM operation (`runExclusive`, Review
 * Focus 3) inside `inUndoGroup` (one undo entry), with the executor's pre-flight, and delete what they created if
 * Jjodel fails half-way (as the executor's step 9).
 * Enumerations are E1 (decision 0008): a Jjodel `DEnumerator` in the deep model's `mlmTypes` package, listed in the
 * `ownedEnumerations` of the level that defines it.
 */
import { LPointerTargetable, store } from '../../../joiner';
import type { DState } from '../../../joiner';
import { buildIndex } from '../../../model/mlm/deepIndex';
import { MLM_TYPES_PACKAGE } from '../../../model/mlm/languageSpec';
import { planAddEnumeration, planDelete } from '../../../model/mlm/plans';
import type { DeletePlan } from '../../../model/mlm/plans';
import type { Id, StoredPotency } from '../../../model/mlm/types';
import { createInstance } from '../../editor-v2/hooks/createAdapter';
import { syncDeleteVertex } from '../../editor-v2/sync/canvasToJjom';
import { readDeepModel } from './deepModelReader';
import { executorHooks, preflight, runExclusive, slotsLanded } from './executor';
import type { ExecResult } from './executor';
import { flushCommit, inUndoGroup, untilQuiet, waitFor, waitForSlot } from './settle';

type Raw = Record<string, any>;

const idl = (): Record<string, Raw | undefined> => (store.getState() as unknown as { idlookup: Record<string, Raw | undefined> }).idlookup;
const L = (id: Id): Raw => LPointerTargetable.fromPointer(id as never) as unknown as Raw;
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const ids = (x: unknown): Id[] => (Array.isArray(x) ? (x as unknown[]).filter((v): v is Id => typeof v === 'string') : []);

/** The slot `name` of an MLM object, or a thrown error naming it (a wrong id is a caller error). */
function slotOf(id: Id, name: string): Raw {
    const slot = L(id)?.['$' + name] as Raw | undefined;
    if (!slot) throw new Error(`MLM edit: '${id}' has no slot '${name}'.`);
    return slot;
}

/** An attribute slot: `.value = v`; null clears it. */
function writeAttribute(id: Id, name: string, v: string | number | boolean | null): void {
    slotOf(id, name).value = v;
}

/** Three slot writes in one synchronous call, so one commit and one undo delta (§5.3). */
export function setPotency(id: Id, p: StoredPotency): void {
    writeAttribute(id, 'start', p.start);
    writeAttribute(id, 'end', p.end);
    writeAttribute(id, 'depth', p.depth);
}

/** The lexical string as given (D2); null clears the value. */
export function setValue(attributeId: Id, value: string | null): void {
    writeAttribute(attributeId, 'value', value);
}

export function setFlag(clabjectId: Id, flag: 'isAbstract' | 'isMultiType', on: boolean): void {
    writeAttribute(clabjectId, flag, on);
}

/** The name slot; Jjodel copies it onto the object's name (model/CLAUDE.md §3.12). */
export function rename(id: Id, name: string): void {
    writeAttribute(id, 'name', name);
}

/** The `type` pointer of an attribute: a primitive classifier or a DEnumerator. */
export function setDataType(attributeId: Id, dataType: Id): void {
    slotOf(attributeId, 'type').values = [dataType];
}

/**
 * E1 literal editing (0008): the enumerator's literals become `literals`, in order, as one MLM operation in one undo
 * group (Elias, choice C8 of run S5-M0, after review finding I2; this changes the §5.3 signature, which was `void`).
 * Refused like planAddEnumeration: no literal, an empty or a duplicate literal. Surplus literals are deleted first;
 * literals whose name changes get a temporary name, then their final one (a reorder must not clash with a name Jjodel
 * still sees on another literal); missing ones are added at the end. Every step waits until it reads back.
 */
export function setLiterals(enumeratorId: Id, literals: readonly string[]): Promise<ExecResult> {
    return runExclusive(async () => {
        const d = idl()[enumeratorId];
        if (d?.className !== 'DEnumerator') return refuse(`'${enumeratorId}' is not an enumeration (R-FEAT-2)`);
        const name = String(d.name ?? '');
        if (literals.length === 0) return refuse(`Enumeration '${name}' needs at least one literal (R-FEAT-2)`);
        if (literals.some((l) => l.trim() === '')) return refuse(`Enumeration '${name}' has an empty literal (R-FEAT-2)`);
        const dup = literals.find((l, i) => literals.indexOf(l) !== i);
        if (dup !== undefined) return refuse(`Enumeration '${name}' has the literal '${dup}' twice (R-FEAT-2)`);
        const nameOf = (x: Id) => idl()[x]?.name as string | undefined;
        const until = (what: string, ok: () => boolean) => waitFor(what, () => ok() || undefined, DELETE_WAIT_MS);
        return carryOut(async (created) => {
            const current = ids(idl()[enumeratorId]?.literals);
            for (const extra of current.slice(literals.length)) {
                L(extra).delete();
                await flushCommit();
                await until(`the delete of literal ${extra}`, () => !idl()[extra]);
            }
            const kept = current.slice(0, literals.length);
            const changing = kept.map((x, i) => ({ x, to: literals[i] })).filter(({ x, to }) => nameOf(x) !== to);
            const stamp = Date.now();
            for (const [k, { x }] of changing.entries()) {
                const tmp = `__mlm_literal_${stamp}_${k}`;
                L(x).name = tmp;
                await flushCommit();
                await until(`the temporary name of literal ${x}`, () => nameOf(x) === tmp);
            }
            for (const { x, to } of changing) {
                L(x).name = to;
                await flushCommit();
                await until(`the literal ${to}`, () => nameOf(x) === to);
            }
            for (const to of literals.slice(kept.length)) {
                L(enumeratorId).addLiteral(to);
                await flushCommit();
                const id = await waitFor(`the new literal ${to}`, () => ids(idl()[enumeratorId]?.literals).find((x) => nameOf(x) === to && !kept.includes(x)), DELETE_WAIT_MS);
                created.push(id);
            }
            const now = ids(idl()[enumeratorId]?.literals).map(nameOf);
            if (JSON.stringify(now) !== JSON.stringify(literals)) throw new Error(`The literals of '${name}' are ${JSON.stringify(now)}, not ${JSON.stringify(literals)}.`);
        });
    });
}

/** The seed keys of a potency: only the slots that are set. */
function potSeed(p: StoredPotency | undefined): Record<string, number> {
    const out: Record<string, number> = {};
    if (!p) return out;
    if (p.start !== null) out.start = p.start;
    if (p.end !== null) out.end = p.end;
    if (p.depth !== null) out.depth = p.depth;
    return out;
}

/** One undo entry for `build`; on a host failure, the created objects are deleted in reverse once initialised. */
async function carryOut(build: (created: Id[]) => Promise<void>): Promise<ExecResult> {
    const created: Id[] = [];
    try {
        await inUndoGroup(() => build(created));
    } catch (e) {
        let deleted = 0;
        for (const id of [...created].reverse()) {
            if (!idl()[id]) continue;
            await waitForSlot(id, 'name');
            await flushCommit();
            try { L(id).delete(); deleted++; } catch (err) { console.warn('[mlm] edits rollback: could not delete', id, err); }
        }
        await flushCommit();
        return { ok: false, stage: 'host', message: messageOf(e), cleanup: { deleted } };
    }
    return { ok: true, created };
}

const refuse = (message: string): ExecResult => ({ ok: false, stage: 'plan', message });

/** FR-3: an untyped clabject on a level, with an optional potency and isAbstract (R-LVL-1, R-TYP-5). */
export function createTopClabject(modelId: Id, req: { levelId: Id; name: string; pot?: StoredPotency; isAbstract?: boolean }): Promise<ExecResult> {
    return runExclusive(async () => {
        const m = readDeepModel(store.getState() as unknown as DState, modelId);
        const lv = m.elements.get(req.levelId);
        if (!lv || lv.cls !== 'Model') return refuse(`'${lv?.name ?? req.levelId}' is not a level (R-LVL-1)`);
        if (req.name.trim() === '') return refuse('A new clabject needs a name (R-LVL-1)');
        if (lv.elements.some((x) => m.elements.get(x)?.name === req.name)) return refuse(`'${lv.name}' already has an element named '${req.name}' (R-LVL-1)`);
        const pf = preflight(modelId, { metaclasses: ['Clabject'], freeNames: [{ containerId: lv.id, names: [req.name] }], existingIds: [lv.id] });
        if (pf) return { ok: false, stage: 'preflight', message: pf };
        return carryOut(async (created) => {
            const seed = { name: req.name, ...potSeed(req.pot), isAbstract: !!req.isAbstract, isMultiType: false };
            const r = createInstance(modelId, 'Clabject', lv.id, 'elements', seed);
            if (!r.ok || !r.id) throw new Error(`Jjodel did not create the Clabject '${req.name}' (${r.reason ?? 'no reason given'}).`);
            created.push(r.id);
            await executorHooks.placeNewNode?.(modelId, r.id);
            // The seeded slots read back before the group closes, so the next operation sees them (review fix, BUG-1).
            await slotsLanded([{ id: r.id, slots: seed }]);
        });
    });
}

/** The message of a delete the user cancelled in the confirmation (deleteWithCascade, stage 'plan'). */
export const DELETE_CANCELLED = 'The delete was cancelled.';

/** How long a delete may take to leave the store before it counts as failed, in ms. */
const DELETE_WAIT_MS = 5000;

/** True once the element is no longer in idlookup (after a flush), false after `ms`. */
async function goneWithin(id: Id, ms = DELETE_WAIT_MS): Promise<boolean> {
    await flushCommit();
    try {
        await waitFor(`the delete of ${id}`, () => !idl()[id], ms);
        return true;
    } catch {
        return false;
    }
}

/** The canvas vertex of an element (a graph vertex whose `model` is the element), or null when it is not drawn. */
export function vertexOf(elementId: Id): Id | null {
    for (const d of Object.values(idl())) {
        if (d && typeof d.className === 'string' && /Vertex$/.test(d.className) && d.model === elementId) return d.id as Id;
    }
    return null;
}

/**
 * FR-5.2, FR-5.3 (§5.3 with the amendment of 2026-11-30): planDelete gives the set and the summary; `confirm` is
 * asked only when the delete also removes other clabjects (instances, or the clabjects of a deleted level), with
 * their names; then, inside one undo group and in planDelete's `order`, every clabject or level that is a node on the
 * canvas goes with `syncDeleteVertex(vertexId)` (its edges and its element with it, canvasToJjom.ts:402-488), and
 * every other element (fields, enumerators, elements not drawn) with `L(id).delete()`. An element already gone with
 * an earlier one is skipped. A refusal, and a cancel (`DELETE_CANCELLED`), return stage 'plan' and change nothing.
 */
export function deleteWithCascade(modelId: Id, ids: readonly Id[], confirm: (s: DeletePlan['summary'], names: readonly string[]) => Promise<boolean>): Promise<ExecResult> {
    return runExclusive(async () => {
        const m = readDeepModel(store.getState() as unknown as DState, modelId);
        const plan = planDelete(m, buildIndex(m), ids);
        if (!plan.ok) return refuse(plan.message);
        const others = plan.cascade.filter((x) => m.elements.get(x)?.cls === 'Clabject').map((x) => m.elements.get(x)!.name);
        if (others.length > 0 && !(await confirm(plan.summary, others))) return refuse(DELETE_CANCELLED);
        return carryOut(async () => {
            // One element at a time, each waited for until it has left the store: a delete can land later than one
            // commit (measured in run S5-M0 after a delete and its Undo), and a delete issued while another is still
            // pending was lost in the same runs.
            for (const x of plan.order) {
                if (!idl()[x]) continue;
                const cls = m.elements.get(x)?.cls;
                const v = cls === 'Clabject' || cls === 'Model' ? vertexOf(x) : null;
                if (v) {
                    syncDeleteVertex(v);
                    if (await goneWithin(x)) continue;
                    // syncDeleteVertex returns silently when it cannot use the vertex (canvasToJjom.ts:490).
                    console.warn('[mlm] deleteWithCascade: the element outlived syncDeleteVertex; deleting it directly', { element: x, vertex: v });
                }
                L(x).delete();
                if (!(await goneWithin(x))) throw new Error(`Jjodel did not delete '${m.elements.get(x)?.name ?? x}'.`);
            }
            // The canvas's own writes after the delete join this undo entry (review fix pass).
            await untilQuiet();
        });
    });
}

/** The enumerators of a package (DEnumerator records whose father is the package). */
const enumeratorsOf = (pkg: Id): Raw[] => (Object.values(idl()) as Raw[]).filter((d) => d?.className === 'DEnumerator' && d.father === pkg);

/** E1 (FR-4.5): a DEnumerator with its literals in `mlmTypes`, appended to the level's `ownedEnumerations`. */
export function addEnumeration(modelId: Id, req: { levelId: Id; name: string; literals: readonly string[] }): Promise<ExecResult> {
    return runExclusive(async () => {
        const m = readDeepModel(store.getState() as unknown as DState, modelId);
        const plan = planAddEnumeration(m, buildIndex(m), req);
        if (!plan.ok) return refuse(plan.message);
        const pkg = ids(idl()[modelId]?.packages).find((p) => idl()[p]?.name === MLM_TYPES_PACKAGE);
        if (!pkg) return { ok: false, stage: 'preflight', message: `The deep model has no package '${MLM_TYPES_PACKAGE}'.` };
        const pf = preflight(modelId, { metaclasses: [], freeNames: [], existingIds: [plan.levelId, pkg] });
        if (pf) return { ok: false, stage: 'preflight', message: pf };
        return carryOut(async (created) => {
            const before = new Set(enumeratorsOf(pkg).map((d) => d.id as Id));
            L(pkg).addEnumerator(plan.name);
            const en = await waitFor(`the enumeration ${plan.name}`, () => enumeratorsOf(pkg).find((d) => !before.has(d.id) && d.name === plan.name)?.id as Id | undefined);
            created.push(en);
            for (const lit of plan.literals) {
                L(en).addLiteral(lit);
                created.push(await waitFor(`the literal ${lit}`, () => ids(idl()[en]?.literals).find((x) => idl()[x]?.name === lit && !created.includes(x))));
            }
            if (!(await waitForSlot(plan.levelId, 'ownedEnumerations'))) throw new Error(`The slot 'ownedEnumerations' of '${plan.levelId}' did not appear.`);
            const owned = ids(idl()[slotOf(plan.levelId, 'ownedEnumerations').id]?.values);
            slotOf(plan.levelId, 'ownedEnumerations').values = [...owned, en];
            await waitFor(`${plan.name} in ownedEnumerations`, () => ids(idl()[slotOf(plan.levelId, 'ownedEnumerations').id]?.values).includes(en));
        });
    });
}
