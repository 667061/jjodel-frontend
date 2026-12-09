/**
 * MLM edits, enumerations and the cascade delete (thesis plan Tasks 18 and 19; architecture §5.3).
 *
 * Single-gesture edits (`setPotency`, `setValue`, `setFlag`, `rename`, `setDataType`) are one synchronous call each,
 * plain L-proxy writes that land in one 300 ms commit and form one undo delta (§5.3). While an MLM operation runs they
 * change nothing and show U.alert('w', BUSY_MESSAGE) (C5); an id that does not resolve to an element, or a data type
 * that is not in the project, changes nothing (C4); otherwise they write what they are given.
 * Reference slots are written `$slot.values = [id]`, attribute slots `$slot.value = v` (model/CLAUDE.md §9.3).
 * `createTopClabject`, `addEnumeration`, `setLiterals` and `deleteWithCascade` are async operations under the
 * executor's lock (`runExclusive`), each one undo entry (`inUndoGroup`).
 * Enumerations are E1 (decision 0008): a Jjodel `DEnumerator` in the deep model's `mlmTypes` package, listed in the
 * `ownedEnumerations` of the level that defines it.
 * Combined from runs S5-M0 and S5-M2 (2026-12-07, Elias's file-by-file review).
 */
import { LPointerTargetable, store } from '../../../joiner';
import type { DState } from '../../../joiner';
import { U } from '../../../common/U';
import { createInstance } from '../../editor-v2/hooks/createAdapter';
import { syncDeleteVertex } from '../../editor-v2/sync/canvasToJjom';
import { buildIndex } from '../../../model/mlm/deepIndex';
import { runChecker } from '../../../model/mlm/checker/runChecker';
import { MLM_TYPES_PACKAGE } from '../../../model/mlm/languageSpec';
import { planAddEnumeration, planDelete } from '../../../model/mlm/plans';
import type { DeletePlan, Refusal } from '../../../model/mlm/plans';
import type { DeepModel, Id, StoredPotency } from '../../../model/mlm/types';
import { readDeepModel } from './deepModelReader';
import { pointerOf } from './mlmMarker';
import { BUSY_MESSAGE, executorHooks, isExecuting, preflightProblem, rollback, runExclusive, slotsLanded } from './executor';
import type { ExecResult } from './executor';
import { flushCommit, inUndoGroup, waitFor, waitForSlot } from './settle';

// ---------------------------------------------------------------- helpers (not exported)

type Raw = Record<string, any>;
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const idsOf = (vals: unknown): Id[] => arr(vals).filter((x): x is string => typeof x === 'string' && x.length > 0);
const L = (id: Id): any => LPointerTargetable.fromPointer(id as never) as any;
const idl = (): Raw => (store.getState() as unknown as { idlookup: Raw }).idlookup;
const msgOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const refuse = (message: string): ExecResult => ({ ok: false, stage: 'plan', message });

/** The raw values of the slot `slot` of object `objId`, or undefined. */
function slotValues(objId: Id, slot: string): unknown[] | undefined {
    const look = idl();
    for (const f of arr(look[objId]?.features)) {
        const v = typeof f === 'string' ? look[f] : undefined;
        const feature = pointerOf(v?.instanceof);
        if (v && feature && look[feature]?.name === slot) return arr(v.values);
    }
    return undefined;
}

/** An object's MLM name (its name slot), else the record's name. */
function nameOf(id: Id): string | undefined {
    const v = slotValues(id, 'name')?.[0];
    if (typeof v === 'string') return v;
    const n = idl()[id]?.name;
    return typeof n === 'string' ? n : undefined;
}

/** The L slot `$slot` of a DObject id, or undefined when the id is no DObject or has no such slot (C4 guard). */
function slotOf(id: Id, slot: string): any {
    if (typeof id !== 'string' || idl()[id]?.className !== 'DObject') return undefined;
    try { return L(id)?.['$' + slot] ?? undefined; } catch { return undefined; }
}

/** True (and the alert shown) while an MLM operation runs (C5). */
function busy(): boolean {
    if (!isExecuting()) return false;
    U.alert('w', BUSY_MESSAGE);
    return true;
}

/** Writes an attribute slot; null clears it with `value = null` (stored as `[null]`, read as no value; measured in run
 *  S5-M0). `values = []` leaves an attribute slot's value in place (measured in runs S5-M0 and S5-M2). */
function writeAttr(slot: any, v: unknown): void {
    slot.value = v === undefined ? null : v;
}

function deepNow(modelId: Id): DeepModel {
    return readDeepModel(store.getState() as DState, modelId);
}

/** One undo entry for `build`, which records every id it creates at once; on a host failure the group is closed and
 *  the created objects are deleted in reverse once initialised (the executor's step 9). */
async function carryOut(build: (created: Id[]) => Promise<void>): Promise<ExecResult> {
    const created: Id[] = [];
    try {
        await inUndoGroup(() => build(created));
    } catch (e) {
        const deleted = await rollback(created);
        return { ok: false, stage: 'host', message: msgOf(e), cleanup: { deleted } };
    }
    return { ok: true, created };
}

// ---------------------------------------------------------------- single-gesture edits

/**
 * The potency bound of a typed element (decision 0015; architecture §5.3, amendment of 2026-12-07; FR-5.4): applies
 * `p` to element `id` in a copy of `m`, runs WF-10 alone on the copy, and returns the message of a WF-10 record on
 * `id`, else null. Pure: `m` is not changed. An untyped element, a WF-9 triple (WF-10 skips WF-9's case) and a record
 * on another element are not refusals; an id that is not in `m` gives null.
 */
export function potencyRefusal(m: DeepModel, id: Id, p: StoredPotency): string | null {
    const e = m.elements.get(id);
    if (!e) return null;
    const elements = new Map(m.elements);
    elements.set(id, { ...e, pot: p } as typeof e);
    const report = runChecker({ ...m, elements }, { only: ['WF-10'] });
    return report.records.find((r) => r.rule === 'WF-10' && r.element === id)?.message ?? null;
}

/** The deep model an object belongs to: the DModel at the end of its father chain, or null. */
function modelOf(id: Id): Id | null {
    const look = idl();
    let cur: Id | undefined = id;
    for (let i = 0; i < 64 && typeof cur === 'string'; i++) {
        const r: Raw | undefined = look[cur];
        if (!r) return null;
        if (r.className === 'DModel') return cur;
        cur = pointerOf(r.father);
    }
    return null;
}

/**
 * Stores start, end, depth (null clears that slot), in one call: one undo entry. Returns null when stored, else the
 * reason nothing was written: BUSY_MESSAGE while an MLM operation runs, WF-10's text above the bound of a typed
 * element (`potencyRefusal`, decision 0015), or a note that the id is no element with a potency.
 */
export function setPotency(id: Id, p: StoredPotency): string | null {
    if (busy()) return BUSY_MESSAGE;
    const slots = [slotOf(id, 'start'), slotOf(id, 'end'), slotOf(id, 'depth')];
    const modelId = slots.some((s) => !s) ? null : modelOf(id);
    if (modelId == null) return `'${id}' is not an element with a potency.`;
    const refusal = potencyRefusal(deepNow(modelId), id, p);
    if (refusal != null) return refusal;
    writeAttr(slots[0], p.start);
    writeAttr(slots[1], p.end);
    writeAttr(slots[2], p.depth);
    return null;
}

/** Stores the string exactly (D2); null clears the value. */
export function setValue(attributeId: Id, value: string | null): void {
    if (busy()) return;
    const slot = slotOf(attributeId, 'value');
    if (!slot) return;
    writeAttr(slot, value);
}

/** Stores the flag. */
export function setFlag(clabjectId: Id, flag: 'isAbstract' | 'isMultiType', on: boolean): void {
    if (busy()) return;
    const slot = slotOf(clabjectId, flag);
    if (!slot) return;
    slot.value = on;
}

/**
 * Stores the name (also on a DEnumerator). A name a sibling already uses is written as given (C4, C16): Jjodel's rename
 * refuses it (R-S1-2, `LObject.set_name`), so it is written to the name slot, whose slot -> name propagation is a direct
 * field write (model/CLAUDE.md §3.12), as executeAddAttribute does for a taken name (C15). WF-17 reports duplicates.
 */
export function rename(id: Id, name: string): void {
    if (busy()) return;
    const rec = idl()[id];
    if (rec?.className === 'DEnumerator') { L(id).name = name; return; }
    const slot = slotOf(id, 'name');
    if (!slot) return;
    const father = idl()[rec.father];
    const siblings = father?.className === 'DValue' ? idsOf(father.values) : father?.className === 'DModel' ? idsOf(father.objects) : [];
    const taken = siblings.some((s) => s !== id && idl()[s]?.className === 'DObject' && nameOf(s) === name);
    if (taken) slot.value = name;
    else L(id).name = name;
}

/** Points the attribute's type at dataType (a primitive classifier or a DEnumerator id); an id not in the project changes nothing. */
export function setDataType(attributeId: Id, dataType: Id): void {
    if (busy()) return;
    const slot = slotOf(attributeId, 'type');
    if (!slot || typeof dataType !== 'string' || !idl()[dataType]) return;
    slot.values = [dataType];
}

// ---------------------------------------------------------------- top clabjects (FR-3; C10)

const refusal = (message: string): Refusal => ({ ok: false, rule: 'R-INST-2', message });

/** Pure: null when a top clabject named req.name may be created on req.levelId; otherwise the refusal (S5-M2 C10). */
export function planTopClabject(m: DeepModel, req: { levelId: Id; name: string }): Refusal | null {
    const lv = m.elements.get(req.levelId);
    if (!lv || lv.cls !== 'Model') return refusal(`'${lv?.name ?? req.levelId}' is not a level (R-INST-2)`);
    if (req.name.trim() === '') return refusal('A new clabject needs a name (R-INST-2)');
    const names = lv.elements.map((x) => m.elements.get(x)?.name);
    if (names.includes(req.name)) return refusal(`'${lv.name}' already has an element named '${req.name}' (R-INST-2)`);
    return null;
}

/** FR-3: an untyped clabject on a level, with an optional potency (stored only when given) and isAbstract (R-LVL-1, R-TYP-5). */
export function createTopClabject(modelId: Id, req: { levelId: Id; name: string; pot?: StoredPotency; isAbstract?: boolean }): Promise<ExecResult> {
    return runExclusive(async () => {
        const r0 = planTopClabject(deepNow(modelId), req);
        if (r0) return refuse(r0.message);
        const problem = preflightProblem(idl(), modelId, { metaclasses: ['Clabject'], freeNames: [{ containerId: req.levelId, names: [req.name] }], existingIds: [req.levelId] });
        if (problem) return { ok: false, stage: 'preflight', message: problem };
        const seed: Record<string, string | number | boolean> = { name: req.name, isAbstract: !!req.isAbstract, isMultiType: false };
        if (req.pot) for (const k of ['start', 'end', 'depth'] as const) if (req.pot[k] !== null) seed[k] = req.pot[k] as number;
        return carryOut(async (created) => {
            if (!(await waitForSlot(req.levelId, 'elements'))) throw new Error(`The slot 'elements' of '${req.levelId}' did not appear.`);
            const r = createInstance(modelId, 'Clabject', req.levelId, 'elements', seed);
            if (!r.ok || !r.id) throw new Error(`Jjodel did not create the Clabject '${req.name}' (${r.reason ?? 'no reason given'}).`);
            const id = r.id as Id;
            created.push(id);
            await executorHooks.placeNewNode?.(modelId, id);
            // createInstance writes the seeded slots in a later deferral: read them back before the group closes, or they
            // land after it as a second undo entry, and the next operation plans on an empty name (S5-M0 BUG-1).
            await slotsLanded([{ id, slots: seed }]);
        });
    });
}

// ---------------------------------------------------------------- enumerations (E1, FR-4.5)

/** Pure: null when the literal list is acceptable; otherwise the planAddEnumeration message. */
export function literalsProblem(enumName: string, literals: readonly string[]): string | null {
    if (literals.length === 0) return `Enumeration '${enumName}' needs at least one literal (R-FEAT-2)`;
    if (literals.some((l) => l.trim() === '')) return `Enumeration '${enumName}' has an empty literal (R-FEAT-2)`;
    const dup = literals.find((l, i) => literals.indexOf(l) !== i);
    if (dup !== undefined) return `Enumeration '${enumName}' has the literal '${dup}' twice (R-FEAT-2)`;
    return null;
}

/** The literal ids of an enumerator, in order (raw). */
const literalIds = (enumId: Id): Id[] => idsOf(idl()[enumId]?.literals);
/** The literal names of an enumerator, in order (raw). */
const literalNames = (enumId: Id): Array<string | undefined> => literalIds(enumId).map((l) => idl()[l]?.name);
/** The enumerators of a package (DEnumerator records whose father is the package; model/CLAUDE.md §3.6). */
const enumeratorsOf = (pkg: Id): Id[] => Object.keys(idl()).filter((k) => idl()[k]?.className === 'DEnumerator' && idl()[k]?.father === pkg);

/** Creates a DEnumerator req.name with req.literals (in order) in the 'mlmTypes' package and appends it to the level's ownedEnumerations. */
export function addEnumeration(modelId: Id, req: { levelId: Id; name: string; literals: readonly string[] }): Promise<ExecResult> {
    return runExclusive(async () => {
        const m = deepNow(modelId);
        const plan = planAddEnumeration(m, buildIndex(m), req);
        if (!plan.ok) return refuse(plan.message);
        const pkg = idsOf(idl()[modelId]?.packages).find((p) => idl()[p]?.className === 'DPackage' && idl()[p]?.name === MLM_TYPES_PACKAGE);
        if (!pkg) return { ok: false, stage: 'preflight', message: `The deep model has no '${MLM_TYPES_PACKAGE}' package.` };
        const problem = preflightProblem(idl(), modelId, { metaclasses: [], freeNames: [], existingIds: [plan.levelId, pkg] });
        if (problem) return { ok: false, stage: 'preflight', message: problem };

        return carryOut(async (created) => {
            const before = new Set(enumeratorsOf(pkg));
            if (!L(pkg).addEnumerator(plan.name)) throw new Error(`The host refused the enumerator '${plan.name}'.`);
            const enumId = await waitFor(`enumerator '${plan.name}'`, () => enumeratorsOf(pkg).find((k) => !before.has(k) && idl()[k]?.name === plan.name));
            created.push(enumId);
            for (const lit of plan.literals) {
                const n = literalIds(enumId).length;
                if (!L(enumId).addLiteral(lit)) throw new Error(`The host refused the literal '${lit}'.`);
                const lid = await waitFor(`literal '${lit}' of '${plan.name}'`, () => {
                    const ls = literalIds(enumId);
                    return ls.length === n + 1 && idl()[ls[n]]?.name === lit ? ls[n] : undefined;
                });
                created.push(lid);
            }
            if (!(await waitForSlot(plan.levelId, 'ownedEnumerations'))) throw new Error(`The slot 'ownedEnumerations' of '${plan.levelId}' did not appear.`);
            const owned = [...idsOf(slotValues(plan.levelId, 'ownedEnumerations')), enumId];
            L(plan.levelId).$ownedEnumerations.values = owned;
            await slotsLanded([{ id: plan.levelId, slots: { ownedEnumerations: owned } }]);
        });
    });
}

/** How long one literal step may take to read back, in ms. */
const LITERAL_WAIT_MS = 5000;

/**
 * The positional replace of setLiterals, in two passes so that no rename asks for a name another literal of the
 * enumerator still has (Jjodel's rename and addLiteral refuse it, `nameUniqueness.ts`; S5-M2 review F1, Elias C20):
 * the surplus literals are deleted (from the end), every kept literal whose name changes gets a unique temporary name,
 * then its target name; the missing ones are added at the end. Every step reads back before the next. Kept literals
 * keep their ids. New literal ids are pushed to `created` when given. Throws when a step does not land.
 */
async function replaceLiterals(enumeratorId: Id, literals: readonly string[], created?: Id[]): Promise<void> {
    const until = (what: string, ok: () => boolean) => waitFor(what, () => ok() || undefined, LITERAL_WAIT_MS);
    const current = literalIds(enumeratorId);
    for (const extra of [...current.slice(literals.length)].reverse()) {
        L(extra).delete();
        await flushCommit();
        await until(`the delete of literal ${extra}`, () => !idl()[extra]);
    }
    const kept = current.slice(0, literals.length);
    const changing = kept.map((x, i) => ({ x, to: literals[i] })).filter(({ x, to }) => idl()[x]?.name !== to);
    const stamp = Date.now().toString(36);
    for (const [k, { x }] of changing.entries()) {
        const tmp = `__mlm_literal_${stamp}_${k}`;
        L(x).name = tmp;
        await flushCommit();
        await until(`the temporary name of literal ${x}`, () => idl()[x]?.name === tmp);
    }
    for (const { x, to } of changing) {
        L(x).name = to;
        await flushCommit();
        await until(`the literal ${to}`, () => idl()[x]?.name === to);
    }
    for (const to of literals.slice(kept.length)) {
        if (!L(enumeratorId).addLiteral(to)) throw new Error(`The host refused the literal '${to}'.`);
        await flushCommit();
        const id = await waitFor(`the new literal ${to}`, () => literalIds(enumeratorId).find((x) => idl()[x]?.name === to && !kept.includes(x)), LITERAL_WAIT_MS);
        created?.push(id);
    }
    const now = literalNames(enumeratorId);
    if (JSON.stringify(now) !== JSON.stringify(literals)) throw new Error(`The literals are ${JSON.stringify(now)}, not ${JSON.stringify(literals)}.`);
}

/**
 * E1 literal editing (0008): makes the enumerator's literals exactly `literals`, in order, as one MLM operation in one
 * undo group (Elias: S5-M0 C8, S5-M2 C20; the §5.3 signature was `void`). Refused like addEnumeration (stage 'plan'):
 * no literal, an empty or a duplicate literal, or an id that is no enumerator. If a step fails part-way, the group is
 * closed and the previous literal names and order are restored by the same two-pass replace (Elias, 2026-12-07);
 * literals that the failed step had deleted come back with new ids. The result is then stage 'host'.
 */
export function setLiterals(enumeratorId: Id, literals: readonly string[]): Promise<ExecResult> {
    return runExclusive(async () => {
        const rec = typeof enumeratorId === 'string' ? idl()[enumeratorId] : undefined;
        if (rec?.className !== 'DEnumerator') return refuse(`'${String(enumeratorId)}' is not an enumeration (R-FEAT-2)`);
        const problem = literalsProblem(String(rec.name ?? ''), literals);
        if (problem) return refuse(problem);
        const previous = literalNames(enumeratorId).map((n) => String(n ?? ''));
        const created: Id[] = [];
        try {
            await inUndoGroup(() => replaceLiterals(enumeratorId, [...literals], created));
        } catch (e) {
            let restored = true;
            try { await replaceLiterals(enumeratorId, previous); } catch { restored = false; }
            const message = msgOf(e) + (restored ? '' : ` The previous literals ${JSON.stringify(previous)} could not be restored.`);
            return { ok: false, stage: 'host', message, cleanup: { deleted: created.filter((x) => !idl()[x]).length } };
        }
        return { ok: true, created };
    });
}

// ---------------------------------------------------------------- delete with cascade (Task 19; FR-5.2, FR-5.3)

/** The message of a delete the user cancelled in the confirmation (deleteWithCascade, stage 'plan'). */
export const DELETE_CANCELLED = 'Delete cancelled.';

/** How long a delete may take to leave the store before it counts as failed, in ms. */
const DELETE_WAIT_MS = 5000;

/** Every DVertex of an element, over the whole lookup (the test of EditorV2.tsx:216; no graph id is given here). */
export const vertexIdsOf = (elementId: Id): Id[] => {
    const look = idl();
    return Object.keys(look).filter((k) => look[k]?.className === 'DVertex' && look[k]?.model === elementId);
};

/** The canvas vertex of an element (its first DVertex), or null when it is not drawn. */
export function vertexOf(elementId: Id): Id | null {
    return vertexIdsOf(elementId)[0] ?? null;
}

/**
 * FR-5.2, FR-5.3 (§5.3 with the amendment of 2026-11-30): planDelete gives the set and the summary; `confirm` is asked
 * only when clabjects other than the requested ones go (instances, or the clabjects of a deleted level), with their
 * names by level, then name (C6); a model changed while the dialog was open deletes nothing. Then, inside one undo
 * group, every delete is issued in planDelete's `order` in one synchronous pass, then waited for once:
 * - an element with a vertex goes with `syncDeleteVertex(vertex)` (its edges, then the element);
 * - one without (fields without a node, enumerators) with `L(id).delete()`; an enumerator goes with its literals
 *   (Elias C19: its `.delete()` leaves the DEnumLiteral records);
 * - every DVertex of a deleted element is deleted too (the element's `.delete()` leaves them; S5-M2 C22; one graph per
 *   deep model is a known limit: the edges of a vertex in a second graph are not deleted);
 * - what is still in the store after the wait is deleted with `L(id).delete()` and waited for again (S5-M0's
 *   fallback: `syncDeleteVertex` returns silently when it cannot use the vertex).
 * The group then closes as every operation's does (flush, 300 ms, flush), with no wait for a quiet store (#158: see
 * the body). A refusal and a cancel return stage 'plan' and change nothing.
 */
export function deleteWithCascade(modelId: Id, ids: readonly Id[], confirm: (s: DeletePlan['summary'], names: readonly string[]) => Promise<boolean>): Promise<ExecResult> {
    return runExclusive(async () => {
        const m = deepNow(modelId);
        const plan = planDelete(m, buildIndex(m), ids);
        if (!plan.ok) return refuse(plan.message);

        const levelOf = (x: Id): number => {
            const c = m.elements.get(m.elements.get(x)?.container ?? '');
            return c?.cls === 'Model' && c.level != null ? c.level : Number.MAX_SAFE_INTEGER;
        };
        const nameOfEl = (x: Id): string => m.elements.get(x)?.name ?? x;
        const others = plan.cascade.filter((x) => m.elements.get(x)?.cls === 'Clabject')
            .sort((a, b) => levelOf(a) - levelOf(b) || (nameOfEl(a) < nameOfEl(b) ? -1 : nameOfEl(a) > nameOfEl(b) ? 1 : 0));
        if (others.length > 0 && !(await confirm(plan.summary, others.map(nameOfEl)))) return refuse(DELETE_CANCELLED);
        // The dialog is modal, but Jjodel's own panels can still edit meanwhile.
        if (plan.order.some((x) => !idl()[x])) {
            return { ok: false, stage: 'preflight', message: 'The model changed while the dialog was open; nothing was deleted.' };
        }

        return carryOut(async () => {
            // Planning measurement #158: every delete is issued in one synchronous pass (as S5-M2) and waited for once,
            // so the group closes within a few hundred ms of the last visible change. Awaiting each element and each
            // vertex in turn (S5-M0) kept the group open for seconds after the nodes had gone (measured 2026-12-07 on
            // :3079 at BC1: Ctrl+Z 1.4 s after the three clabjects went, operation still running, nothing restored).
            // No untilQuiet either: it held the group open while the history was quiet. The canvas writes that S5-M0's
            // untilQuiet waited for (its BUG-2) came from the vertices M0 left behind; they are deleted here.
            const elements = plan.order.filter((x) => !!idl()[x]);
            const literals: Id[] = [];
            const vertices: Id[] = [];
            for (const x of elements) {
                const vs = vertexIdsOf(x);
                vertices.push(...vs);
                if (idl()[x]?.className === 'DEnumerator') {
                    const ls = literalIds(x);
                    for (const l of ls) L(l)?.delete();
                    literals.push(...ls);
                }
                if (vs.length > 0) syncDeleteVertex(vs[0]);
                else L(x).delete();
            }
            for (const v of vertices) L(v)?.delete();
            const left = (): Id[] => [...elements, ...literals, ...vertices].filter((x) => !!idl()[x]);
            await flushCommit();
            try {
                await waitFor('the deleted elements, their literals and vertices to leave the store', () => left().length === 0, DELETE_WAIT_MS);
            } catch {
                // S5-M0's fallback, after the single wait: what outlived the pass (syncDeleteVertex returns silently when it
                // cannot use the vertex, canvasToJjom.ts:490) is deleted directly, then waited for once more.
                const survivors = left();
                console.warn('[mlm] deleteWithCascade: deleting directly what outlived the first pass', survivors);
                for (const x of survivors) { try { L(x)?.delete(); } catch { /* reported below */ } }
                await flushCommit();
                try {
                    await waitFor('the survivors of the delete to leave the store', () => left().length === 0, DELETE_WAIT_MS);
                } catch {
                    throw new Error(`Jjodel did not delete ${left().map((x) => `'${nameOfEl(x)}'`).join(', ')}.`);
                }
            }
        });
    });
}
