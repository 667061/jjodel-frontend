/**
 * MLM edits and enumerations (thesis plan Task 18; architecture §5.3; design 02-design.md §4, §9.3).
 * Single-gesture edits (`setPotency`, `setValue`, `setFlag`, `rename`, `setDataType`) and `setLiterals` are one
 * synchronous call each: while an MLM operation runs they change nothing and show U.alert('w', BUSY_MESSAGE) (C5);
 * an id that does not resolve to an element changes nothing (C4); otherwise they write what they are given.
 * `createTopClabject` and `addEnumeration` are async operations under the executor's lock, each one undo entry.
 * Reference slots are written `$slot.values = [id]`, attribute slots `$slot.value = v` (model/CLAUDE.md §9.3).
 */
import { LPointerTargetable, store } from '../../../joiner';
import type { DState } from '../../../joiner';
import { U } from '../../../common/U';
import { createInstance } from '../../editor-v2/hooks/createAdapter';
import { syncDeleteVertex } from '../../editor-v2/sync/canvasToJjom';
import { buildIndex } from '../../../model/mlm/deepIndex';
import { MLM_TYPES_PACKAGE } from '../../../model/mlm/languageSpec';
import { planAddEnumeration, planDelete } from '../../../model/mlm/plans';
import type { DeletePlan, Refusal } from '../../../model/mlm/plans';
import type { DeepModel, Id, StoredPotency } from '../../../model/mlm/types';
import { readDeepModel } from './deepModelReader';
import { pointerOf } from './mlmMarker';
import { BUSY_MESSAGE, isExecuting, preflightProblem, runExclusive } from './executor';
import type { ExecResult } from './executor';
import { WAIT_MS, flushCommit, inUndoGroup, waitFor, waitForSlot } from './settle';

// ---------------------------------------------------------------- helpers (not exported)

type Raw = Record<string, any>;
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const idsOf = (vals: unknown): Id[] => arr(vals).filter((x): x is string => typeof x === 'string' && x.length > 0);
const L = (id: Id): any => LPointerTargetable.fromPointer(id as never) as any;
const idl = (): Raw => (store.getState() as unknown as { idlookup: Raw }).idlookup;
const msgOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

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

/** Writes an attribute slot; null clears it. The clear is `value = undefined`: `values = []` leaves an attribute slot's
 *  value in place (measured 2026-12-01, 04-implementation.md), as it does a reference slot's (model/CLAUDE.md §9.3). */
function writeAttr(slot: any, v: unknown): void {
    if (v === null || v === undefined) slot.value = undefined;
    else slot.value = v;
}

function deepNow(modelId: Id): DeepModel {
    return readDeepModel(store.getState() as DState, modelId);
}

/** Runs body in one undo group; on an error, deletes what was made (reverse order) after the group has closed (§5.2 step 9). */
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

// ---------------------------------------------------------------- single-gesture edits

/** Stores start, end, depth (null clears that slot), in one call: one undo entry. */
export function setPotency(id: Id, p: StoredPotency): void {
    if (busy()) return;
    const slots = [slotOf(id, 'start'), slotOf(id, 'end'), slotOf(id, 'depth')];
    if (slots.some((s) => !s)) return;
    writeAttr(slots[0], p.start);
    writeAttr(slots[1], p.end);
    writeAttr(slots[2], p.depth);
}

/** Stores the string exactly; null clears the value. */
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
 * field write (model/CLAUDE.md §3.12), as executeAddAttribute does for a taken name (C15).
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

/** Points the attribute's type at dataType (a primitive classifier or a DEnumerator id). */
export function setDataType(attributeId: Id, dataType: Id): void {
    if (busy()) return;
    const slot = slotOf(attributeId, 'type');
    if (!slot || typeof dataType !== 'string' || !idl()[dataType]) return;
    slot.values = [dataType];
}

// ---------------------------------------------------------------- top clabjects (C10)

const refuse = (message: string): Refusal => ({ ok: false, rule: 'R-INST-2', message });

/** Pure: null when a top clabject named req.name may be created on req.levelId; otherwise the refusal. */
export function planTopClabject(m: DeepModel, req: { levelId: Id; name: string }): Refusal | null {
    const lv = m.elements.get(req.levelId);
    if (!lv || lv.cls !== 'Model') return refuse(`'${lv?.name ?? req.levelId}' is not a level (R-INST-2)`);
    if (req.name.trim() === '') return refuse(`A new clabject needs a name (R-INST-2)`);
    const names = lv.elements.map((x) => m.elements.get(x)?.name);
    if (names.includes(req.name)) return refuse(`'${lv.name}' already has an element named '${req.name}' (R-INST-2)`);
    return null;
}

/** Creates an untyped clabject on req.levelId; potency stored only when pot is given, isAbstract only when given. */
export function createTopClabject(modelId: Id, req: { levelId: Id; name: string; pot?: StoredPotency; isAbstract?: boolean }): Promise<ExecResult> {
    return runExclusive(async () => {
        const refusal = planTopClabject(deepNow(modelId), req);
        if (refusal) return { ok: false, stage: 'plan', message: refusal.message };
        const problem = preflightProblem(idl(), modelId, { metaclasses: ['Clabject'], freeNames: [], existingIds: [req.levelId] });
        if (problem) return { ok: false, stage: 'preflight', message: problem };

        const seed: Record<string, string | number | boolean> = { name: req.name };
        if (req.pot) for (const k of ['start', 'end', 'depth'] as const) if (req.pot[k] !== null) seed[k] = req.pot[k] as number;
        if (req.isAbstract !== undefined) seed.isAbstract = req.isAbstract;
        const made: Id[] = [];
        return hosted(made, async () => {
            await waitForSlot(req.levelId, 'elements');
            const r = createInstance(modelId, 'Clabject', req.levelId, 'elements', seed);
            if (!r.ok || !r.id) throw new Error(`clabject '${req.name}' was not created: ${(r as { reason?: string }).reason ?? 'the host created no instance'}`);
            const id = r.id as Id;
            await waitFor(`clabject '${req.name}' (${id}) in idlookup`, () => idl()[id]?.className === 'DObject');
            made.push(id);
            // createInstance writes the seeded slots in a later deferral (measured ~600 ms after the create); read them
            // back before the group closes, or they land after it as a second undo entry (statement 23).
            await waitFor(`the seeded slots of clabject '${req.name}' to read back`, () =>
                Object.entries(seed).every(([k, v]) => slotValues(id, k)?.[0] === v || String(slotValues(id, k)?.[0]) === String(v)));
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

/** Creates a DEnumerator req.name with req.literals (in order) in the 'mlmTypes' package and appends it to the level's ownedEnumerations. */
export function addEnumeration(modelId: Id, req: { levelId: Id; name: string; literals: readonly string[] }): Promise<ExecResult> {
    return runExclusive(async () => {
        const m = deepNow(modelId);
        const plan = planAddEnumeration(m, buildIndex(m), req);
        if (!plan.ok) return { ok: false, stage: 'plan', message: plan.message };
        if (!idl()[plan.levelId]) return { ok: false, stage: 'preflight', message: `'${plan.levelId}' is not in the project.` };
        const pkg = idsOf(idl()[modelId]?.packages).find((p) => idl()[p]?.className === 'DPackage' && idl()[p]?.name === MLM_TYPES_PACKAGE);
        if (!pkg) return { ok: false, stage: 'preflight', message: `The deep model has no '${MLM_TYPES_PACKAGE}' package.` };

        const made: Id[] = [];
        return hosted(made, async () => {
            // The package's forward list may lag (model/CLAUDE.md §3.6): find the new enumerator by father and name.
            const enumsOfPkg = (): Id[] => Object.keys(idl()).filter((k) => idl()[k]?.className === 'DEnumerator' && idl()[k]?.father === pkg);
            const before = new Set(enumsOfPkg());
            if (!L(pkg).addEnumerator(plan.name)) throw new Error(`the host refused the enumerator '${plan.name}'`);
            const enumId = await waitFor(`enumerator '${plan.name}'`, () => enumsOfPkg().find((k) => !before.has(k) && idl()[k]?.name === plan.name));
            made.push(enumId);
            for (const lit of plan.literals) {
                const n = literalIds(enumId).length;
                if (!L(enumId).addLiteral(lit)) throw new Error(`the host refused the literal '${lit}'`);
                const lid = await waitFor(`literal '${lit}' of '${plan.name}'`, () => {
                    const ls = literalIds(enumId);
                    return ls.length === n + 1 && idl()[ls[n]]?.name === lit ? ls[n] : undefined;
                });
                made.push(lid);
            }
            await waitForSlot(plan.levelId, 'ownedEnumerations');
            const owned = [...idsOf(slotValues(plan.levelId, 'ownedEnumerations')), enumId];
            L(plan.levelId).$ownedEnumerations.values = owned;
            await waitFor(`ownedEnumerations of '${plan.levelId}' to read back`, () => {
                const got = idsOf(slotValues(plan.levelId, 'ownedEnumerations'));
                return got.length === owned.length && owned.every((x, i) => got[i] === x);
            });
        });
    });
}

/** Makes the enumerator's literals exactly `literals`, in order (positional replace). */
export function setLiterals(enumeratorId: Id, literals: readonly string[]): void {
    if (busy()) return;
    const rec = typeof enumeratorId === 'string' ? idl()[enumeratorId] : undefined;
    if (rec?.className !== 'DEnumerator') return;
    const problem = literalsProblem(String(rec.name ?? ''), literals);
    if (problem) { U.alert('w', problem); return; }
    void replaceLiterals(enumeratorId, [...literals]).catch((e) => U.alert('w', msgOf(e)));
}

/**
 * The positional replace of setLiterals in two passes (Elias C20). Jjodel's rename refuses a name a sibling literal still
 * has, and it checks the committed store, so: pass 1 renames the kept literals whose name changes to temporary unique
 * names and deletes the surplus ones (from the end); once that is committed, pass 2 renames them to their targets and
 * adds the extra literals. Literal ids of kept positions are kept.
 */
async function replaceLiterals(enumeratorId: Id, literals: readonly string[]): Promise<void> {
    const E = literalIds(enumeratorId);
    const common = Math.min(E.length, literals.length);
    const renames: Array<[Id, string, string]> = [];
    const tag = Date.now().toString(36);
    for (let i = 0; i < common; i++) if (idl()[E[i]]?.name !== literals[i]) renames.push([E[i], `__mlm_tmp_${tag}_${i}`, literals[i]]);
    const surplus = E.slice(literals.length);
    // Pass 1.
    for (const [id, tmp] of renames) L(id).name = tmp;
    for (const id of [...surplus].reverse()) L(id).delete();
    if (renames.length > 0 || surplus.length > 0) {
        await flushCommit();
        await waitFor(`the literals of '${enumeratorId}' to take temporary names`,
            () => renames.every(([id, tmp]) => idl()[id]?.name === tmp) && surplus.every((id) => !idl()[id]));
    }
    // Pass 2.
    for (const [id, , name] of renames) L(id).name = name;
    for (let i = E.length; i < literals.length; i++) L(enumeratorId).addLiteral(literals[i]);
    await flushCommit();
    await waitFor(`the literals of '${enumeratorId}' to read back`, () => {
        const now = literalIds(enumeratorId).map((l) => idl()[l]?.name);
        return now.length === literals.length && literals.every((n, i) => now[i] === n);
    });
}

// ---------------------------------------------------------------- delete with cascade (Task 19; FR-5.2, FR-5.3)

/** Every DVertex of an element, over the whole lookup (the test of EditorV2.tsx:216; no graph id is given here). */
const vertexIdsOf = (elementId: Id): Id[] => {
    const look = idl();
    return Object.keys(look).filter((k) => look[k]?.className === 'DVertex' && look[k]?.model === elementId);
};

/**
 * Deletes ids with everything planDelete adds (instances, fields, contained clabjects, a level's enumerations), in one
 * undo entry. `confirm` is called only when clabjects other than the requested ones go (C6), with their names by level,
 * then name. An element with a vertex goes through `syncDeleteVertex` (its edges first, then the element and every
 * vertex of it); one without, such as an enumerator, through `L(id).delete()` (design §5.3).
 */
export function deleteWithCascade(modelId: Id, ids: readonly Id[], confirm: (s: DeletePlan['summary'], names: readonly string[]) => Promise<boolean>): Promise<ExecResult> {
    return runExclusive(async () => {
        const m = deepNow(modelId);
        const plan = planDelete(m, buildIndex(m), ids);
        if (!plan.ok) return { ok: false, stage: 'plan', message: plan.message };

        const levelOf = (x: Id): number => {
            const c = m.elements.get(m.elements.get(x)?.container ?? '');
            return c?.cls === 'Model' && c.level != null ? c.level : Number.MAX_SAFE_INTEGER;
        };
        const nameOfEl = (x: Id): string => m.elements.get(x)?.name ?? x;
        const others = plan.cascade.filter((x) => m.elements.get(x)?.cls === 'Clabject')
            .sort((a, b) => levelOf(a) - levelOf(b) || (nameOfEl(a) < nameOfEl(b) ? -1 : nameOfEl(a) > nameOfEl(b) ? 1 : 0));
        if (others.length > 0 && !(await confirm(plan.summary, others.map(nameOfEl)))) {
            return { ok: false, stage: 'plan', message: 'Delete cancelled.' };
        }
        // The dialog is modal, but Jjodel's own panels can still edit meanwhile.
        if (plan.order.some((x) => !idl()[x])) {
            return { ok: false, stage: 'preflight', message: 'The model changed while the dialog was open; nothing was deleted.' };
        }

        const fail: { msg: string | null } = { msg: null };
        try {
            await inUndoGroup(async () => {
                try {
                    const vertices: Id[] = [];
                    const literals: Id[] = [];
                    for (const id of plan.order) {
                        if (!idl()[id]) continue;
                        // An enumerator goes with its literals (Elias C19): its .delete() leaves the DEnumLiteral records.
                        if (idl()[id]?.className === 'DEnumerator') {
                            const ls = literalIds(id);
                            for (const l of ls) L(l)?.delete();
                            literals.push(...ls);
                        }
                        const vs = vertexIdsOf(id);
                        if (vs.length > 0) syncDeleteVertex(vs[0]);
                        else L(id).delete();
                        vertices.push(...vs);
                    }
                    // The element's .delete() leaves its DVertex records (measured 2026-12-01, 04-implementation.md T19.3):
                    // delete them too, so no vertex remains whose element was deleted (statement 63).
                    for (const v of vertices) L(v)?.delete();
                    await waitFor('the deleted elements, their literals and vertices to leave idlookup',
                        () => plan.order.every((x) => !idl()[x]) && literals.every((l) => !idl()[l]) && vertices.every((v) => !idl()[v]));
                } catch (e) { fail.msg = msgOf(e); }
            });
        } catch (e) {
            if (fail.msg === null) fail.msg = msgOf(e);
        }
        // A failed delete keeps what it deleted, as one undo entry (design §5.3 step 4; no rollback).
        if (fail.msg !== null) return { ok: false, stage: 'host', message: fail.msg };
        return { ok: true, created: [] };
    });
}
