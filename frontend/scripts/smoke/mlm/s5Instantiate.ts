/**
 * s5Instantiate.ts -- slice S5 E2E (thesis plan Tasks 17 and 18): the MLM executor and edits in the browser.
 * Requirements: thesis/runs/S5-M2/01-requirements.md statements 1-21 (Task 17 part); design 02-design.md §9.2.
 * This script grows per task of the slice (Task 18 edits, Task 19a host hooks, Task 19 cascade delete).
 *
 * New Project "multi-level (MLM)" through the dashboard dialog (as s3Project.ts makes it) -> the deep model opens in
 * the MLM tab. BC1 (requirements §1.1) is then built through the shell, in the page, through the Vite dev server's
 * source URLs:
 *   levels O1..O3 (and O4, O1_2, O1_3) with executeAddLevel; Component (1,1,3) and Customer (3,3,1) on O0 with
 *   createInstance (setup, not under test: Task 17 has no createTopClabject); Component.weight, serialNumber,
 *   Customer.fullName and RacingFrame's extensions with executeAddAttribute; the enumerator FrameMaterial with
 *   DEnumerator.new / DEnumLiteral.new (setup: addEnumeration is Task 18); RacingFrame, RocketA1XL, Frame134123 and
 *   SusanStorm with executeInstantiate.
 * Each check reads its result from the store (deepModelReader.readDeepModel, raw idlookup counts, the undo history
 * statehistory[DUser.current].undoable). Undo is Ctrl/Cmd+Z after a click on the canvas pane (a real gesture).
 * A failed setup step is one FAIL; the checks that depend on it then FAIL with "setup missing: ...".
 * Negative controls (P12): the statement-6 predicate must reject a RacingFrame with a third field; the
 * "counts unchanged" predicate must reject counts with one more DObject.
 *
 * Task 18 (task18, statements 22-35a and the Task 18 parts of 18 and 18a) runs on a second MLM project: O0's
 * Bicycle and Component with createTopClabject, FrameMaterial with addEnumeration, then the edits of edits.ts
 * (setPotency, setValue, setFlag, rename, setDataType, setLiterals), each read back from the store. U.alert calls
 * are recorded from the JjodelEvents.TOAST event U.alert dispatches. Statement 35 saves, reloads and reopens.
 * Negative control (P12): the statement-35 predicate must reject the three BC1 literals.
 *
 * Task 19 (task19, statements 44-63a and the delete parts of 18, 18a, 18b) runs on a third MLM project with BC1
 * built through the shell: the MLM tab's node and edge menus, the Delete key, the ConfirmDialog, deleteWithCascade
 * at the shell (with a confirm callback of the script), leftover vertices and edges, Undo.
 * Negative controls (P12): the statement-51 dialog predicate must reject a dialog naming only RocketA1XL; the
 * statement-47 predicate must reject the store selection read before the menu action (Lonely).
 * Nodes are not placed until S7 and nothing fits the view, so the UI helpers click only points that hit their target
 * (document.elementFromPoint) and pan the canvas with drags on the empty pane when needed (05-test-recheck.md).
 *
 * Combined branch `mlm-instantiate` (runs S5-M0 and S5-M2, 2026-12-07): the checks whose expected behaviour Elias's
 * choices changed are adapted (S18a, S35a: setLiterals is async and returns its refusal; S35: a third non-append
 * step; S47: canvas selection through SELECT_NODE; S51, S60a: S5-M0's dialog text), and S5-M0's unique checks are
 * added (BUG-1 back to back; ENUM: no menu on an enumeration node, its delete refused with the note), plus the
 * setLiterals rollback check and task158 (planning measurement #158 on the full BC1, a fourth MLM project).
 * Expected on the branch head: only PASS lines, five `CONTROL ok ...` lines and
 * `SUMMARY pass=97 fail=0 controls_ok=5 controls_broken=0`, exit 0. S5_ONLY=17,18,19,158 runs only those parts.
 *
 *   PROBE_URL=http://localhost:3079 MLM_BROWSER=msedge \
 *     node --disable-warning=ExperimentalWarning --experimental-strip-types scripts/smoke/mlm/s5Instantiate.ts
 */
import type { Page } from '@playwright/test';
import { URL, WAIT_MS, check, control, launch, summary } from './lib.ts';

const EX = '/src/components/mlm/shell/executor.ts';
const RD = '/src/components/mlm/shell/deepModelReader.ts';
const CA = '/src/components/editor-v2/hooks/createAdapter.ts';
const TAB = '.dock-tabpane-active .mlm-tab';
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const BUSY = { ok: false, stage: 'plan', message: 'Another MLM operation is running.' };
const NO_SUCH_TYPE = 'Pointer_S5_NO_SUCH_TYPE';

type Pot = { start: number | null; end: number | null; depth: number | null };
/** A DeepElement as readDeepModel returns it (only the fields the checks read). */
type El = { id: string; cls: string; name: string; pot: Pot; types: string[]; container: string | null; level?: number; elements?: string[];
    features?: string[]; supers?: string[]; isAbstract?: boolean | null; isMultiType?: boolean | null; dataType?: { kind: string; id?: string } | null; value?: string | null };
type Els = Record<string, El>;
type Snap = { objs: number; vals: number; verts: number; hist: number };
type Exec = { ok: boolean; created?: string[]; stage?: string; message?: string; cleanup?: unknown };

/** Ids found while building; a missing one makes the dependent check fail. */
const I: Record<string, string> = {};
const need = (k: string): string => { if (!I[k]) throw new Error(`setup missing: ${k}`); return I[k]; };

const potIs = (p: Pot | undefined, s: number | null, e: number | null, d: number | null) => !!p && p.start === s && p.end === e && p.depth === d;
const NONE: [null, null, null] = [null, null, null];
const sameCounts = (a: Snap, b: Snap) => a.objs === b.objs && a.vals === b.vals && a.verts === b.verts;
const eq = (a: unknown, b: unknown) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
function canon(v: unknown): unknown {
    if (Array.isArray(v)) return v.map(canon);
    if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, canon((v as any)[k])]));
    return v;
}

// ---------------------------------------------------------------- page helpers

async function waitUntil(page: Page, fn: (arg: any) => boolean, arg: unknown, timeout = WAIT_MS): Promise<boolean> {
    return page.waitForFunction(fn, arg, { timeout }).then(() => true, () => false);
}

/** DObject, DValue and DVertex counts over the whole idlookup, and the length of the undo history. */
async function snap(page: Page): Promise<Snap> {
    return page.evaluate(async () => {
        const w = window as any;
        const idl = w.store.getState().idlookup as Record<string, any>;
        let objs = 0, vals = 0, verts = 0;
        for (const d of Object.values(idl)) {
            if (d?.className === 'DObject') objs++;
            else if (d?.className === 'DValue') vals++;
            else if (d?.className === 'DVertex') verts++;
        }
        const st = await import('/src/redux/store.tsx');
        const j = await import('/src/joiner/index.ts');
        const hist = (st.statehistory as any)?.[(j as any).DUser?.current]?.undoable?.length ?? -1;
        return { objs, vals, verts, hist };
    });
}

/** Waits until snap() has not changed for about one second (the 300 ms commit, vertex creation by the canvas sync). */
async function settled(page: Page): Promise<Snap> {
    let prev = await snap(page);
    let same = 0;
    const end = Date.now() + WAIT_MS;
    while (Date.now() < end && same < 4) {
        await page.waitForTimeout(250);
        const cur = await snap(page);
        if (eq(cur, prev)) same++; else { same = 0; prev = cur; }
    }
    return prev;
}

/** The deep model as readDeepModel reads it, elements keyed by id. */
async function read(page: Page): Promise<Els> {
    return page.evaluate(async (a: string[]) => {
        const r = await import(a[0]);
        const m = r.readDeepModel((window as any).store.getState(), a[1]);
        return Object.fromEntries([...m.elements]);
    }, [RD, need('deep')]);
}

/** Calls one export of executor.ts in the page; a missing module or export, or a throw, comes back as a refusal-shaped result. */
async function exec(page: Page, name: string, args: unknown[]): Promise<Exec> {
    return page.evaluate(async (a: { url: string; name: string; args: unknown[] }) => {
        try {
            const ex = await import(a.url);
            if (typeof ex[a.name] !== 'function') return { ok: false, stage: 'MISSING', message: `${a.name} is not exported` };
            return await ex[a.name](...a.args);
        } catch (e) {
            return { ok: false, stage: 'THROWN', message: String((e as Error)?.message ?? e).split('\n')[0] };
        }
    }, { url: EX, name, args });
}

/** Real clicks, so that later writes are recorded as undo entries. The undo history needs two flags
 *  (reducer.ts isRelevantChangeCheck): `U.userHasInteracted`, raised by a pointerdown on the EditorV2 panel, and
 *  `statehistory.globalcanundostate`, raised by a mouseup that reaches `document`. A click on the React Flow pane
 *  raises only the first (measured 2026-12-01 on :3075: the pane's mouseup does not reach the document handler), so
 *  the bottom-left corner of the MLM column is clicked too. Measured with both clicks: a rename then adds one entry
 *  and Ctrl+Z reverts it. */
async function click(page: Page): Promise<void> {
    const pane = page.locator('.dock-tabpane-active .react-flow__pane').first();
    await pane.waitFor({ state: 'visible', timeout: WAIT_MS });
    const box = await pane.boundingBox();
    if (!box) throw new Error('no visible canvas pane in the active tab');
    await page.mouse.click(box.x + 50, box.y + 50);
    const col = await page.locator('.dock-tabpane-active .mlm-column').first().boundingBox();
    if (!col) throw new Error('no MLM column in the active tab');
    await page.mouse.click(col.x + 8, col.y + col.height - 8);
    await page.waitForTimeout(300);
}

/** One Undo: a click on the pane, then Ctrl/Cmd+Z. */
async function undo(page: Page): Promise<void> {
    await click(page);
    await page.keyboard.press(`${MOD}+z`);
}

/** Waits until none of the ids is in idlookup. */
async function gone(page: Page, ids: string[]): Promise<boolean> {
    return waitUntil(page, (xs: string[]) => { const idl = (window as any).store.getState().idlookup; return xs.every((x) => !idl[x]); }, ids, 20000);
}

const clabjectIn = (els: Els, level: string, name: string) => Object.values(els).find((e) => e.cls === 'Clabject' && e.container === level && e.name === name);
const levelNamed = (els: Els, name: string) => Object.values(els).find((e) => e.cls === 'Model' && e.name === name);
const fieldsOf = (els: Els, c: El | undefined) => (c?.features ?? []).map((f) => els[f]).filter(Boolean);

async function step(label: string, body: () => Promise<[boolean, string]>): Promise<boolean> {
    try {
        const [ok, detail] = await body();
        check(label, ok, detail);
        return ok;
    } catch (e) {
        check(label, false, e instanceof Error ? e.message.split('\n')[0] : String(e));
        return false;
    }
}

// ---------------------------------------------------------------- project (as s3Project.ts makes it)

async function newMlmProject(page: Page, name: string): Promise<string | null> {
    await page.goto(`${URL}/#/allProjects`, { waitUntil: 'domcontentloaded', timeout: 300000 });
    await page.locator('button', { hasText: 'New Project' }).first().waitFor({ state: 'visible', timeout: 300000 });
    await page.waitForTimeout(1500);
    await page.locator('button', { hasText: 'New Project' }).first().click();
    const field = page.locator('#project-name');
    await field.waitFor({ state: 'visible', timeout: 10000 });
    await field.fill(name);
    await page.locator('.dialog-content label', { hasText: 'multi-level (MLM)' }).first().click({ timeout: 5000 });
    await page.locator('.dialog-content button', { hasText: /^\s*Create/ }).last().click();
    if (!(await waitUntil(page, () => /#\/project\?id=/.test(location.hash), undefined, 30000))) return null;
    const pid = new URLSearchParams(page.url().split('#')[1]?.split('?')[1] ?? '').get('id');
    if (!pid) return null;
    await waitUntil(page, (id: string) => (window as any).LProject?.getProject?.()?.id === id && !!(window as any).store, pid);
    await waitUntil(page, (sel: string) => document.querySelectorAll(`${sel} .react-flow__pane`).length === 1, TAB);
    await page.waitForTimeout(3000);
    await page.addStyleTag({ content: '.notification-widget, .notification-content, .donation-banner { pointer-events: none !important; display: none !important; }' }).catch(() => {});
    return pid;
}

// ---------------------------------------------------------------- the Task 17 checks

async function task17(page: Page): Promise<void> {
    // Setup: project, deep model, O0, primitive types.
    await step('setup: MLM project opens in the MLM tab; deep model, O0, mlmTypes, EDouble and EString found', async () => {
        const pid = await newMlmProject(page, `S5_T17_${Date.now()}`);
        if (!pid) return [false, 'project not created or not opened'];
        const ids = await page.evaluate(async () => {
            const w = window as any;
            const idl = w.store.getState().idlookup;
            const p = idl[w.LProject.getProject().id];
            const deep = (p?.models ?? []).find((m: string) => idl[m]?._state?.mlm?.role === 'deepModel');
            const types = deep ? (idl[deep].packages ?? []).find((pk: string) => idl[pk]?.name === 'mlmTypes') : undefined;
            const mod = await import('/src/redux/selectors/selectors.ts');
            const S = (mod as any).default ?? (mod as any).Selectors;
            const prim = (n: string) => w.LPointerTargetable.from(S.getPrimitiveType(n)).id as string;
            return { deep, types, EDouble: prim('EDouble'), EString: prim('EString') };
        });
        Object.assign(I, Object.fromEntries(Object.entries(ids).filter(([, v]) => !!v)));
        const o0 = levelNamed(await read(page), 'O0');
        if (o0) I.O0 = o0.id;
        return [!!(I.deep && I.types && I.EDouble && I.EString && I.O0), JSON.stringify({ pid, ...ids, O0: I.O0 })];
    });

    // Statement 1 (FR-2.4) and statement 20 (Add level: one undo entry).
    {
        let before: Snap | null = null; let after: Snap | null = null;
        await step('S1 FR-2.4 executeAddLevel(O0) -> ok; Model "O1", level 1, types [O0], no containment parent, no stored potency', async () => {
            await click(page);
            before = await settled(page);
            const r = await exec(page, 'executeAddLevel', [need('deep'), { typeModelId: need('O0') }]);
            after = await settled(page);
            const els = await read(page);
            const e = r.ok && r.created?.length === 1 ? els[r.created[0]] : undefined;
            const father = e ? await page.evaluate((x: string) => { const idl = (window as any).store.getState().idlookup; return idl[idl[x]?.father]?.className ?? null; }, e.id) : null;
            if (e?.name === 'O1') I.O1 = e.id;
            const ok = !!e && e.cls === 'Model' && e.name === 'O1' && e.level === 1 && eq(e.types, [need('O0')]) && e.container === null
                && father === 'DModel' && potIs(e.pot, ...NONE);
            return [ok, JSON.stringify({ r, e, father })];
        });
        await step('S20 executeAddLevel adds exactly one undo entry', async () => {
            if (!before || !after) throw new Error('setup missing: S1 snapshots');
            return [after.hist === before.hist + 1 && before.hist >= 0, JSON.stringify({ before, after })];
        });
    }

    // Statement 2 (default names on a clash) and statement 20 (one Undo removes what one Add level created, and no more).
    {
        const made: Record<string, string> = {};
        let s2: Snap | null = null; let s3: Snap | null = null;
        await step('S2 FR-2.4 two more levels below O0 are named "O1_2" and then "O1_3"', async () => {
            s2 = await settled(page);
            await click(page);
            const a = await exec(page, 'executeAddLevel', [need('deep'), { typeModelId: need('O0') }]);
            s3 = await settled(page);
            await click(page);
            const b = await exec(page, 'executeAddLevel', [need('deep'), { typeModelId: need('O0') }]);
            await settled(page);
            const els = await read(page);
            const ea = a.created?.[0] ? els[a.created[0]] : undefined;
            const eb = b.created?.[0] ? els[b.created[0]] : undefined;
            if (ea) made.O1_2 = ea.id;
            if (eb) made.O1_3 = eb.id;
            return [a.ok && b.ok && ea?.name === 'O1_2' && eb?.name === 'O1_3' && ea.level === 1 && eb.level === 1, JSON.stringify({ a, b, ea: ea?.name, eb: eb?.name })];
        });
        await step('S20 one Undo removes exactly what one executeAddLevel created (O1_3 gone, O1_2 kept, counts back); a second Undo removes O1_2', async () => {
            if (!made.O1_2 || !made.O1_3 || !s2 || !s3) throw new Error('setup missing: O1_2 / O1_3');
            await undo(page);
            const g1 = await gone(page, [made.O1_3]);
            const u1 = await settled(page);
            const kept = await page.evaluate((x: string) => !!(window as any).store.getState().idlookup[x], made.O1_2);
            await undo(page);
            const g2 = await gone(page, [made.O1_2]);
            const u2 = await settled(page);
            return [g1 && kept && sameCounts(u1, s3) && g2 && sameCounts(u2, s2), JSON.stringify({ g1, kept, u1, s3, g2, u2, s2 })];
        });
    }

    // Setup: O2, O3, O4 (O4 is the target that isolates the d = 0 refusal of statement 13).
    await step('setup: levels O2, O3 and O4 with executeAddLevel (default names O<level>)', async () => {
        for (const [from, name] of [['O1', 'O2'], ['O2', 'O3'], ['O3', 'O4']]) {
            await click(page);
            const r = await exec(page, 'executeAddLevel', [need('deep'), { typeModelId: need(from) }]);
            await settled(page);
            const e = r.created?.[0] ? (await read(page))[r.created[0]] : undefined;
            if (!r.ok || e?.name !== name) return [false, JSON.stringify({ from, r, got: e?.name })];
            I[name] = e.id;
        }
        return [true, JSON.stringify({ O2: I.O2, O3: I.O3, O4: I.O4 })];
    });

    // Setup: O0's clabjects through createInstance (not under test).
    // The history must be seen to grow here: the positive control of the "no undo entry" checks of statement 21.
    await step('setup: Component (1,1,3) and Customer (3,3,1) on O0 through createInstance; the undo history grows (it records in this run)', async () => {
        await click(page);
        const h0 = (await settled(page)).hist;
        for (const [name, s, e, d] of [['Component', 1, 1, 3], ['Customer', 3, 3, 1]] as const) {
            await click(page);
            const r = await page.evaluate(async (a: any) => {
                const mod = await import(a.ca);
                return mod.createInstance(a.deep, 'Clabject', a.o0, 'elements', { name: a.name, start: a.s, end: a.e, depth: a.d }) as { ok: boolean; reason?: string };
            }, { ca: CA, deep: need('deep'), o0: need('O0'), name, s, e, d });
            if (!r.ok) return [false, `${name}: ${r.reason}`];
            const ok = await waitUntil(page, (n: string) => Object.values((window as any).store.getState().idlookup)
                .some((x: any) => x?.className === 'DObject' && x.name === n), name, 20000);
            await settled(page);
            const c = clabjectIn(await read(page), need('O0'), name);
            if (!ok || !c || !potIs(c.pot, s, e, d)) return [false, JSON.stringify({ name, c })];
            I[name] = c.id;
        }
        const h1 = (await settled(page)).hist;
        return [h0 >= 0 && h1 > h0, JSON.stringify({ Component: I.Component, Customer: I.Customer, hist: `${h0} -> ${h1}` })];
    });

    // Statement 3 (FR-4.1) and statement 20 (Add attribute: one undo entry).
    {
        let before: Snap | null = null; let after: Snap | null = null;
        await step('S3 FR-4.1 executeAddAttribute(Component, weight, EDouble, (1,1,2)) -> Component owns an untyped Attribute weight (1,1,2) of data type EDouble', async () => {
            await click(page);
            before = await settled(page);
            const r = await exec(page, 'executeAddAttribute', [need('deep'), { ownerId: need('Component'), name: 'weight', dataType: need('EDouble'), pot: { start: 1, end: 1, depth: 2 } }]);
            after = await settled(page);
            const els = await read(page);
            const a = r.ok && r.created?.length === 1 ? els[r.created[0]] : undefined;
            const owner = els[need('Component')];
            if (a) I['Component.weight'] = a.id;
            const ok = !!a && a.cls === 'Attribute' && a.name === 'weight' && a.container === need('Component') && eq(a.types, []) && potIs(a.pot, 1, 1, 2)
                && a.dataType?.kind === 'primitive' && a.dataType.id === need('EDouble') && !!owner?.features?.includes(a.id);
            return [ok, JSON.stringify({ r, a, ownerFeatures: owner?.features })];
        });
        await step('S20 executeAddAttribute adds exactly one undo entry', async () => {
            if (!before || !after) throw new Error('setup missing: S3 snapshots');
            return [after.hist === before.hist + 1 && before.hist >= 0, JSON.stringify({ before, after })];
        });
    }

    await step('setup: Component.serialNumber: EString (1,1,3); S11 Customer.fullName: EString added without pot stores no potency', async () => {
        await click(page);
        const r1 = await exec(page, 'executeAddAttribute', [need('deep'), { ownerId: need('Component'), name: 'serialNumber', dataType: need('EString'), pot: { start: 1, end: 1, depth: 3 } }]);
        await settled(page);
        await click(page);
        const r2 = await exec(page, 'executeAddAttribute', [need('deep'), { ownerId: need('Customer'), name: 'fullName', dataType: need('EString') }]);
        await settled(page);
        const els = await read(page);
        const sn = r1.created?.[0] ? els[r1.created[0]] : undefined;
        const fn = r2.created?.[0] ? els[r2.created[0]] : undefined;
        if (sn && potIs(sn.pot, 1, 1, 3)) I['Component.serialNumber'] = sn.id;
        if (fn) I['Customer.fullName'] = fn.id;
        return [!!sn && potIs(sn.pot, 1, 1, 3) && !!fn && fn.name === 'fullName' && potIs(fn.pot, ...NONE), JSON.stringify({ r1, r2, sn: sn?.pot, fn: fn?.pot })];
    });

    await step('S20 one Undo removes exactly what one executeAddAttribute created (Component keeps weight and serialNumber; counts back)', async () => {
        const b = await settled(page);
        await click(page);
        const r = await exec(page, 'executeAddAttribute', [need('deep'), { ownerId: need('Component'), name: 'scratch', dataType: need('EString'), pot: { start: 1, end: 1, depth: 1 } }]);
        await settled(page);
        if (!r.ok || !r.created?.length) return [false, JSON.stringify(r)];
        await undo(page);
        const g = await gone(page, r.created);
        const a = await settled(page);
        const els = await read(page);
        const names = fieldsOf(els, els[need('Component')]).map((f) => f.name);
        return [g && sameCounts(a, b) && eq(names, ['weight', 'serialNumber']), JSON.stringify({ g, b, a, names })];
    });

    // Statement 6 (FR-6.1) and statement 20 (Instantiate: one undo entry).
    {
        let before: Snap | null = null; let after: Snap | null = null;
        /** Statement 6 as a predicate on what was read (also run by the negative control). */
        const fr61 = (els: Els, rf: El | undefined, created: string[] | undefined): boolean => {
            if (!rf) return false;
            const f = fieldsOf(els, rf);
            return els[need('O1')]?.elements?.includes(rf.id) === true && eq(rf.types, [need('Component')]) && potIs(rf.pot, 1, 1, 2)
                && rf.isAbstract === false && rf.isMultiType === false && eq(rf.supers, []) && f.length === 2
                && f[0].name === 'weight' && potIs(f[0].pot, 1, 1, 1) && eq(f[0].types, [need('Component.weight')]) && f[0].dataType?.id === need('EDouble') && f[0].value === null
                && f[1].name === 'serialNumber' && potIs(f[1].pot, 1, 1, 2) && eq(f[1].types, [need('Component.serialNumber')]) && f[1].dataType?.id === need('EString') && f[1].value === null
                && eq(created, [rf.id, ...(rf.features ?? [])]);
        };
        await step('S6 FR-6.1 executeInstantiate(Component -> O1, RacingFrame): types [Component], (1,1,2), flags stored false, no supers, exactly weight (1,1,1) and serialNumber (1,1,2) typed by Component\'s fields, no values; created = [clabject, ...fields]', async () => {
            await click(page);
            before = await settled(page);
            const r = await exec(page, 'executeInstantiate', [need('deep'), { typeId: need('Component'), targetModelId: need('O1'), name: 'RacingFrame' }]);
            after = await settled(page);
            const els = await read(page);
            const rf = r.ok && r.created?.[0] ? els[r.created[0]] : undefined;
            if (rf?.name === 'RacingFrame') I.RacingFrame = rf.id;
            const ok = r.ok && rf?.name === 'RacingFrame' && fr61(els, rf, r.created);
            if (rf) {
                // Negative control (P12): the same predicate on a RacingFrame with a third field must be false.
                const extra = { ...rf, features: [...(rf.features ?? []), need('Component.weight')] };
                control('negative control (P12): the statement-6 predicate accepts a RacingFrame with three fields',
                    fr61({ ...els, [rf.id]: extra }, extra, [extra.id, ...extra.features]));
            } else control('negative control (P12): the statement-6 predicate accepts a RacingFrame with three fields', false);
            return [ok, JSON.stringify({ r, rf, fields: fieldsOf(els, rf) })];
        });
        await step('S20 executeInstantiate adds exactly one undo entry', async () => {
            if (!before || !after) throw new Error('setup missing: S6 snapshots');
            return [after.hist === before.hist + 1 && before.hist >= 0, JSON.stringify({ before, after })];
        });
    }

    // Statement 4 (FR-4.2).
    await step('S4 FR-4.2 executeAddAttribute(RacingFrame, topTubeLength, EDouble, (1,1,1)): owned, untyped, (1,1,1); weight and serialNumber unchanged', async () => {
        const rfId = need('RacingFrame');
        const b = await read(page);
        const typed = fieldsOf(b, b[rfId]).filter((f) => f.name === 'weight' || f.name === 'serialNumber');
        await click(page);
        const r = await exec(page, 'executeAddAttribute', [need('deep'), { ownerId: rfId, name: 'topTubeLength', dataType: need('EDouble'), pot: { start: 1, end: 1, depth: 1 } }]);
        await settled(page);
        const els = await read(page);
        const t = r.ok && r.created?.[0] ? els[r.created[0]] : undefined;
        const after = typed.map((f) => els[f.id]);
        return [!!t && t.name === 'topTubeLength' && t.container === rfId && eq(t.types, []) && potIs(t.pot, 1, 1, 1) && !!els[rfId]?.features?.includes(t.id)
            && typed.length === 2 && eq(after, typed), JSON.stringify({ r, t, typedBefore: typed, typedAfter: after })];
    });

    await step('setup: RacingFrame downTubeLength, seatTubeLength: EDouble (1,1,1); enumerator FrameMaterial (steel, aluminum, carbon); material: FrameMaterial (1,1,1)', async () => {
        for (const n of ['downTubeLength', 'seatTubeLength']) {
            await click(page);
            const r = await exec(page, 'executeAddAttribute', [need('deep'), { ownerId: need('RacingFrame'), name: n, dataType: need('EDouble'), pot: { start: 1, end: 1, depth: 1 } }]);
            if (!r.ok) return [false, `${n}: ${JSON.stringify(r)}`];
            await settled(page);
        }
        const enumId = await page.evaluate(async (pkg: string) => {
            const j = await import('/src/joiner/index.ts') as any;
            const w = window as any;
            const DEnumerator = j.DEnumerator ?? w.DEnumerator;
            const DEnumLiteral = j.DEnumLiteral ?? w.DEnumLiteral;
            DEnumerator.new('FrameMaterial', pkg, true);
            const find = () => Object.values(w.store.getState().idlookup).find((d: any) => d?.className === 'DEnumerator' && d.name === 'FrameMaterial' && d.father === pkg) as any;
            for (let i = 0; i < 200 && !find(); i++) await new Promise((r) => setTimeout(r, 50));
            const en = find();
            if (!en) return null;
            for (const l of ['steel', 'aluminum', 'carbon']) DEnumLiteral.new(l, undefined, en.id, true);
            for (let i = 0; i < 200 && (find()?.literals ?? []).length < 3; i++) await new Promise((r) => setTimeout(r, 50));
            return (find()?.literals ?? []).length === 3 ? en.id as string : null;
        }, need('types'));
        if (!enumId) return [false, 'FrameMaterial not created'];
        I.FrameMaterial = enumId;
        await click(page);
        const r = await exec(page, 'executeAddAttribute', [need('deep'), { ownerId: need('RacingFrame'), name: 'material', dataType: enumId, pot: { start: 1, end: 1, depth: 1 } }]);
        await settled(page);
        const els = await read(page);
        const m = r.created?.[0] ? els[r.created[0]] : undefined;
        const names = fieldsOf(els, els[need('RacingFrame')]).map((f) => f.name);
        return [r.ok && m?.dataType?.kind === 'enum' && m.dataType.id === enumId
            && eq(names, ['weight', 'serialNumber', 'topTubeLength', 'downTubeLength', 'seatTubeLength', 'material']), JSON.stringify({ r, m, names })];
    });

    // Statement 7 (FR-6.2).
    await step('S7 FR-6.2 executeInstantiate(RacingFrame -> O2, RocketA1XL): exactly six fields, each typed by the RacingFrame field of its name; serialNumber (1,1,1), the others (1,1,0); none typed by a Component field', async () => {
        const rfId = need('RacingFrame');
        await click(page);
        const r = await exec(page, 'executeInstantiate', [need('deep'), { typeId: rfId, targetModelId: need('O2'), name: 'RocketA1XL' }]);
        await settled(page);
        const els = await read(page);
        const ra = r.ok && r.created?.[0] ? els[r.created[0]] : undefined;
        if (ra?.name === 'RocketA1XL') I.RocketA1XL = ra.id;
        const rfField = (n: string) => fieldsOf(els, els[rfId]).find((f) => f.name === n);
        const f = fieldsOf(els, ra);
        const compFields = [need('Component.weight'), need('Component.serialNumber')];
        const each = f.map((x) => ({ n: x.name, typedOk: eq(x.types, [rfField(x.name)?.id]), potOk: x.name === 'serialNumber' ? potIs(x.pot, 1, 1, 1) : potIs(x.pot, 1, 1, 0),
            notComp: !x.types.some((t) => compFields.includes(t)), dt: x.dataType?.id === rfField(x.name)?.dataType?.id }));
        for (const x of f) I[`RocketA1XL.${x.name}`] = x.id;
        const ok = !!ra && eq(ra.types, [rfId]) && f.length === 6 && new Set(f.map((x) => x.name)).size === 6 && each.every((x) => x.typedOk && x.potOk && x.notComp && x.dt);
        return [ok, JSON.stringify({ r, each })];
    });

    // Statements 8 and 9 (FR-6.5).
    {
        let b: Snap | null = null; let created: string[] = [];
        await step('S8 FR-6.5 executeInstantiate(RocketA1XL -> O3, Frame134123) with no values: types [RocketA1XL], (1,1,0), exactly one field serialNumber (1,1,0) typed by RocketA1XL.serialNumber, no value', async () => {
            b = await settled(page);
            await click(page);
            const r = await exec(page, 'executeInstantiate', [need('deep'), { typeId: need('RocketA1XL'), targetModelId: need('O3'), name: 'Frame134123' }]);
            await settled(page);
            const els = await read(page);
            const fr = r.ok && r.created?.[0] ? els[r.created[0]] : undefined;
            created = r.created ?? [];
            const f = fieldsOf(els, fr);
            const ok = !!fr && fr.name === 'Frame134123' && fr.container === need('O3') && eq(fr.types, [need('RocketA1XL')]) && potIs(fr.pot, 1, 1, 0)
                && f.length === 1 && f[0].name === 'serialNumber' && potIs(f[0].pot, 1, 1, 0) && eq(f[0].types, [need('RocketA1XL.serialNumber')]) && f[0].value === null;
            return [ok, JSON.stringify({ r, fr, f })];
        });
        await step('S9 FR-6.5 one Undo after it: Frame134123 and its slot are gone and the counts equal those before the Instantiate', async () => {
            if (!b || created.length < 2) throw new Error('setup missing: S8 result');
            await undo(page);
            const g = await gone(page, created);
            const a = await settled(page);
            // Negative control (P12): the counts predicate must reject counts with one more DObject.
            control('negative control (P12): "counts unchanged" accepts counts with one more DObject', sameCounts({ ...a, objs: a.objs + 1 }, b));
            return [g && sameCounts(a, b), JSON.stringify({ g, before: b, after: a })];
        });
    }

    // Statement 10 (FR-6.6).
    await step('S10 FR-6.6 executeInstantiate(RocketA1XL -> O3, Frame134123, serialNumber = "s134123"): the slot holds "s134123"', async () => {
        await click(page);
        const r = await exec(page, 'executeInstantiate', [need('deep'), { typeId: need('RocketA1XL'), targetModelId: need('O3'), name: 'Frame134123', values: { serialNumber: 's134123' } }]);
        await settled(page);
        const els = await read(page);
        const fr = r.ok && r.created?.[0] ? els[r.created[0]] : undefined;
        if (fr) I.Frame134123 = fr.id;
        const f = fieldsOf(els, fr);
        return [!!fr && f.length === 1 && f[0].name === 'serialNumber' && f[0].value === 's134123', JSON.stringify({ r, f })];
    });

    // Statement 11 (FR-6.8, clabject leap).
    await step('S11 FR-6.8 executeInstantiate(Customer -> O3, SusanStorm, fullName = "Susan Storm"): types [Customer], (1,1,0), a fullName slot typed by Customer.fullName holding "Susan Storm"', async () => {
        await click(page);
        const r = await exec(page, 'executeInstantiate', [need('deep'), { typeId: need('Customer'), targetModelId: need('O3'), name: 'SusanStorm', values: { fullName: 'Susan Storm' } }]);
        await settled(page);
        const els = await read(page);
        const ss = r.ok && r.created?.[0] ? els[r.created[0]] : undefined;
        const fn = fieldsOf(els, ss).filter((f) => f.name === 'fullName');
        if (fn[0]) I['SusanStorm.fullName'] = fn[0].id;
        return [!!ss && ss.container === need('O3') && eq(ss.types, [need('Customer')]) && potIs(ss.pot, 1, 1, 0)
            && fn.length === 1 && eq(fn[0].types, [need('Customer.fullName')]) && fn[0].value === 'Susan Storm', JSON.stringify({ r, ss, fn })];
    });

    // Statement 12: no instances or owner slot written.
    await step('S12 no `instances` or `owner` slot holds a value on any object of the deep model (the scan read the non-empty types slots)', async () => {
        const r = await page.evaluate((deep: string) => {
            const idl = (window as any).store.getState().idlookup;
            const inDeep = (d: any) => { for (let c = d, n = 0; c && n < 60; c = idl[c.father], n++) if (c.id === deep) return true; return false; };
            let objects = 0, typesSeen = 0;
            const written: string[] = []; const slotsSeen: Record<string, number> = { instances: 0, owner: 0 };
            for (const d of Object.values(idl) as any[]) {
                if (d?.className !== 'DObject' || !inDeep(d)) continue;
                objects++;
                for (const v of (d.features ?? []).map((x: string) => idl[x])) {
                    const n = idl[v?.instanceof]?.name;
                    const vals = (v?.values ?? []).filter((x: unknown) => x !== null && x !== undefined && x !== '');
                    if (n === 'types' && vals.length > 0) typesSeen++;
                    if (n === 'instances' || n === 'owner') { slotsSeen[n]++; if (vals.length > 0) written.push(`${d.name}.${n}=${JSON.stringify(vals)}`); }
                }
            }
            return { objects, typesSeen, slotsSeen, written };
        }, need('deep'));
        return [r.written.length === 0 && r.typesSeen >= 4, JSON.stringify(r)];
    });

    // Statements 13-17 and 21: refusals change nothing and add no undo entry.
    const refused = async (label: string, name: string, args: () => unknown[], stage: string) => step(label, async () => {
        const xs = args();
        await click(page);
        const b = await settled(page);
        const r = await exec(page, name, xs);
        const a = await settled(page);
        return [r.ok === false && r.stage === stage && typeof r.message === 'string' && r.message.length > 0 && sameCounts(a, b) && a.hist === b.hist,
            JSON.stringify({ r, before: b, after: a })];
    });
    await refused('S13+S21 FR-6.4 Instantiate of a d = 0 clabject (Frame134123 -> O4): ok false, stage plan, message; nothing created; no undo entry',
        'executeInstantiate', () => [need('deep'), { typeId: need('Frame134123'), targetModelId: need('O4'), name: 'X13' }], 'plan');
    await refused('S15+S21 FR-6.4 Instantiate of Component with target O2 (distance 2, range 1..1): stage plan; nothing created; no undo entry',
        'executeInstantiate', () => [need('deep'), { typeId: need('Component'), targetModelId: need('O2'), name: 'X15' }], 'plan');
    await refused('S16+S21 FR-6.4 Instantiate of Component with an empty name: stage plan; nothing created; no undo entry',
        'executeInstantiate', () => [need('deep'), { typeId: need('Component'), targetModelId: need('O1'), name: '' }], 'plan');
    await refused('S17+S21 FR-4.1 Add attribute whose data type id is not in idlookup: stage preflight; nothing created; no undo entry',
        'executeAddAttribute', () => [need('deep'), { ownerId: need('RocketA1XL'), name: 'x17', dataType: NO_SUCH_TYPE, pot: { start: 1, end: 1, depth: 0 } }], 'preflight');
    await refused('S21 Add level with a blank name: stage plan; nothing created; no undo entry',
        'executeAddLevel', () => [need('deep'), { typeModelId: need('O0'), name: '  ' }], 'plan');
    // Statement 14 last: Component stays abstract afterwards.
    await step('setup: Component.isAbstract set to true through the L proxy', async () => {
        await click(page);
        await page.evaluate((id: string) => { (window as any).LPointerTargetable.fromPointer(id)['$isAbstract'].value = true; }, need('Component'));
        const ok = await waitUntil(page, (a: string[]) => {
            const idl = (window as any).store.getState().idlookup;
            const o = idl[a[0]];
            const v = (o?.features ?? []).map((x: string) => idl[x]).find((x: any) => idl[x?.instanceof]?.name === 'isAbstract');
            return (v?.values ?? []).some((x: unknown) => x === true || x === 'true');
        }, [need('Component')], 20000);
        await settled(page);
        return [ok && (await read(page))[need('Component')]?.isAbstract === true, ''];
    });
    await refused('S14+S21 FR-6.4 Instantiate of an abstract Component -> O1: stage plan; nothing created; no undo entry',
        'executeInstantiate', () => [need('deep'), { typeId: need('Component'), targetModelId: need('O1'), name: 'X14' }], 'plan');

    // Statement 18 (lock part): one starter per executor, then all three in the same tick.
    for (const starter of ['executeInstantiate', 'executeAddLevel', 'executeAddAttribute']) {
        await step(`S18 while ${starter} runs, executeInstantiate, executeAddLevel and executeAddAttribute started in the same tick each return exactly the BUSY refusal; the first completes ok; nothing of the refused ones is created`, async () => {
            const args: Record<string, unknown[]> = {
                executeInstantiate: [need('deep'), { typeId: need('RocketA1XL'), targetModelId: need('O3'), name: `Conc_${Date.now()}` }],
                executeAddLevel: [need('deep'), { typeModelId: need('O4') }],
                executeAddAttribute: [need('deep'), { ownerId: need('Customer'), name: `conc_${Date.now()}`, dataType: need('EString') }],
            };
            const seconds: [string, unknown[]][] = [
                ['executeInstantiate', [need('deep'), { typeId: need('RocketA1XL'), targetModelId: need('O3'), name: 'Busy_I' }]],
                ['executeAddLevel', [need('deep'), { typeModelId: need('O0'), name: 'Busy_L' }]],
                ['executeAddAttribute', [need('deep'), { ownerId: need('Customer'), name: 'busyAttr', dataType: need('EString') }]],
            ];
            await click(page);
            const out = await page.evaluate(async (a: any) => {
                try {
                    const ex = await import(a.url);
                    const p1 = ex[a.starter](...a.firstArgs);
                    const during = ex.isExecuting();
                    const ps = a.seconds.map(([n, xs]: [string, unknown[]]) => ex[n](...xs));
                    const r2 = await Promise.all(ps);
                    const r1 = await p1;
                    return { during, after: ex.isExecuting(), r1, r2 };
                } catch (e) { return { error: String((e as Error)?.message ?? e).split('\n')[0] }; }
            }, { url: EX, starter, firstArgs: args[starter], seconds });
            await settled(page);
            const els = Object.values(await read(page));
            const leaked = els.filter((e) => ['Busy_I', 'Busy_L', 'busyAttr'].includes(e.name)).map((e) => e.name);
            const o = out as any;
            const ok = !o.error && o.r1?.ok === true && o.during === true && o.after === false && o.r2.length === 3 && o.r2.every((x: unknown) => eq(x, BUSY)) && leaked.length === 0;
            return [ok, JSON.stringify({ out, leaked })];
        });
    }

    // Statement 19: an edit still in the 300 ms commit survives the Instantiate's Undo.
    await step('S19 an edit made right before an Instantiate (inside the 300 ms commit) survives that Instantiate\'s Undo; the instance and its fields are gone', async () => {
        const fn = need('SusanStorm.fullName');
        await click(page);
        const r = await page.evaluate(async (a: any) => {
            try {
                const w = window as any;
                const ex = await import(a.url);
                w.LPointerTargetable.fromPointer(a.fn)['$value'].value = 'Susan Q. Storm';
                return await ex.executeInstantiate(a.deep, { typeId: a.type, targetModelId: a.o3, name: 'Frame19' });
            } catch (e) { return { ok: false, stage: 'THROWN', message: String((e as Error)?.message ?? e).split('\n')[0] }; }
        }, { url: EX, fn, deep: need('deep'), type: need('RocketA1XL'), o3: need('O3') }) as Exec;
        await settled(page);
        const mid = (await read(page))[fn]?.value;
        if (!r.ok || !r.created?.length) return [false, JSON.stringify({ r, mid })];
        await undo(page);
        const g = await gone(page, r.created);
        await settled(page);
        const end = (await read(page))[fn]?.value;
        return [mid === 'Susan Q. Storm' && g && end === 'Susan Q. Storm', JSON.stringify({ r, mid, g, end })];
    });

    // Statement 5 (FR-4.4) last: it changes RocketA1XL.
    await step('S5 FR-4.4 a second attribute named weight on RocketA1XL is created: RocketA1XL has two attributes named weight', async () => {
        await click(page);
        const r = await exec(page, 'executeAddAttribute', [need('deep'), { ownerId: need('RocketA1XL'), name: 'weight', dataType: need('EDouble'), pot: { start: 1, end: 1, depth: 0 } }]);
        await settled(page);
        const els = await read(page);
        const n = fieldsOf(els, els[need('RocketA1XL')]).filter((f) => f.name === 'weight').length;
        return [r.ok && n === 2, JSON.stringify({ r, weights: n })];
    });
}

// ---------------------------------------------------------------- Task 18: edits and enumerations

const ED = '/src/components/mlm/shell/edits.ts';
const NO_SUCH_ID = 'Pointer_S5_NO_SUCH_ID';
type Alert = { priority: string; title: string; message: string };

/** Calls one export of any module in the page; returns its value, or the error text. A missing export is an error. */
async function call(page: Page, url: string, name: string, args: unknown[]): Promise<{ ret: any; threw: string | null }> {
    return page.evaluate(async (a: { url: string; name: string; args: unknown[] }) => {
        try {
            const mod = await import(a.url);
            if (typeof mod[a.name] !== 'function') return { ret: undefined, threw: `${a.name} is not exported by ${a.url}` };
            return { ret: await mod[a.name](...a.args), threw: null };
        } catch (e) {
            return { ret: undefined, threw: String((e as Error)?.message ?? e).split('\n')[0] };
        }
    }, { url, name, args });
}

/** Records every U.alert of the page: U.alert dispatches JjodelEvents.TOAST with { priority, title, message }
 *  (common/U.tsx `alert`; 'w' -> priority 'warning', and with no message argument the text is the message). */
async function recordAlerts(page: Page): Promise<void> {
    await page.evaluate(async () => {
        const w = window as any;
        const reg: any = await import('/src/events/registry.ts');
        w.__s5alerts = [];
        window.addEventListener(reg.JjodelEvents.TOAST, (e: any) => w.__s5alerts.push({
            priority: String(e.detail?.priority ?? ''), title: String(e.detail?.title ?? ''), message: String(e.detail?.message ?? ''),
        }));
    });
}
const alerts = (page: Page): Promise<Alert[]> => page.evaluate(() => [...((window as any).__s5alerts ?? [])]);
const warned = (xs: Alert[], msg: string) => xs.filter((a) => a.priority === 'warning' && a.message === msg).length;

/** An enumerator as stored: father, and its literal names in order (raw idlookup). */
async function enumInfo(page: Page, id: string): Promise<{ exists: boolean; name: string | null; father: string | null; literals: string[]; literalIds: string[] }> {
    return page.evaluate((x: string) => {
        const idl = (window as any).store.getState().idlookup;
        const e = idl[x];
        const ids: string[] = e?.literals ?? [];
        return { exists: !!e, name: e?.name ?? null, father: e?.father ?? null, literals: ids.map((l) => idl[l]?.name), literalIds: ids };
    }, id);
}

/** The raw values of one slot of an MLM object, by slot name (no filtering). */
async function slotValues(page: Page, objectId: string, slot: string): Promise<unknown[] | null> {
    return page.evaluate((a: string[]) => {
        const idl = (window as any).store.getState().idlookup;
        const v = (idl[a[0]]?.features ?? []).map((x: string) => idl[x]).find((x: any) => idl[x?.instanceof]?.name === a[1]);
        return v ? [...(v.values ?? [])] : null;
    }, [objectId, slot]);
}

/** Polls read() until pred holds; returns the last read and whether it held. */
async function readUntil(page: Page, pred: (els: Els) => boolean, timeout = 20000): Promise<{ els: Els; ok: boolean }> {
    const end = Date.now() + timeout;
    let els = await read(page);
    while (!pred(els) && Date.now() < end) { await page.waitForTimeout(200); els = await read(page); }
    return { els, ok: pred(els) };
}

async function signature(page: Page): Promise<string> {
    return page.evaluate(async (a: string[]) => {
        const r = await import(a[0]);
        return String(r.deepModelSignature((window as any).store.getState(), a[1]));
    }, [RD, need('deep')]);
}

const sameStored = (x: El | undefined, y: El | undefined) => eq(x, y);

async function task18(page: Page): Promise<void> {
    for (const k of Object.keys(I)) delete I[k];

    await step('T18 setup: a second MLM project opens in the MLM tab; deep model, O0, mlmTypes, EDouble, EString; U.alert recorder installed', async () => {
        const pid = await newMlmProject(page, `S5_T18_${Date.now()}`);
        if (!pid) return [false, 'project not created or not opened'];
        I.pid = pid;
        const ids = await page.evaluate(async () => {
            const w = window as any;
            const idl = w.store.getState().idlookup;
            const p = idl[w.LProject.getProject().id];
            const deep = (p?.models ?? []).find((m: string) => idl[m]?._state?.mlm?.role === 'deepModel');
            const types = deep ? (idl[deep].packages ?? []).find((pk: string) => idl[pk]?.name === 'mlmTypes') : undefined;
            const mod = await import('/src/redux/selectors/selectors.ts');
            const S = (mod as any).default ?? (mod as any).Selectors;
            const prim = (n: string) => w.LPointerTargetable.from(S.getPrimitiveType(n)).id as string;
            return { deep, types, EDouble: prim('EDouble'), EString: prim('EString') };
        });
        Object.assign(I, Object.fromEntries(Object.entries(ids).filter(([, v]) => !!v)));
        const o0 = levelNamed(await read(page), 'O0');
        if (o0) I.O0 = o0.id;
        await recordAlerts(page);
        return [!!(I.deep && I.types && I.EDouble && I.EString && I.O0), JSON.stringify({ pid, ...ids, O0: I.O0 })];
    });

    // Statement 22 (FR-3.1).
    await step('S22 FR-3.1 createTopClabject(O0, Bicycle, (1,1,3)) and (O0, Component, (1,1,3)): ok, created [id]; both in O0\'s elements, types empty, stored potency (1,1,3)', async () => {
        const out: unknown[] = [];
        for (const name of ['Bicycle', 'Component']) {
            await click(page);
            const r = await call(page, ED, 'createTopClabject', [need('deep'), { levelId: need('O0'), name, pot: { start: 1, end: 1, depth: 3 } }]);
            await settled(page);
            const els = await read(page);
            const c = r.ret?.ok && r.ret.created?.length === 1 ? els[r.ret.created[0]] : undefined;
            out.push({ r, c });
            if (!c || c.name !== name || c.cls !== 'Clabject' || c.container !== need('O0') || !eq(c.types, []) || !potIs(c.pot, 1, 1, 3)
                || !els[need('O0')]?.elements?.includes(c.id)) return [false, JSON.stringify(out)];
            I[name] = c.id;
        }
        return [true, JSON.stringify(out)];
    });

    // Statement 22a (C10).
    await step('S22a FR-3.1 createTopClabject without pot: the clabject has no stored potency (all three slots empty)', async () => {
        await click(page);
        const r = await call(page, ED, 'createTopClabject', [need('deep'), { levelId: need('O0'), name: 'Loose' }]);
        await settled(page);
        const c = r.ret?.ok && r.ret.created?.[0] ? (await read(page))[r.ret.created[0]] : undefined;
        const raw = c ? { start: await slotValues(page, c.id, 'start'), end: await slotValues(page, c.id, 'end'), depth: await slotValues(page, c.id, 'depth') } : null;
        const empty = (xs: unknown[] | null | undefined) => (xs ?? []).filter((x) => x !== null && x !== undefined && x !== '').length === 0;
        return [!!c && c.name === 'Loose' && potIs(c.pot, ...NONE) && !!raw && empty(raw.start) && empty(raw.end) && empty(raw.depth), JSON.stringify({ r, pot: c?.pot, raw })];
    });

    /** A refused async operation: ok false, the stage, a message; counts and history unchanged. */
    const refusedT18 = async (label: string, url: string, name: string, args: () => unknown[], stage: string) => step(label, async () => {
        const xs = args();
        await click(page);
        const b = await settled(page);
        const r = await call(page, url, name, xs);
        const a = await settled(page);
        const x = r.ret as Exec | undefined;
        return [!r.threw && x?.ok === false && x.stage === stage && typeof x.message === 'string' && x.message.length > 0 && sameCounts(a, b) && a.hist === b.hist,
            JSON.stringify({ r, before: b, after: a })];
    });
    // Statement 22b (C10).
    await refusedT18('S22b FR-3.1 createTopClabject with an empty name: { ok: false, stage: plan } with a message; nothing created; no undo entry',
        ED, 'createTopClabject', () => [need('deep'), { levelId: need('O0'), name: '', pot: { start: 1, end: 1, depth: 1 } }], 'plan');
    await refusedT18('S22b FR-3.1 createTopClabject named "Bicycle" on O0 (taken): { ok: false, stage: plan } with a message; nothing created; no undo entry',
        ED, 'createTopClabject', () => [need('deep'), { levelId: need('O0'), name: 'Bicycle', pot: { start: 1, end: 1, depth: 1 } }], 'plan');

    // Statement 23.
    await step('S23 FR-3.1 one Undo after a createTopClabject: the clabject is gone and the counts are back', async () => {
        await click(page);
        const b = await settled(page);
        const r = await call(page, ED, 'createTopClabject', [need('deep'), { levelId: need('O0'), name: 'Temp23', pot: { start: 1, end: 1, depth: 1 } }]);
        await settled(page);
        const created: string[] = r.ret?.created ?? [];
        if (!r.ret?.ok || !created.length) return [false, JSON.stringify(r)];
        await undo(page);
        const g = await gone(page, created);
        const a = await settled(page);
        const still = Object.values(await read(page)).some((e) => e.name === 'Temp23');
        return [g && !still && sameCounts(a, b), JSON.stringify({ r, g, still, before: b, after: a })];
    });

    await step('T18 setup: levels O1, O2, O3 with executeAddLevel', async () => {
        for (const [from, name] of [['O0', 'O1'], ['O1', 'O2'], ['O2', 'O3']]) {
            await click(page);
            const r = await exec(page, 'executeAddLevel', [need('deep'), { typeModelId: need(from) }]);
            await settled(page);
            const e = r.created?.[0] ? (await read(page))[r.created[0]] : undefined;
            if (!r.ok || e?.name !== name) return [false, JSON.stringify({ from, r, got: e?.name })];
            I[name] = e.id;
        }
        return [true, ''];
    });

    // S5-M0 BUG-1 (carried into the combined branch): the moment an operation returns, the reader shows what it created
    // with its names and potency, so the next operation, started at once, plans on them (the instance's field is named
    // like its type's, with its potency).
    await step('BUG-1 back to back: the moment createTopClabject, executeAddAttribute and executeInstantiate return, the reader shows every created element with its name and potency; the instance\'s field is named like its type\'s', async () => {
        await click(page);
        const r = await page.evaluate(async (a: any) => {
            const w = window as any;
            const ex = await import(a.ex);
            const ed = await import(a.ed);
            const rd = await import(a.rd);
            const seen: any[] = [];
            const look = (label: string, res: any) => {
                const dm = rd.readDeepModel(w.store.getState(), a.deep);
                seen.push({ label, ok: res?.ok, els: (res?.created ?? []).map((id: string) => { const e = dm.elements.get(id); return e ? { name: e.name, pot: e.pot } : null; }) });
            };
            const top = await ed.createTopClabject(a.deep, { levelId: a.o0, name: 'Quick', pot: { start: 1, end: 1, depth: 1 } });
            look('top', top);
            const q = top?.ok ? top.created[0] : null;
            const att = await ex.executeAddAttribute(a.deep, { ownerId: q, name: 'q', dataType: a.es, pot: { start: 1, end: 1, depth: 1 } });
            look('attr', att);
            const ins = await ex.executeInstantiate(a.deep, { typeId: q, targetModelId: a.o1, name: 'QuickI' });
            look('inst', ins);
            return seen;
        }, { ex: EX, ed: ED, rd: RD, deep: need('deep'), o0: need('O0'), o1: need('O1'), es: need('EString') });
        await settled(page);
        const p = (x: any, s: number, e: number, d: number) => x?.pot?.start === s && x?.pot?.end === e && x?.pot?.depth === d;
        const [top, att, ins] = r;
        const ok = r.length === 3 && r.every((x: any) => x.ok === true)
            && top.els[0]?.name === 'Quick' && p(top.els[0], 1, 1, 1)
            && att.els[0]?.name === 'q' && p(att.els[0], 1, 1, 1)
            && ins.els.length === 2 && ins.els[0]?.name === 'QuickI' && p(ins.els[0], 1, 1, 0) && ins.els[1]?.name === 'q' && p(ins.els[1], 1, 1, 0);
        return [ok, JSON.stringify(r)];
    });

    // Statement 32 (FR-4.5).
    await step('S32 FR-4.5 addEnumeration(O0, FrameMaterial, [steel, aluminum, carbon]): a DEnumerator in the mlmTypes package with those literals in that order; O0\'s ownedEnumerations lists it; created = [enumerator, ...literals]', async () => {
        await click(page);
        const r = await call(page, ED, 'addEnumeration', [need('deep'), { levelId: need('O0'), name: 'FrameMaterial', literals: ['steel', 'aluminum', 'carbon'] }]);
        await settled(page);
        const x = r.ret as Exec | undefined;
        const en = x?.ok && x.created?.[0] ? await enumInfo(page, x.created[0]) : null;
        const o0 = (await read(page))[need('O0')];
        if (en?.exists) I.FrameMaterial = x!.created![0];
        return [!!en && en.exists && en.name === 'FrameMaterial' && en.father === need('types') && eq(en.literals, ['steel', 'aluminum', 'carbon'])
            && !!o0?.ownedEnumerations?.includes(x!.created![0]) && eq(x!.created, [x!.created![0], ...en.literalIds]), JSON.stringify({ r, en, owned: o0?.ownedEnumerations })];
    });

    // Statement 34 (FR-4.5).
    await step('S34 FR-4.5 one Undo after an addEnumeration: the enumerator and its ownedEnumerations entry are gone; counts back', async () => {
        await click(page);
        const b = await settled(page);
        const r = await call(page, ED, 'addEnumeration', [need('deep'), { levelId: need('O0'), name: 'Colour', literals: ['red', 'blue'] }]);
        await settled(page);
        const created: string[] = r.ret?.created ?? [];
        const listed = created[0] ? !!(await read(page))[need('O0')]?.ownedEnumerations?.includes(created[0]) : false;
        if (!r.ret?.ok || !created.length || !listed) return [false, JSON.stringify({ r, listed })];
        await undo(page);
        const g = await gone(page, created);
        const a = await settled(page);
        const owned = (await read(page))[need('O0')]?.ownedEnumerations ?? [];
        const enumsAfter = await page.evaluate((t: string) => Object.values((window as any).store.getState().idlookup)
            .filter((d: any) => d?.className === 'DEnumerator' && d.father === t).map((d: any) => d.name), need('types'));
        return [g && !owned.includes(created[0]) && sameCounts(a, b) && eq(enumsAfter, ['FrameMaterial']), JSON.stringify({ g, owned, enumsAfter, before: b, after: a })];
    });

    await refusedT18('T18 addEnumeration with a duplicate literal: stage plan; nothing created; no undo entry (§9.3, planAddEnumeration refusal)',
        ED, 'addEnumeration', () => [need('deep'), { levelId: need('O0'), name: 'Dup', literals: ['red', 'red'] }], 'plan');
    await refusedT18('T18 addEnumeration with a name already on O0 (FrameMaterial): stage plan; nothing created; no undo entry (§9.3)',
        ED, 'addEnumeration', () => { need('FrameMaterial'); return [need('deep'), { levelId: need('O0'), name: 'FrameMaterial', literals: ['x'] }]; }, 'plan');

    await step('T18 setup: Component.weight EDouble (1,1,2), serialNumber EString (1,1,3); RacingBike : Bicycle and RacingFrame : Component on O1', async () => {
        for (const [name, dt, d] of [['weight', 'EDouble', 2], ['serialNumber', 'EString', 3]] as const) {
            await click(page);
            const r = await exec(page, 'executeAddAttribute', [need('deep'), { ownerId: need('Component'), name, dataType: need(dt), pot: { start: 1, end: 1, depth: d } }]);
            await settled(page);
            if (!r.ok) return [false, `${name}: ${JSON.stringify(r)}`];
        }
        for (const [type, name] of [['Bicycle', 'RacingBike'], ['Component', 'RacingFrame']]) {
            await click(page);
            const r = await exec(page, 'executeInstantiate', [need('deep'), { typeId: need(type), targetModelId: need('O1'), name }]);
            await settled(page);
            if (!r.ok || !r.created?.length) return [false, `${name}: ${JSON.stringify(r)}`];
            I[name] = r.created[0];
        }
        const rb = (await read(page))[need('RacingBike')];
        return [potIs(rb?.pot, 1, 1, 2), JSON.stringify({ RacingBike: rb?.pot })];
    });

    // Statement 33 (FR-4.5).
    await step('S33 FR-4.5 executeAddAttribute(RacingFrame, material, FrameMaterial, (1,1,1)): RacingFrame owns material whose type points at FrameMaterial', async () => {
        await click(page);
        const r = await exec(page, 'executeAddAttribute', [need('deep'), { ownerId: need('RacingFrame'), name: 'material', dataType: need('FrameMaterial'), pot: { start: 1, end: 1, depth: 1 } }]);
        await settled(page);
        const els = await read(page);
        const m = r.ok && r.created?.[0] ? els[r.created[0]] : undefined;
        const raw = m ? await slotValues(page, m.id, 'type') : null;
        return [!!m && m.container === need('RacingFrame') && m.name === 'material' && m.dataType?.kind === 'enum' && m.dataType.id === need('FrameMaterial')
            && eq(raw, [need('FrameMaterial')]), JSON.stringify({ r, dataType: m?.dataType, raw })];
    });

    await step('T18 setup: RocketA1XL : RacingFrame on O2 (weight (1,1,0) without value)', async () => {
        await click(page);
        const r = await exec(page, 'executeInstantiate', [need('deep'), { typeId: need('RacingFrame'), targetModelId: need('O2'), name: 'RocketA1XL' }]);
        await settled(page);
        if (!r.ok || !r.created?.length) return [false, JSON.stringify(r)];
        I.RocketA1XL = r.created[0];
        const els = await read(page);
        const w = fieldsOf(els, els[I.RocketA1XL]).find((f) => f.name === 'weight');
        if (w) I['RocketA1XL.weight'] = w.id;
        return [!!w && potIs(w.pot, 1, 1, 0) && w.value === null, JSON.stringify(w)];
    });

    // Statements 27 and 28 (FR-7.1).
    await step('S27 FR-7.1 setValue(RocketA1XL.weight, "920.0"): the slot holds exactly the string "920.0"', async () => {
        const w = need('RocketA1XL.weight');
        await click(page);
        const r = await call(page, ED, 'setValue', [w, '920.0']);
        const { ok } = await readUntil(page, (els) => els[w]?.value === '920.0');
        await settled(page);
        const raw = await slotValues(page, w, 'value');
        return [!r.threw && ok && eq(raw, ['920.0']), JSON.stringify({ r, raw })];
    });
    await step('S28 FR-7.1 setValue(attribute, null) clears the value (no value stored, read back as null)', async () => {
        const w = need('RocketA1XL.weight');
        await click(page);
        const r = await call(page, ED, 'setValue', [w, null]);
        const { ok } = await readUntil(page, (els) => els[w]?.value === null);
        await settled(page);
        const raw = (await slotValues(page, w, 'value')) ?? [];
        return [!r.threw && ok && raw.filter((x) => x !== null && x !== undefined && x !== '').length === 0, JSON.stringify({ r, raw })];
    });

    // Statements 25 and 26 (FR-5.1).
    {
        let b: Snap | null = null; let a: Snap | null = null;
        await step('S25 FR-5.1 setPotency(RacingBike, (2,1,1)): the stored potency is (2,1,1)', async () => {
            const rb = need('RacingBike');
            await click(page);
            b = await settled(page);
            const r = await call(page, ED, 'setPotency', [rb, { start: 2, end: 1, depth: 1 }]);
            const { ok, els } = await readUntil(page, (x) => potIs(x[rb]?.pot, 2, 1, 1));
            a = await settled(page);
            return [!r.threw && ok, JSON.stringify({ r, pot: els[rb]?.pot })];
        });
        await step('S26 FR-5.1 that setPotency added exactly one undo entry, and one Ctrl+Z restores all three slots to (1,1,2)', async () => {
            if (!b || !a) throw new Error('setup missing: S25 snapshots');
            const rb = need('RacingBike');
            await undo(page);
            const { ok, els } = await readUntil(page, (x) => potIs(x[rb]?.pot, 1, 1, 2));
            return [a.hist === b.hist + 1 && b.hist >= 0 && ok, JSON.stringify({ before: b, after: a, pot: els[rb]?.pot })];
        });
    }

    // Statement 29 (C4, C16): edits write what they are given.
    await step('S29 FR-5.1 setPotency writes a partial potency (3, -, -) and an inconsistent one (3,1,1) as given, without refusal', async () => {
        const rb = need('RacingBike');
        await click(page);
        const r1 = await call(page, ED, 'setPotency', [rb, { start: 3, end: null, depth: null }]);
        const p1 = await readUntil(page, (x) => potIs(x[rb]?.pot, 3, null, null));
        await click(page);
        const r2 = await call(page, ED, 'setPotency', [rb, { start: 3, end: 1, depth: 1 }]);
        const p2 = await readUntil(page, (x) => potIs(x[rb]?.pot, 3, 1, 1));
        await settled(page);
        return [!r1.threw && !r2.threw && p1.ok && p2.ok, JSON.stringify({ r1, r2, partial: p1.els[rb]?.pot, inconsistent: p2.els[rb]?.pot })];
    });
    await step('S29 FR-5 (C16) rename(Component, "Bicycle"), a name its sibling already uses, writes that name as given; renaming back works', async () => {
        const c = need('Component');
        await click(page);
        const r1 = await call(page, ED, 'rename', [c, 'Bicycle']);
        const d = await readUntil(page, (x) => x[c]?.name === 'Bicycle');
        await click(page);
        const r2 = await call(page, ED, 'rename', [c, 'Component']);
        const back = await readUntil(page, (x) => x[c]?.name === 'Component');
        await settled(page);
        return [!r1.threw && !r2.threw && d.ok && back.ok, JSON.stringify({ r1, r2, dup: d.els[c]?.name, back: back.els[c]?.name })];
    });
    await step('S29 FR-7.1 setValue writes a value the checker would flag ("heavy" on an EDouble field) as given', async () => {
        const w = need('RocketA1XL.weight');
        await click(page);
        const r = await call(page, ED, 'setValue', [w, 'heavy']);
        const { ok } = await readUntil(page, (els) => els[w]?.value === 'heavy');
        await click(page);
        await call(page, ED, 'setValue', [w, '920.0']);
        await readUntil(page, (els) => els[w]?.value === '920.0');
        await settled(page);
        return [!r.threw && ok, JSON.stringify(r)];
    });

    // Statement 31 (FR-5).
    await step('S31 FR-5 rename(attribute, "x") and setDataType(attribute, EString): name "x", type pointer at Jjodel\'s EString', async () => {
        await click(page);
        const r = await exec(page, 'executeAddAttribute', [need('deep'), { ownerId: need('Bicycle'), name: 'tmp31', dataType: need('EDouble'), pot: { start: 1, end: 1, depth: 1 } }]);
        await settled(page);
        if (!r.ok || !r.created?.length) return [false, JSON.stringify(r)];
        const t = r.created[0];
        I.tmp31 = t;
        await click(page);
        const r1 = await call(page, ED, 'rename', [t, 'x']);
        await click(page);
        const r2 = await call(page, ED, 'setDataType', [t, need('EString')]);
        const { ok, els } = await readUntil(page, (x) => x[t]?.name === 'x' && x[t]?.dataType?.id === need('EString'));
        await settled(page);
        const raw = await slotValues(page, t, 'type');
        return [!r1.threw && !r2.threw && ok && els[t]?.dataType?.kind === 'primitive' && eq(raw, [need('EString')]), JSON.stringify({ r1, r2, el: els[t], raw })];
    });
    await step('S31 FR-5 setDataType(attribute, FrameMaterial) points the attribute at the enumerator (§9.3: a primitive or a DEnumerator id)', async () => {
        const t = need('tmp31');
        await click(page);
        const r = await call(page, ED, 'setDataType', [t, need('FrameMaterial')]);
        const { ok, els } = await readUntil(page, (x) => x[t]?.dataType?.kind === 'enum' && x[t]?.dataType?.id === need('FrameMaterial'));
        await settled(page);
        return [!r.threw && ok, JSON.stringify({ r, dataType: els[t]?.dataType })];
    });

    // Statement 30 (C4).
    await step('S30 every single-gesture edit and setLiterals with an id that resolves to no element changes nothing (signature, counts, history); setLiterals on a non-enumerator id too', async () => {
        await click(page);
        const b = await settled(page);
        const sb = await signature(page);
        const fmB = await enumInfo(page, need('FrameMaterial'));
        const calls: [string, unknown[]][] = [
            ['setPotency', [NO_SUCH_ID, { start: 9, end: 9, depth: 9 }]], ['setValue', [NO_SUCH_ID, 'v']], ['setFlag', [NO_SUCH_ID, 'isAbstract', true]],
            ['rename', [NO_SUCH_ID, 'n']], ['setDataType', [NO_SUCH_ID, need('EString')]], ['setLiterals', [NO_SUCH_ID, ['a']]], ['setLiterals', [need('Component'), ['a', 'b']]],
        ];
        const rs = [];
        for (const [n, xs] of calls) rs.push({ n, ...(await call(page, ED, n, xs)) });
        const a = await settled(page);
        const sa = await signature(page);
        const fmA = await enumInfo(page, need('FrameMaterial'));
        // §9.3: they return nothing and change nothing; a throw is not "nothing" (it reaches the UI as an error).
        const threw = rs.filter((x) => x.threw !== null);
        return [threw.length === 0 && sa === sb && sameCounts(a, b) && a.hist === b.hist && eq(fmA, fmB), JSON.stringify({ rs, before: b, after: a, sigSame: sa === sb })];
    });

    // Statement 24 (FR-3.3).
    await step('S24 FR-3.3 setFlag(Component, isAbstract, true): stored true, potency still (1,1,3), a later Instantiate of Component is refused (stage plan, nothing created); setFlag(..., false) stores false', async () => {
        const c = need('Component');
        await click(page);
        const r = await call(page, ED, 'setFlag', [c, 'isAbstract', true]);
        const on = await readUntil(page, (x) => x[c]?.isAbstract === true);
        await click(page);
        const b = await settled(page);
        const inst = await exec(page, 'executeInstantiate', [need('deep'), { typeId: c, targetModelId: need('O1'), name: 'X24' }]);
        const a = await settled(page);
        await click(page);
        const r2 = await call(page, ED, 'setFlag', [c, 'isAbstract', false]);
        const off = await readUntil(page, (x) => x[c]?.isAbstract === false);
        await settled(page);
        return [!r.threw && !r2.threw && on.ok && potIs(on.els[c]?.pot, 1, 1, 3) && inst.ok === false && inst.stage === 'plan' && sameCounts(a, b) && off.ok,
            JSON.stringify({ r, on: on.els[c]?.isAbstract, pot: on.els[c]?.pot, inst, off: off.els[c]?.isAbstract })];
    });

    // Statement 18 (C5), the Task 18 operations: createTopClabject and addEnumeration take part in the lock.
    const busyNames = ['BusyTop', 'BusyEnum', 'Busy_L18'];
    const rounds: [string, string][] = [[ED, 'createTopClabject'], [ED, 'addEnumeration'], [EX, 'executeInstantiate']];
    for (const [sUrl, sName] of rounds) {
        await step(`S18 while ${sName} runs, createTopClabject, addEnumeration and executeAddLevel started in the same tick each return exactly the BUSY refusal; the first completes ok; nothing of the refused ones is created`, async () => {
            const tag = Date.now();
            const firstArgs: Record<string, unknown[]> = {
                createTopClabject: [need('deep'), { levelId: need('O0'), name: `Conc_${tag}`, pot: { start: 1, end: 1, depth: 1 } }],
                addEnumeration: [need('deep'), { levelId: need('O0'), name: `ConcEnum_${tag}`, literals: ['a'] }],
                executeInstantiate: [need('deep'), { typeId: need('RocketA1XL'), targetModelId: need('O3'), name: `Conc_${tag}` }],
            };
            const seconds: [string, string, unknown[]][] = [
                [ED, 'createTopClabject', [need('deep'), { levelId: need('O0'), name: 'BusyTop', pot: { start: 1, end: 1, depth: 1 } }]],
                [ED, 'addEnumeration', [need('deep'), { levelId: need('O0'), name: 'BusyEnum', literals: ['a'] }]],
                [EX, 'executeAddLevel', [need('deep'), { typeModelId: need('O0'), name: 'Busy_L18' }]],
            ];
            await click(page);
            const out = await page.evaluate(async (a: any) => {
                try {
                    const mods: Record<string, any> = { [a.ed]: await import(a.ed), [a.ex]: await import(a.ex) };
                    const p1 = mods[a.sUrl][a.sName](...a.firstArgs);
                    const during = mods[a.ex].isExecuting();
                    const r2 = await Promise.all(a.seconds.map(([u, n, xs]: [string, string, unknown[]]) => mods[u][n](...xs)));
                    const r1 = await p1;
                    return { during, after: mods[a.ex].isExecuting(), r1, r2 };
                } catch (e) { return { error: String((e as Error)?.message ?? e).split('\n')[0] }; }
            }, { ed: ED, ex: EX, sUrl, sName, firstArgs: firstArgs[sName], seconds });
            await settled(page);
            const leaked = await page.evaluate((ns: string[]) => Object.values((window as any).store.getState().idlookup)
                .filter((d: any) => (d?.className === 'DObject' || d?.className === 'DEnumerator') && ns.includes(d.name)).map((d: any) => d.name), busyNames);
            const o = out as any;
            const ok = !o.error && o.r1?.ok === true && o.during === true && o.after === false && o.r2.length === 3 && o.r2.every((x: unknown) => eq(x, BUSY)) && leaked.length === 0;
            return [ok, JSON.stringify({ out, leaked })];
        });
    }

    // Statement 18a (C5).
    // Combined branch: setLiterals is an async operation under the lock (Elias, S5-M0 C8), so it answers BUSY like the
    // other async operations (no alert of its own); the five synchronous edits still show the alert.
    await step('S18a while an executeInstantiate runs, setPotency, setValue, setFlag, rename and setDataType change nothing and each shows U.alert(\'w\', "Another MLM operation is running."); setLiterals returns exactly the BUSY refusal and changes nothing', async () => {
        const watch = [need('RacingBike'), need('RocketA1XL.weight'), need('Bicycle'), need('tmp31')];
        const pick = (els: Els) => watch.map((x) => els[x]);
        const before = pick(await read(page));
        const fmB = await enumInfo(page, need('FrameMaterial'));
        const nB = warned(await alerts(page), BUSY.message);
        await click(page);
        const out = await page.evaluate(async (a: any) => {
            try {
                const ex = await import(a.ex);
                const ed = await import(a.ed);
                const p1 = ex.executeInstantiate(a.deep, { typeId: a.rocket, targetModelId: a.o3, name: `Conc18a_${Date.now()}` });
                const during = ex.isExecuting();
                ed.setPotency(a.rb, { start: 5, end: 5, depth: 5 });
                ed.setValue(a.w, 'busy');
                ed.setFlag(a.bicycle, 'isAbstract', true);
                ed.rename(a.bicycle, 'BusyName');
                ed.setDataType(a.tmp, a.edouble);
                const rl = await ed.setLiterals(a.fm, ['busy']);
                const r1 = await p1;
                return { during, r1, rl };
            } catch (e) { return { error: String((e as Error)?.message ?? e).split('\n')[0] }; }
        }, { ex: EX, ed: ED, deep: need('deep'), rocket: need('RocketA1XL'), o3: need('O3'), rb: need('RacingBike'), w: need('RocketA1XL.weight'),
            bicycle: need('Bicycle'), tmp: need('tmp31'), edouble: need('EDouble'), fm: need('FrameMaterial') });
        await settled(page);
        const after = pick(await read(page));
        const fmA = await enumInfo(page, need('FrameMaterial'));
        const nA = warned(await alerts(page), BUSY.message);
        const o = out as any;
        const unchanged = before.every((x, i) => sameStored(x, after[i])) && eq(fmA, fmB);
        return [!o.error && o.during === true && o.r1?.ok === true && eq(o.rl, BUSY) && unchanged && nA - nB === 5, JSON.stringify({ out, unchanged, busyAlerts: `${nB} -> ${nA}` })];
    });

    // Statement 35a (C9).
    for (const [label, lits, msg] of [
        ['an empty literal', ['steel', ''], "Enumeration 'FrameMaterial' has an empty literal (R-FEAT-2)"],
        ['a duplicate literal', ['steel', 'carbon', 'steel'], "Enumeration 'FrameMaterial' has the literal 'steel' twice (R-FEAT-2)"],
        ['no literal (edge)', [], "Enumeration 'FrameMaterial' needs at least one literal (R-FEAT-2)"],
    ] as [string, string[], string][]) {
        // Combined branch (Elias, S5-M0 C8): setLiterals is validated as addEnumeration is: the refusal is its result
        // { ok: false, stage: 'plan', message }, which the caller shows; no history entry.
        await step(`S35a FR-4.5 setLiterals(FrameMaterial) with ${label} changes nothing and returns { ok: false, stage: plan } with the literalsProblem message`, async () => {
            const fm = need('FrameMaterial');
            await click(page);
            const b = await settled(page);
            const eb = await enumInfo(page, fm);
            const r = await call(page, ED, 'setLiterals', [fm, lits]);
            const a = await settled(page);
            const ea = await enumInfo(page, fm);
            return [!r.threw && eq(r.ret, { ok: false, stage: 'plan', message: msg }) && eq(ea, eb) && sameCounts(a, b) && a.hist === b.hist, JSON.stringify({ r, literals: ea.literals })];
        });
    }

    // Statement 35, non-append (QA finding; Elias C21): drop the first literal, then swap the remaining two.
    // Combined branch: setLiterals resolves with its ExecResult (ok required), and a third step renames into a name the
    // other literal still holds while it is itself renamed (S5-M2 QA F1's three cases).
    const storedLiterals = (fm: string) => page.evaluate((x: string) => {
        const idl = (window as any).store.getState().idlookup;
        const ids = (idl[x]?.literals ?? []) as string[];
        const listed = ids.map((l) => idl[l]?.name);
        const records = Object.values(idl).filter((d: any) => d?.className === 'DEnumLiteral' && d.father === x).map((d: any) => d.name).sort();
        return { listed, ids, records };
    }, fm);
    await step('S35 FR-4.5 non-append setLiterals: [steel, aluminum, carbon] -> [aluminum, carbon] -> [carbon, aluminum] -> [aluminum, titanium], each ok and read back from the store in that order, with no other literal record left under FrameMaterial', async () => {
        const fm = need('FrameMaterial');
        const start = await storedLiterals(fm);
        if (!eq(start.listed, ['steel', 'aluminum', 'carbon'])) return [false, JSON.stringify({ why: 'unexpected start', start })];
        const out: unknown[] = [];
        for (const want of [['aluminum', 'carbon'], ['carbon', 'aluminum'], ['aluminum', 'titanium']]) {
            await click(page);
            const r = await call(page, ED, 'setLiterals', [fm, want]);
            await settled(page);
            const s = await storedLiterals(fm);
            out.push({ want, r, listed: s.listed, records: s.records });
            if (r.threw || r.ret?.ok !== true || !eq(s.listed, want) || !eq(s.records, [...want].sort())) return [false, JSON.stringify(out)];
        }
        return [true, JSON.stringify(out)];
    });

    // setLiterals rollback (Elias, 2026-12-07): a host failure part-way restores the previous names and order. The
    // failure is injected by making Jjodel's LEnumerator.addLiteral refuse one name (it returns undefined, as its own
    // name gate does); the request renames all three kept literals into names the others still hold, then adds it.
    await step('setLiterals rollback: [steel, aluminum, carbon] -> [carbon, steel, aluminum, FAILS] with the last add refused by the host: stage host; the literals are again exactly [steel, aluminum, carbon] with the same ids; no literal record left over', async () => {
        const fm = need('FrameMaterial');
        await click(page);
        const r0 = await call(page, ED, 'setLiterals', [fm, ['steel', 'aluminum', 'carbon']]);
        await settled(page);
        const before = await storedLiterals(fm);
        if (r0.ret?.ok !== true || !eq(before.listed, ['steel', 'aluminum', 'carbon'])) throw new Error(`setup missing: FrameMaterial is not [steel, aluminum, carbon]: ${JSON.stringify({ r0, before })}`);
        const patched = await page.evaluate(async () => {
            const j: any = await import('/src/joiner/index.ts');
            const proto = j.LEnumerator?.prototype;
            if (!proto || typeof proto.get_addLiteral !== 'function') return false;
            const orig = proto.get_addLiteral;
            (window as any).__s5addLiteral = orig;
            proto.get_addLiteral = function (c: any) {
                const f = orig.call(this, c);
                return (name?: string, value?: unknown) => (name === 'FAILS' ? undefined : f(name, value));
            };
            return true;
        });
        if (!patched) throw new Error('setup missing: LEnumerator.prototype.get_addLiteral not found to inject the failure');
        let r: { ret: any; threw: string | null };
        try {
            await click(page);
            r = await call(page, ED, 'setLiterals', [fm, ['carbon', 'steel', 'aluminum', 'FAILS']]);
        } finally {
            await page.evaluate(async () => {
                const j: any = await import('/src/joiner/index.ts');
                if ((window as any).__s5addLiteral) j.LEnumerator.prototype.get_addLiteral = (window as any).__s5addLiteral;
            });
        }
        await settled(page);
        const after = await storedLiterals(fm);
        return [!r.threw && r.ret?.ok === false && r.ret?.stage === 'host' && eq(after.listed, before.listed) && eq(after.ids, before.ids) && eq(after.records, [...before.listed].sort()),
            JSON.stringify({ r, before: before.listed, after: after.listed, sameIds: eq(after.ids, before.ids), records: after.records })];
    });

    // Statement 35 (FR-4.5), last: it reloads the page.
    await step('S35 FR-4.5 setLiterals(FrameMaterial, [steel, aluminum, carbon, titanium]), save, reload: FrameMaterial has those four literals in that order', async () => {
        const fm = need('FrameMaterial');
        const want = ['steel', 'aluminum', 'carbon', 'titanium'];
        const four = (xs: string[]) => eq(xs, want);
        // Negative control (P12): the predicate must reject the three BC1 literals.
        control('negative control (P12): the statement-35 predicate accepts [steel, aluminum, carbon]', four(['steel', 'aluminum', 'carbon']));
        await click(page);
        const r = await call(page, ED, 'setLiterals', [fm, want]);
        const set = await waitUntil(page, (a: any) => {
            const idl = (window as any).store.getState().idlookup;
            return JSON.stringify((idl[a.fm]?.literals ?? []).map((l: string) => idl[l]?.name)) === JSON.stringify(a.want);
        }, { fm, want }, 20000);
        await settled(page);
        if (r.threw || !set) return [false, JSON.stringify({ r, now: (await enumInfo(page, fm)).literals })];
        await page.evaluate(async () => {
            const w = window as any;
            const mod = await import('/src/api/persistance/projects.ts');
            await (mod as any).ProjectsApi.save(w.LProject.getProject(), { silent: true });
        });
        await page.waitForTimeout(1500);
        await page.goto(`${URL}/#/allProjects`, { waitUntil: 'domcontentloaded', timeout: 300000 });
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 300000 });
        await page.locator('button', { hasText: 'New Project' }).first().waitFor({ state: 'visible', timeout: 300000 });
        await page.goto(`${URL}/#/project?id=${need('pid')}`, { waitUntil: 'domcontentloaded', timeout: 300000 });
        await waitUntil(page, (id: string) => (window as any).LProject?.getProject?.()?.id === id && !!(window as any).store?.getState?.().idlookup?.[id], need('pid'));
        const loaded = await waitUntil(page, (x: string) => !!(window as any).store.getState().idlookup[x], fm, WAIT_MS);
        const after = await enumInfo(page, fm);
        return [loaded && four(after.literals), JSON.stringify({ loaded, after: after.literals })];
    });
}

// ---------------------------------------------------------------- Task 19: cascade delete and the MLM tab's hooks

const EDGE_NOTE = "Types, supertypes and level membership can't be removed by deleting an edge.";
const DELETE_ITEM = 'Delete (with instances)…';
/** A node's data-id is its DVertex id, and DVertex.model is the element's id (measured 2026-12-01 on :3075:
 *  the MLM tab's O0 node has the data-id of a DVertex whose model is O0). Returns the node's selector, or a selector
 *  that matches nothing when the element has no node on the canvas. */
async function nodeOf(page: Page, elementId: string): Promise<string> {
    const vid = await page.evaluate((a: string[]) => {
        const idl = (window as any).store.getState().idlookup as Record<string, any>;
        const ids = [...document.querySelectorAll(`${a[0]} .react-flow__node`)].map((e) => e.getAttribute('data-id') ?? '');
        return ids.find((x) => idl[x]?.className === 'DVertex' && idl[x].model === a[1]) ?? null;
    }, [TAB, elementId]);
    return `${TAB} .react-flow__node[data-id="${vid ?? 'no-node-for-' + elementId}"]`;
}
const EDGE = (id: string) => `${TAB} .react-flow__edge[data-id="${id}"]`;
const noted = (xs: Alert[]) => xs.filter((a) => a.priority === 'info' && a.message === EDGE_NOTE).length;

/** What a delete check compares: counts, history, the reader's signature, and the stored shape of some elements. */
async function stateOf(page: Page, ids: string[]): Promise<{ snap: Snap; sig: string; els: Record<string, unknown> }> {
    const snap = await settled(page);
    const sig = await signature(page);
    const all = await read(page);
    const els = Object.fromEntries(ids.map((x) => {
        const e = all[x];
        return [x, e ? { name: e.name, types: e.types, pot: e.pot, value: e.value ?? null, container: e.container, features: e.features ?? null } : null];
    }));
    return { snap, sig, els };
}

/** DVertex records whose element is one of ids, and edge records (start/end vertex) touching one of ids. */
async function leftovers(page: Page, ids: string[]): Promise<{ vertices: number; edges: number }> {
    return page.evaluate((xs: string[]) => {
        const idl = (window as any).store.getState().idlookup as Record<string, any>;
        const set = new Set(xs);
        let vertices = 0, edges = 0;
        for (const d of Object.values(idl)) {
            if (d?.className === 'DVertex' && set.has(d.model)) vertices++;
            if (d && typeof d.start === 'string' && typeof d.end === 'string' && (set.has(idl[d.start]?.model) || set.has(idl[d.end]?.model))) edges++;
        }
        return { vertices, edges };
    }, ids);
}

/** All MLM element ids at or below the given ones (clabjects and their fields), from the reader. */
function closure(els: Els, roots: string[]): string[] {
    const out = new Set<string>();
    const add = (x: string) => {
        if (out.has(x) || !els[x]) return;
        out.add(x);
        for (const f of els[x].features ?? []) add(f);
        for (const c of els[x].elements ?? []) add(c);
    };
    roots.forEach(add);
    return [...out];
}

/** Closes an open context menu: Escape, then a click on the MLM column if one is still open. A menu left open would
 *  otherwise be read as the next menu (seen in the red run of 2026-12-01: the level's menu read as the clabject's). */
async function closeMenus(page: Page): Promise<void> {
    await page.keyboard.press('Escape');
    if (await page.locator('.context-menu').count()) {
        const col = await page.locator('.dock-tabpane-active .mlm-column').first().boundingBox();
        if (col) await page.mouse.click(col.x + 8, col.y + col.height - 8);
    }
    await waitUntil(page, () => !document.querySelector('.context-menu'), undefined, 3000);
}

async function relayout(page: Page): Promise<void> {
    await closeMenus(page);
    // A DOM click, as hostHooksSmoke.ts clicks the toolbar: not blocked by an overlay left by a failed earlier check.
    const ok = await page.evaluate((tab: string) => {
        const b = document.querySelector(`${tab} button[title="Auto layout"]`) as HTMLButtonElement | null;
        if (!b) return false;
        b.click();
        return true;
    }, TAB);
    if (ok) await page.waitForTimeout(2500);
}

/** Whether the topmost element at (x, y) lies inside the element that sel matches (not under the minimap, another
 *  node or outside the pane). */
async function hits(page: Page, sel: string, x: number, y: number): Promise<boolean> {
    return page.evaluate((a: { sel: string; x: number; y: number }) => !!document.elementFromPoint(a.x, a.y)?.closest(a.sel), { sel, x, y });
}

/** Pans the canvas until the screen point (x, y) lies near the pane's centre, with drags that start on empty pane
 *  spots. Needed because nodes are not placed until S7 and nothing fits the view: Auto layout leaves the viewport as
 *  it is, the toolbar has only Zoom in/out and Reset zoom, the wheel does not pan, and the minimap covers the pane's
 *  bottom right (all measured 2026-12-02 on :3075). A 100 px drag on the empty pane moves the view by 100 px.
 *  Returns where the point is after the pans. */
async function panTo(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
    for (let i = 0; i < 8; i++) {
        const pane = await page.locator(`${TAB} .react-flow__pane`).first().boundingBox();
        if (!pane) throw new Error('no visible canvas pane in the active tab');
        let dx = pane.x + pane.width / 2 - x, dy = pane.y + pane.height / 2 - y;
        if (Math.abs(dx) < 30 && Math.abs(dy) < 30) break;
        let s: { x: number; y: number } | null = null;
        for (let k = 0; k < 4 && !s; k++) {
            s = await page.evaluate((a: { t: string; dx: number; dy: number }) => {
                const p = document.querySelector(`${a.t} .react-flow__pane`) as HTMLElement | null;
                if (!p) return null;
                const r = p.getBoundingClientRect();
                const inside = (u: number, v: number) => u > r.left + 10 && u < r.right - 10 && v > r.top + 10 && v < r.bottom - 10;
                for (let v = r.top + 15; v < r.bottom - 10; v += 25) {
                    for (let u = r.left + 15; u < r.right - 10; u += 25) {
                        if (document.elementFromPoint(u, v) === p && inside(u + a.dx, v + a.dy) && document.elementFromPoint(u + a.dx, v + a.dy) !== null) return { x: u, y: v };
                    }
                }
                return null;
            }, { t: TAB, dx, dy });
            if (!s) { dx /= 2; dy /= 2; }
        }
        if (!s) break;
        await page.mouse.move(s.x, s.y);
        await page.mouse.down();
        await page.mouse.move(s.x + dx, s.y + dy, { steps: 10 });
        await page.mouse.up();
        await page.waitForTimeout(300);
        x += dx;
        y += dy;
    }
    return { x, y };
}

/** A point of the node's box (where(box)) that hits the node, panning the canvas first if it does not. */
async function nodePoint(page: Page, id: string, where: (b: { x: number; y: number; width: number; height: number }) => { x: number; y: number }): Promise<{ sel: string; x: number; y: number }> {
    const sel = await nodeOf(page, id);
    if (!(await page.locator(sel).count())) throw new Error(`setup missing: no node for ${id}`);
    let b = await page.locator(sel).first().boundingBox();
    if (!b) throw new Error(`no node box for ${id}`);
    let p = where(b);
    if (await hits(page, sel, p.x, p.y)) return { sel, ...p };
    await panTo(page, p.x, p.y);
    b = await page.locator(sel).first().boundingBox();
    if (!b) throw new Error(`no node box for ${id}`);
    p = where(b);
    if (!(await hits(page, sel, p.x, p.y))) {
        const top = await page.evaluate((a: { x: number; y: number }) => {
            const el = document.elementFromPoint(a.x, a.y);
            return el ? `${el.tagName}.${String((el as any).className?.baseVal ?? el.className).slice(0, 60)}` : 'nothing';
        }, p);
        throw new Error(`setup missing: the node of ${id} cannot be hit at ${Math.round(p.x)},${Math.round(p.y)} even after panning (on top: ${top})`);
    }
    return { sel, ...p };
}

async function nodeMenu(page: Page, id: string): Promise<string[]> {
    await closeMenus(page);
    // Near the top-left corner (the node's header): a level node's centre may be covered by its clabjects' nodes.
    const p = await nodePoint(page, id, (b) => ({ x: b.x + 12, y: b.y + 8 }));
    await page.mouse.click(p.x, p.y, { button: 'right' });
    await waitUntil(page, () => document.querySelectorAll('.context-menu .context-menu__item').length > 0, undefined, 5000);
    return page.evaluate(() => [...document.querySelectorAll('.context-menu .context-menu__item')].map((e) => (e.textContent || '').trim()).filter(Boolean));
}

async function menuChoose(page: Page, label: string): Promise<void> {
    const ok = await page.evaluate((l: string) => {
        const it = [...document.querySelectorAll('.context-menu .context-menu__item')].find((e) => (e.textContent || '').trim() === l) as HTMLElement | undefined;
        if (!it) return false;
        it.click();
        return true;
    }, label);
    if (!ok) throw new Error(`no menu item ${label}`);
}

/** Selects a node with a click near its bottom edge (away from the name editor); Shift adds to the selection.
 *  The point must hit the node (panning first if needed); a node off screen or under the minimap is setup missing. */
async function pickNode(page: Page, id: string, shift = false): Promise<void> {
    // A menu left open (its backdrop covers the canvas) would take the click. Only menu items say that a menu is open
    // (as in nodeMenu); closeMenus (Escape, a click on the column) would clear a selection being built, so it runs only then.
    if (await page.locator('.context-menu .context-menu__item').count()) await closeMenus(page);
    const p = await nodePoint(page, id, (b) => ({ x: b.x + b.width / 2, y: b.y + b.height - 6 }));
    if (shift) await page.keyboard.down('Shift');
    await page.mouse.click(p.x, p.y);
    if (shift) await page.keyboard.up('Shift');
    await page.waitForTimeout(400);
}

/** A screen point on the edge that hits the edge: the path is sampled from its midpoint outwards. When no sample hits
 *  (the edge off screen, or under the minimap: the engineer's run of 2026-12-02 clicked {985, 721.5}, under it), the
 *  canvas is panned to bring the midpoint to the pane's centre and the path is sampled again. Null when the edge has
 *  no path on the canvas. */
async function edgePointOf(page: Page, id: string): Promise<{ x: number; y: number } | null> {
    const sample = () => page.evaluate((sel: string) => {
        const p = (document.querySelector(`${sel} path[stroke="transparent"]`) ?? document.querySelector(`${sel} path[d]`)) as SVGPathElement | null;
        const m = p?.getScreenCTM();
        if (!p || !m) return null;
        const at = (f: number) => { const q = p.getPointAtLength(p.getTotalLength() * f); return { x: q.x * m.a + q.y * m.c + m.e, y: q.x * m.b + q.y * m.d + m.f }; };
        for (const f of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8]) {
            const q = at(f);
            if (document.elementFromPoint(q.x, q.y)?.closest(sel)) return { hit: true, ...q };
        }
        return { hit: false, ...at(0.5) };
    }, EDGE(id));
    let s = await sample();
    if (!s) return null;
    if (s.hit) return { x: s.x, y: s.y };
    await panTo(page, s.x, s.y);
    s = await sample();
    if (!s) return null;
    if (!s.hit) throw new Error(`setup missing: edge ${id} cannot be hit even after panning`);
    return { x: s.x, y: s.y };
}

/** The id of a stored edge between the vertices of a and b (either direction). */
async function edgeBetween(page: Page, a: string, b: string): Promise<string | null> {
    return page.evaluate((xs: string[]) => {
        const idl = (window as any).store.getState().idlookup as Record<string, any>;
        const e = Object.values(idl).find((d: any) => d && typeof d.start === 'string' && typeof d.end === 'string'
            && [idl[d.start]?.model, idl[d.end]?.model].sort().join('|') === [...xs].sort().join('|')) as any;
        return e?.id ?? null;
    }, [a, b]);
}

/** Setup hygiene: a ConfirmDialog left open by an earlier failed check would cover the canvas. Cancels it and says so. */
async function clearDialog(page: Page): Promise<boolean> {
    if (!(await page.locator('.confirm-dialog').count())) return false;
    await page.locator('.confirm-dialog button', { hasText: /^\s*Cancel\s*$/ }).first().click();
    await waitUntil(page, () => !document.querySelector('.confirm-dialog'), undefined, 5000);
    return true;
}

const dialogUp = (page: Page, timeout = 5000) => waitUntil(page, () => !!document.querySelector('.confirm-dialog'), undefined, timeout);
async function dialogText(page: Page): Promise<{ title: string; message: string; buttons: string[] } | null> {
    return page.evaluate(() => {
        const d = document.querySelector('.confirm-dialog');
        if (!d) return null;
        return {
            title: (d.querySelector('.confirm-dialog-title')?.textContent || '').trim(),
            message: (d.querySelector('.confirm-dialog-message')?.textContent || '').trim(),
            buttons: [...d.querySelectorAll('button')].map((b) => (b.textContent || '').trim()),
        };
    });
}
async function dialogPress(page: Page, label: 'Confirm' | 'Cancel'): Promise<void> {
    await page.locator('.confirm-dialog button', { hasText: new RegExp(`^\\s*${label}\\s*$`) }).first().click();
    await waitUntil(page, () => !document.querySelector('.confirm-dialog'), undefined, 5000);
}

async function task19(page: Page): Promise<void> {
    for (const k of Object.keys(I)) delete I[k];

    // Setup: a third MLM project with BC1's clabjects through the shell (all S5 functions are in by Task 19).
    await step('T19 setup: BC1 through the shell (Bicycle, Component, O1-O3, FrameMaterial, RacingBike, RacingFrame (+material), ChallengerA2XL, RocketA1XL (weight 920.0), Bike134123, Frame134123 (s134123)) and Lonely (no instances) on O0', async () => {
        const pid = await newMlmProject(page, `S5_T19_${Date.now()}`);
        if (!pid) return [false, 'project not created or not opened'];
        const ids = await page.evaluate(async () => {
            const w = window as any;
            const idl = w.store.getState().idlookup;
            const p = idl[w.LProject.getProject().id];
            const deep = (p?.models ?? []).find((m: string) => idl[m]?._state?.mlm?.role === 'deepModel');
            const mod = await import('/src/redux/selectors/selectors.ts');
            const S = (mod as any).default ?? (mod as any).Selectors;
            const prim = (n: string) => w.LPointerTargetable.from(S.getPrimitiveType(n)).id as string;
            return { deep, EDouble: prim('EDouble'), EString: prim('EString') };
        });
        Object.assign(I, Object.fromEntries(Object.entries(ids).filter(([, v]) => !!v)));
        const o0 = levelNamed(await read(page), 'O0');
        if (o0) I.O0 = o0.id;
        await recordAlerts(page);
        const go = async (url: string, name: string, args: unknown[], key?: string): Promise<void> => {
            await click(page);
            const r = await call(page, url, name, args);
            await settled(page);
            if (r.threw || r.ret?.ok === false) throw new Error(`${name} ${key ?? ''}: ${JSON.stringify(r)}`);
            if (key && r.ret?.created?.[0]) I[key] = r.ret.created[0];
        };
        const P = (s: number, e: number, d: number) => ({ start: s, end: e, depth: d });
        await go(ED, 'createTopClabject', [need('deep'), { levelId: need('O0'), name: 'Bicycle', pot: P(1, 1, 3) }], 'Bicycle');
        await go(ED, 'createTopClabject', [need('deep'), { levelId: need('O0'), name: 'Component', pot: P(1, 1, 3) }], 'Component');
        await go(ED, 'createTopClabject', [need('deep'), { levelId: need('O0'), name: 'Lonely', pot: P(1, 1, 1) }], 'Lonely');
        await go(EX, 'executeAddAttribute', [need('deep'), { ownerId: need('Lonely'), name: 'note', dataType: need('EString'), pot: P(1, 1, 1) }], 'Lonely.note');
        for (const [from, name] of [['O0', 'O1'], ['O1', 'O2'], ['O2', 'O3']]) await go(EX, 'executeAddLevel', [need('deep'), { typeModelId: need(from) }], name);
        await go(ED, 'addEnumeration', [need('deep'), { levelId: need('O0'), name: 'FrameMaterial', literals: ['steel', 'aluminum', 'carbon'] }], 'FrameMaterial');
        await go(EX, 'executeAddAttribute', [need('deep'), { ownerId: need('Component'), name: 'weight', dataType: need('EDouble'), pot: P(1, 1, 2) }]);
        await go(EX, 'executeAddAttribute', [need('deep'), { ownerId: need('Component'), name: 'serialNumber', dataType: need('EString'), pot: P(1, 1, 3) }]);
        await go(EX, 'executeInstantiate', [need('deep'), { typeId: need('Bicycle'), targetModelId: need('O1'), name: 'RacingBike' }], 'RacingBike');
        await go(EX, 'executeInstantiate', [need('deep'), { typeId: need('Component'), targetModelId: need('O1'), name: 'RacingFrame' }], 'RacingFrame');
        await go(EX, 'executeAddAttribute', [need('deep'), { ownerId: need('RacingFrame'), name: 'material', dataType: need('FrameMaterial'), pot: P(1, 1, 1) }], 'RacingFrame.material');
        await go(EX, 'executeInstantiate', [need('deep'), { typeId: need('RacingFrame'), targetModelId: need('O2'), name: 'RocketA1XL' }], 'RocketA1XL');
        await go(EX, 'executeInstantiate', [need('deep'), { typeId: need('RacingBike'), targetModelId: need('O2'), name: 'ChallengerA2XL' }], 'ChallengerA2XL');
        await go(EX, 'executeInstantiate', [need('deep'), { typeId: need('RocketA1XL'), targetModelId: need('O3'), name: 'Frame134123', values: { serialNumber: 's134123' } }], 'Frame134123');
        await go(EX, 'executeInstantiate', [need('deep'), { typeId: need('ChallengerA2XL'), targetModelId: need('O3'), name: 'Bike134123' }], 'Bike134123');
        const els = await read(page);
        const ra = els[need('RocketA1XL')];
        const w = fieldsOf(els, ra).find((f) => f.name === 'weight');
        const m = fieldsOf(els, ra).find((f) => f.name === 'material');
        if (w) I['RocketA1XL.weight'] = w.id;
        if (m) I['RocketA1XL.material'] = m.id;
        await go(ED, 'setValue', [need('RocketA1XL.weight'), '920.0']);
        await relayout(page);
        const sels = [await nodeOf(page, need('RacingFrame')), await nodeOf(page, need('O0')), await nodeOf(page, need('Lonely'))];
        const nodes = await page.evaluate((a: string[]) => a.map((x) => !!document.querySelector(x)), sels);
        return [nodes.every(Boolean), JSON.stringify({ nodes, ids: I })];
    });

    // Statement 44 (FR-11.1).
    await step('S44 FR-11.1 the MLM tab has no palette and no Duplicate button (its toolbar is there), and Ctrl/Cmd+C then V on a node proven selected adds no node and no object', async () => {
        const t = await page.evaluate((tab: string) => ({
            palette: document.querySelectorAll(`${tab} .editor-v2-palette`).length,
            duplicate: document.querySelectorAll(`${tab} button[title="Duplicate selected"]`).length,
            autoLayout: document.querySelectorAll(`${tab} button[title="Auto layout"]`).length,
        }), TAB);
        await page.keyboard.press('Escape');
        await pickNode(page, need('RacingBike'));
        const selected = await page.locator(`${TAB} .react-flow__node.selected`).count();
        const b = await stateOf(page, []);
        const nodesB = await page.locator(`${TAB} .react-flow__node`).count();
        await page.keyboard.press(`${MOD}+c`);
        await page.waitForTimeout(400);
        await page.keyboard.press(`${MOD}+v`);
        await page.waitForTimeout(2500);
        const a = await stateOf(page, []);
        const nodesA = await page.locator(`${TAB} .react-flow__node`).count();
        return [t.palette === 0 && t.duplicate === 0 && t.autoLayout === 1 && selected === 1 && nodesA === nodesB && a.snap.objs === b.snap.objs && a.sig === b.sig,
            JSON.stringify({ t, selected, nodes: `${nodesB} -> ${nodesA}`, objs: `${b.snap.objs} -> ${a.snap.objs}` })];
    });

    // Statements 45 and 46.
    await step('S45 a clabject node\'s menu is exactly "Instantiate…", "Add attribute…", "Delete (with instances)…" (no Add child, no Duplicate)', async () => {
        const menu = await nodeMenu(page, need('RacingBike'));
        await page.keyboard.press('Escape');
        return [eq(menu, ['Instantiate…', 'Add attribute…', DELETE_ITEM]), JSON.stringify(menu)];
    });
    await step('S46 a level node\'s menu is only "Delete (with instances)…"', async () => {
        const menu = await nodeMenu(page, need('O1'));
        await page.keyboard.press('Escape');
        return [eq(menu, [DELETE_ITEM]), JSON.stringify(menu)];
    });

    // Statement 47, combined branch (planning, from Elias's rule "choose by which UI must respond"; replaces C17): the
    // menu items select the clabject ON THE CANVAS through SELECT_NODE, so EditorV2 publishes CANVAS_SELECTION_CHANGED,
    // which the S6 column follows (architecture §6.2). "Selected" is the canvas selection: the node's `selected` class
    // and the last CANVAS_SELECTION_CHANGED's elementIds.
    await step('S47 "Instantiate…" and "Add attribute…" select RacingBike on the canvas (only its node selected; CANVAS_SELECTION_CHANGED names exactly RacingBike; from Lonely before) and create nothing (until S6)', async () => {
        await page.evaluate(async () => {
            const w = window as any;
            if (w.__s5sel) return;
            const reg: any = await import('/src/events/registry.ts');
            w.__s5sel = [];
            window.addEventListener(reg.JjodelEvents.CANVAS_SELECTION_CHANGED, (e: any) => w.__s5sel.push([...(e.detail?.elementIds ?? [])]));
        });
        const canvasSel = () => page.evaluate(async (a: string[]) => {
            const idl = (window as any).store.getState().idlookup as Record<string, any>;
            const nodes = [...document.querySelectorAll(`${a[0]} .react-flow__node.selected`)].map((e) => idl[e.getAttribute('data-id') ?? '']?.model ?? e.getAttribute('data-id'));
            const ev = (window as any).__s5sel as string[][];
            return { nodes, event: ev.length ? ev[ev.length - 1] : null };
        }, [TAB]);
        const out: unknown[] = [];
        const s47 = (x: { nodes: string[]; event: string[] | null }) => eq(x.nodes, [need('RacingBike')]) && eq(x.event, [need('RacingBike')]);
        for (const label of ['Instantiate…', 'Add attribute…']) {
            await closeMenus(page);
            await click(page);
            // Another clabject is selected first, so only the menu action can make RacingBike the selection.
            await pickNode(page, need('Lonely'));
            await page.waitForTimeout(300);
            const pre = await canvasSel();
            if (!eq(pre.nodes, [need('Lonely')])) throw new Error(`setup missing: Lonely is not the canvas selection before the menu (${JSON.stringify(pre)})`);
            if (label === 'Instantiate…') control('negative control (P12): the statement-47 predicate accepts the canvas selection before the menu action (Lonely)', s47(pre));
            const b = await stateOf(page, []);
            await nodeMenu(page, need('RacingBike'));
            await menuChoose(page, label);
            await page.waitForTimeout(800);
            const sel = await canvasSel();
            const a = await stateOf(page, []);
            out.push({ label, pre, sel, objs: `${b.snap.objs} -> ${a.snap.objs}`, sigSame: a.sig === b.sig });
            if (!s47(sel) || !sameCounts(a.snap, b.snap) || a.sig !== b.sig) return [false, JSON.stringify(out)];
        }
        // SELECT_NODE centres the view on the node; later checks click by position, so Auto layout runs again.
        await relayout(page);
        return [true, JSON.stringify(out)];
    });

    // Statement 61 at the shell: one attribute with instance fields; no confirmation; one undo group.
    await step('S61 deleteWithCascade([RacingFrame.material]) at the shell: ok; confirm is not called (no clabject beyond the requested ones goes); the attribute and RocketA1XL.material are gone; exactly one undo entry; one Undo restores both', async () => {
        const ids = [need('RacingFrame.material'), need('RocketA1XL.material')];
        await click(page);
        const b = await stateOf(page, ids);
        const r = await page.evaluate(async (a: any) => {
            const w = window as any;
            w.__s5confirms = [];
            try {
                const ed = await import(a.ed);
                return await ed.deleteWithCascade(a.deep, [a.id], async (s: unknown, names: string[]) => { w.__s5confirms.push({ s, names }); return true; });
            } catch (e) { return { threw: String((e as Error)?.message ?? e).split('\n')[0] }; }
        }, { ed: ED, deep: need('deep'), id: ids[0] });
        const g = await gone(page, ids);
        const a = await stateOf(page, ids);
        const confirms = await page.evaluate(() => (window as any).__s5confirms.length);
        await undo(page);
        const back = await waitUntil(page, (xs: string[]) => xs.every((x) => !!(window as any).store.getState().idlookup[x]), ids, 20000);
        const u = await stateOf(page, ids);
        return [r?.ok === true && confirms === 0 && g && a.snap.hist === b.snap.hist + 1 && back && eq(u.els, b.els),
            JSON.stringify({ r, confirms, g, hist: `${b.snap.hist} -> ${a.snap.hist}`, back })];
    });

    // Statements 51 and 54 at the shell: the names given to confirm, and Cancel.
    await step('S51+S54 deleteWithCascade([RacingFrame]) at the shell with confirm answering false: confirm called once with [RocketA1XL, Frame134123] (by level, then name); result exactly { ok: false, stage: plan, message: "Delete cancelled." }; nothing changed, no undo entry', async () => {
        const watch = [need('RacingFrame'), need('RocketA1XL'), need('Frame134123')];
        await click(page);
        const b = await stateOf(page, watch);
        const r = await page.evaluate(async (a: any) => {
            const w = window as any;
            w.__s5confirms = [];
            try {
                const ed = await import(a.ed);
                return await ed.deleteWithCascade(a.deep, [a.id], async (s: unknown, names: string[]) => { w.__s5confirms.push({ s, names: [...names] }); return false; });
            } catch (e) { return { threw: String((e as Error)?.message ?? e).split('\n')[0] }; }
        }, { ed: ED, deep: need('deep'), id: need('RacingFrame') });
        const a = await stateOf(page, watch);
        const confirms = await page.evaluate(() => (window as any).__s5confirms);
        return [eq(r, { ok: false, stage: 'plan', message: 'Delete cancelled.' }) && confirms.length === 1 && eq(confirms[0].names, ['RocketA1XL', 'Frame134123'])
            && sameCounts(a.snap, b.snap) && a.snap.hist === b.snap.hist && a.sig === b.sig, JSON.stringify({ r, confirms, before: b.snap, after: a.snap })];
    });

    // Statements 18, 18a, 18b with deleteWithCascade: a delete waiting in its confirmation holds the lock.
    await step('S18 while deleteWithCascade waits for its confirmation, executeAddLevel, createTopClabject and a second deleteWithCascade return exactly the BUSY refusal (the second confirm is never called)', async () => {
        const r = await page.evaluate(async (a: any) => {
            const w = window as any;
            try {
                const ed = await import(a.ed);
                const ex = await import(a.ex);
                let release!: (v: boolean) => void;
                const gate = new Promise<boolean>((res) => { release = res; });
                w.__s5second = 0;
                w.__s5held = { release, p: ed.deleteWithCascade(a.deep, [a.rf], () => gate) };
                await new Promise((res) => setTimeout(res, 300));
                const during = ex.isExecuting();
                const r2 = await Promise.all([
                    ex.executeAddLevel(a.deep, { typeModelId: a.o0, name: 'Busy_L19' }),
                    ed.createTopClabject(a.deep, { levelId: a.o0, name: 'BusyTop19' }),
                    ed.deleteWithCascade(a.deep, [a.lonely], async () => { w.__s5second++; return true; }),
                ]);
                return { during, r2, second: w.__s5second };
            } catch (e) { return { threw: String((e as Error)?.message ?? e).split('\n')[0] }; }
        }, { ed: ED, ex: EX, deep: need('deep'), rf: need('RacingFrame'), o0: need('O0'), lonely: need('Lonely') });
        const x = r as any;
        return [!x.threw && x.during === true && x.r2.length === 3 && x.r2.every((y: unknown) => eq(y, BUSY)) && x.second === 0, JSON.stringify(r)];
    });
    await step('S18a while that delete waits, setValue(RocketA1XL.weight, "busy") changes nothing and shows U.alert(\'w\', BUSY)', async () => {
        const w = need('RocketA1XL.weight');
        const nB = warned(await alerts(page), BUSY.message);
        const r = await call(page, ED, 'setValue', [w, 'busy']);
        await page.waitForTimeout(800);
        const v = (await read(page))[w]?.value;
        const nA = warned(await alerts(page), BUSY.message);
        return [!r.threw && v === '920.0' && nA - nB === 1, JSON.stringify({ r, v, alerts: `${nB} -> ${nA}` })];
    });
    await step('S18b while that delete waits, Delete on the Lonely node in the MLM tab deletes nothing and shows U.alert(\'w\', BUSY); releasing the first with Cancel leaves the model unchanged', async () => {
        const watch = [need('Lonely'), need('Lonely.note'), need('RacingFrame')];
        const b = await stateOf(page, watch);
        const nB = warned(await alerts(page), BUSY.message);
        await page.keyboard.press('Escape');
        await pickNode(page, need('Lonely'));
        await page.keyboard.press('Delete');
        await page.waitForTimeout(1500);
        const nA = warned(await alerts(page), BUSY.message);
        const dialog = await page.locator('.confirm-dialog').count();
        const first = await page.evaluate(async () => { const h = (window as any).__s5held; h.release(false); return await h.p; });
        const a = await stateOf(page, watch);
        return [nA - nB === 1 && dialog === 0 && eq(first, { ok: false, stage: 'plan', message: 'Delete cancelled.' }) && sameCounts(a.snap, b.snap) && a.sig === b.sig,
            JSON.stringify({ alerts: `${nB} -> ${nA}`, dialog, first })];
    });

    // Statement 49 (FR-5.2), with 63.
    await step('S49+S63 FR-5.2 "Delete (with instances)…" on Frame134123: no dialog; it and its serialNumber slot are gone; no vertex or edge of theirs remains; one Undo restores both with the value s134123', async () => {
        const fr = need('Frame134123');
        const before = await read(page);
        const ids = closure(before, [fr]);
        await click(page);
        const b = await stateOf(page, ids);
        await nodeMenu(page, fr);
        await menuChoose(page, DELETE_ITEM);
        const dialog = await dialogUp(page, 1500);
        const g = await gone(page, ids);
        const a = await stateOf(page, ids);
        const left = await leftovers(page, ids);
        await undo(page);
        const back = await waitUntil(page, (xs: string[]) => xs.every((x) => !!(window as any).store.getState().idlookup[x]), ids, 20000);
        const u = await stateOf(page, ids);
        const sn = fieldsOf(await read(page), (await read(page))[fr]).find((f) => f.name === 'serialNumber');
        return [!dialog && ids.length === 2 && g && left.vertices === 0 && left.edges === 0 && back && eq(u.els, b.els) && sn?.value === 's134123',
            JSON.stringify({ dialog, ids, g, left, counts: { before: b.snap, after: a.snap }, back })];
    });

    // Statement 50 (FR-5.2).
    await step('S50 FR-5.2 Delete key on the node of a clabject without instances (Lonely): it goes with its field, no dialog; Ctrl+Z restores it', async () => {
        const ids = [need('Lonely'), need('Lonely.note')];
        await click(page);
        const b = await stateOf(page, ids);
        await page.keyboard.press('Escape');
        await pickNode(page, need('Lonely'));
        await page.keyboard.press('Delete');
        const dialog = await dialogUp(page, 1500);
        const g = await gone(page, ids);
        const left = await leftovers(page, ids);
        await undo(page);
        const back = await waitUntil(page, (xs: string[]) => xs.every((x) => !!(window as any).store.getState().idlookup[x]), ids, 20000);
        const u = await stateOf(page, ids);
        return [!dialog && g && left.vertices === 0 && back && eq(u.els, b.els), JSON.stringify({ dialog, g, left, back })];
    });

    // Statements 51, 54, 52, 53, 63, 63a: RacingFrame through the node menu.
    let rfIds: string[] = [];
    let rfBefore: { snap: Snap; sig: string; els: Record<string, unknown> } | null = null;
    let edgesBefore = -1;
    /** Set by S52 only when the delete happened; S53 checks the Undo of that delete and nothing else. */
    let rfDeleted = false;
    // Combined branch: the dialog text is S5-M0's (Elias, 2026-12-07): it names the clabject asked for and the instances.
    await step('S51 FR-5.3 "Delete (with instances)…" on RacingFrame shows the ConfirmDialog with "Confirm" and "Cancel", naming RacingFrame, RocketA1XL and Frame134123 and stating 2 instances', async () => {
        await relayout(page);
        rfIds = closure(await read(page), [need('RacingFrame'), need('RocketA1XL'), need('Frame134123')]);
        await click(page);
        rfBefore = await stateOf(page, rfIds);
        edgesBefore = await page.locator(`${TAB} .react-flow__edge`).count();
        await nodeMenu(page, need('RacingFrame'));
        await menuChoose(page, DELETE_ITEM);
        const up = await dialogUp(page);
        const d = await dialogText(page);
        const fr53 = (x: { message: string; buttons: string[] } | null) => !!x && x.buttons.includes('Confirm') && x.buttons.includes('Cancel')
            && x.message.includes("'RacingFrame'") && x.message.includes('RocketA1XL') && x.message.includes('Frame134123') && /\b2 instances\b/.test(x.message);
        // Negative control (P12): the predicate must reject a dialog that names only RocketA1XL.
        control('negative control (P12): the statement-51 predicate accepts a dialog naming only RocketA1XL (1 instance)',
            fr53({ message: "Deleting 'RacingFrame' also deletes 1 instance: RocketA1XL.", buttons: ['Cancel', 'Confirm'] }));
        return [up && fr53(d), JSON.stringify(d)];
    });
    await step('S54 FR-5.3 "Cancel": the model is unchanged and no undo entry is added', async () => {
        if (!rfBefore) throw new Error('setup missing: S51 state');
        if (!(await page.locator('.confirm-dialog').count())) throw new Error('setup missing: the dialog of S51');
        await dialogPress(page, 'Cancel');
        const a = await stateOf(page, rfIds);
        return [sameCounts(a.snap, rfBefore.snap) && a.snap.hist === rfBefore.snap.hist && a.sig === rfBefore.sig, JSON.stringify({ before: rfBefore.snap, after: a.snap })];
    });
    await step('S52+S63 FR-5.3 again, "Confirm": RacingFrame, RocketA1XL, Frame134123 and all their fields are gone, with every vertex and edge touching them; one undo entry', async () => {
        if (!rfBefore) throw new Error('setup missing: S51 state');
        await click(page);
        const b = await stateOf(page, rfIds);
        await nodeMenu(page, need('RacingFrame'));
        await menuChoose(page, DELETE_ITEM);
        if (!(await dialogUp(page))) return [false, 'no dialog'];
        await dialogPress(page, 'Confirm');
        const g = await gone(page, rfIds);
        const a = await stateOf(page, rfIds);
        const left = await leftovers(page, rfIds);
        const edgesA = await page.locator(`${TAB} .react-flow__edge`).count();
        rfDeleted = g;
        // RacingFrame + weight, serialNumber, material; RocketA1XL + the same three; Frame134123 + serialNumber.
        return [rfIds.length === 4 + 4 + 2 && g && left.vertices === 0 && left.edges === 0 && edgesA < edgesBefore && a.snap.hist === b.snap.hist + 1,
            JSON.stringify({ deleted: rfIds.length, g, left, edges: `${edgesBefore} -> ${edgesA}`, counts: { before: b.snap, after: a.snap } })];
    });
    await step('S53+S63a FR-5.3 one Undo: RacingFrame, RocketA1XL, Frame134123 and all their fields are back with their types and values; the canvas shows as many edges as before', async () => {
        if (!rfBefore) throw new Error('setup missing: S51 state');
        if (!rfDeleted) throw new Error('setup missing: the delete of S52 did not happen, so there is nothing to undo');
        await undo(page);
        const back = await waitUntil(page, (xs: string[]) => xs.every((x) => !!(window as any).store.getState().idlookup[x]), rfIds, 20000);
        const u = await stateOf(page, rfIds);
        const edges = await waitUntil(page, (a: any) => document.querySelectorAll(`${a.tab} .react-flow__edge`).length === a.n, { tab: TAB, n: edgesBefore }, 20000);
        // Objects and slots are compared; vertices are not a criterion of statement 53 (positions are not either, G-Q10).
        return [back && eq(u.els, rfBefore.els) && u.snap.objs === rfBefore.snap.objs && u.snap.vals === rfBefore.snap.vals && edges,
            JSON.stringify({ back, edges, before: rfBefore.snap, after: u.snap })];
    });

    // Statements 55 and 56: RacingFrame plus the edge between RacingBike and Bicycle (both stay).
    let keepEdge: string | null = null;
    const mixedSelect = async () => {
        await relayout(page);
        keepEdge = await edgeBetween(page, need('RacingBike'), need('Bicycle'));
        if (!keepEdge) throw new Error('setup missing: no stored edge between RacingBike and Bicycle');
        await page.keyboard.press('Escape');
        const pt = await edgePointOf(page, keepEdge);
        if (!pt) throw new Error(`setup missing: edge ${keepEdge} not on the canvas`);
        await page.mouse.click(pt.x, pt.y);
        await page.waitForTimeout(400);
        await pickNode(page, need('RacingFrame'), true);
        return page.evaluate((a: string[]) => ({
            nodes: [...document.querySelectorAll(`${a[0]} .react-flow__node.selected`)].map((e) => e.getAttribute('data-id')),
            edges: [...document.querySelectorAll(`${a[0]} .react-flow__edge.selected`)].map((e) => e.getAttribute('data-id')),
        }), [TAB]);
    };
    {
        let note = { before: -1, after: -1 };
        await step('S55 FR-5.3 mixed selection RacingFrame + the RacingBike-Bicycle edge, Delete, Confirm: one dialog; the cascade goes with its edges; the selected edge between survivors stays; one undo entry; one Undo restores', async () => {
            // The undo flags are already up (raised by the clicks of the setup); the selection clicks are real gestures too.
            const used = await mixedSelect();
            const b = await stateOf(page, rfIds);
            note.before = noted(await alerts(page));
            await page.keyboard.press('Delete');
            if (!(await dialogUp(page))) return [false, JSON.stringify({ used, why: 'no dialog' })];
            await dialogPress(page, 'Confirm');
            const g = await gone(page, rfIds);
            const a = await stateOf(page, rfIds);
            const edgeStays = await page.evaluate((x: string) => !!(window as any).store.getState().idlookup[x], keepEdge!);
            const left = await leftovers(page, rfIds);
            await page.waitForTimeout(800);
            note.after = noted(await alerts(page));
            const dialogs = await page.locator('.confirm-dialog').count();
            await undo(page);
            const back = await waitUntil(page, (xs: string[]) => xs.every((x) => !!(window as any).store.getState().idlookup[x]), rfIds, 20000);
            return [used.nodes.length === 1 && used.edges.length === 1 && used.edges[0] === keepEdge && g && edgeStays && left.vertices === 0 && left.edges === 0
                && a.snap.hist === b.snap.hist + 1 && dialogs === 0 && back, JSON.stringify({ used, g, edgeStays, left, hist: `${b.snap.hist} -> ${a.snap.hist}`, back })];
        });
        await step('S56 FR-5.3 after that delete ran with a selected edge staying, the note was shown once with U.alert(\'i\', EDGE_NOTE)', async () =>
            [note.before >= 0 && note.after - note.before === 1, JSON.stringify(note)]);
    }
    await step('S56 FR-5.3 the same mixed selection, Delete, Cancel: nothing changes and the note is not shown', async () => {
        const used = await mixedSelect();
        const b = await stateOf(page, rfIds);
        const n0 = noted(await alerts(page));
        await page.keyboard.press('Delete');
        if (!(await dialogUp(page))) return [false, JSON.stringify({ used, why: 'no dialog' })];
        await dialogPress(page, 'Cancel');
        await page.waitForTimeout(1200);
        const a = await stateOf(page, rfIds);
        const n1 = noted(await alerts(page));
        return [used.nodes.length === 1 && used.edges.length === 1 && n1 === n0 && sameCounts(a.snap, b.snap) && a.sig === b.sig, JSON.stringify({ used, note: `${n0} -> ${n1}` })];
    });

    // Statement 57: edges only, Delete key and the edge menu.
    // The edge point is one that hits the edge (edgePointOf samples the path and pans; the midpoint can lie under the
    // minimap), and a dialog left open by an earlier failed check is cancelled first, so the two checks stand alone.
    await step('S57 FR-5.3 the RacingBike-Bicycle edge alone, Delete key: nothing is deleted and U.alert(\'i\', EDGE_NOTE) is shown with that exact text', async () => {
        await clearDialog(page);
        await relayout(page);
        const e = await edgeBetween(page, need('RacingBike'), need('Bicycle'));
        if (!e) throw new Error('setup missing: no stored edge between RacingBike and Bicycle');
        await page.keyboard.press('Escape');
        const pt = await edgePointOf(page, e);
        if (!pt) throw new Error(`setup missing: edge ${e} not on the canvas`);
        await page.mouse.click(pt.x, pt.y);
        await page.waitForTimeout(400);
        const sel = await page.evaluate((t: string) => ({ n: document.querySelectorAll(`${t} .react-flow__node.selected`).length, e: document.querySelectorAll(`${t} .react-flow__edge.selected`).length }), TAB);
        const b = await stateOf(page, [need('RacingBike')]);
        const n0 = noted(await alerts(page));
        await page.keyboard.press('Delete');
        await page.waitForTimeout(1500);
        const a = await stateOf(page, [need('RacingBike')]);
        const n1 = noted(await alerts(page));
        const stays = await page.evaluate((x: string) => !!(window as any).store.getState().idlookup[x], e);
        return [sel.n === 0 && sel.e === 1 && stays && n1 - n0 === 1 && sameCounts(a.snap, b.snap) && a.sig === b.sig, JSON.stringify({ sel, stays, note: `${n0} -> ${n1}` })];
    });
    await step('S57 FR-5.3 the edge\'s own menu, its delete item: nothing is deleted and U.alert(\'i\', EDGE_NOTE) is shown', async () => {
        const e = await edgeBetween(page, need('RacingBike'), need('Bicycle'));
        if (!e) throw new Error('setup missing: no stored edge between RacingBike and Bicycle');
        await clearDialog(page);
        await closeMenus(page);
        const pt = await edgePointOf(page, e);
        if (!pt) throw new Error(`setup missing: edge ${e} not on the canvas`);
        await page.mouse.click(pt.x, pt.y, { button: 'right' });
        await waitUntil(page, () => document.querySelectorAll('.context-menu .context-menu__item').length > 0, undefined, 5000);
        const menu = await page.evaluate(() => [...document.querySelectorAll('.context-menu .context-menu__item')].map((x) => (x.textContent || '').trim()).filter(Boolean));
        // The node menu's item is excluded: a right-click that hit a node instead of the edge must not count.
        const del = menu.find((l) => /^Delete\b/.test(l) && l !== DELETE_ITEM);
        if (!del) return [false, JSON.stringify({ menu, why: 'no delete item in the edge menu' })];
        const b = await stateOf(page, [need('RacingBike')]);
        const n0 = noted(await alerts(page));
        await menuChoose(page, del);
        await page.waitForTimeout(1500);
        const a = await stateOf(page, [need('RacingBike')]);
        const n1 = noted(await alerts(page));
        const stays = await page.evaluate((x: string) => !!(window as any).store.getState().idlookup[x], e);
        return [stays && n1 - n0 === 1 && sameCounts(a.snap, b.snap) && a.sig === b.sig, JSON.stringify({ menu, chose: del, stays, note: `${n0} -> ${n1}` })];
    });

    // Statements 58 and 59.
    await step('S58+S59 FR-5.3 "Delete (with instances)…" on O0 (O1 is typed by it): refused; a warning U.alert with the planner\'s message; no dialog; nothing changes', async () => {
        const all = Object.keys(await read(page));
        await click(page);
        const b = await stateOf(page, all);
        const w0 = (await alerts(page)).filter((x) => x.priority === 'warning').length;
        await nodeMenu(page, need('O0'));
        await menuChoose(page, DELETE_ITEM);
        const dialog = await dialogUp(page, 1500);
        await page.waitForTimeout(800);
        const ws = (await alerts(page)).filter((x) => x.priority === 'warning');
        const a = await stateOf(page, all);
        const msg = ws.at(-1)?.message ?? '';
        return [!dialog && ws.length - w0 === 1 && msg.length > 0 && msg !== BUSY.message && sameCounts(a.snap, b.snap) && a.snap.hist === b.snap.hist && a.sig === b.sig,
            JSON.stringify({ dialog, warning: msg, before: b.snap, after: a.snap })];
    });

    // Combined branch: an enumeration node has no menu (menu policy, Elias 2026-12-07), and deleting it on its own is
    // refused with S5-M0's note (C2: an enumeration goes with its level).
    await step('ENUM an enumeration node (FrameMaterial) shows no menu items; Delete on it deletes nothing (enumerator and literals stay) and shows U.alert(\'i\', "An enumeration is deleted with its level.")', async () => {
        await clearDialog(page);
        await relayout(page);
        const fm = need('FrameMaterial');
        const vid = await page.evaluate((a: string[]) => {
            const idl = (window as any).store.getState().idlookup as Record<string, any>;
            const ids = [...document.querySelectorAll(`${a[0]} .react-flow__node`)].map((e) => e.getAttribute('data-id') ?? '');
            return ids.find((x) => /Vertex$/.test(String(idl[x]?.className)) && idl[x].model === a[1]) ?? null;
        }, [TAB, fm]);
        if (!vid) throw new Error('setup missing: no canvas node for FrameMaterial');
        const sel = `${TAB} .react-flow__node[data-id="${vid}"]`;
        await closeMenus(page);
        const box = await page.locator(sel).first().boundingBox();
        if (!box) throw new Error('setup missing: no box for the FrameMaterial node');
        let p = { x: box.x + 12, y: box.y + 8 };
        if (!(await hits(page, sel, p.x, p.y))) {
            await panTo(page, p.x, p.y);
            const b2 = await page.locator(sel).first().boundingBox();
            if (!b2) throw new Error('setup missing: no box for the FrameMaterial node after panning');
            p = { x: b2.x + 12, y: b2.y + 8 };
        }
        await page.mouse.click(p.x, p.y, { button: 'right' });
        await page.waitForTimeout(800);
        const menu = await page.evaluate(() => [...document.querySelectorAll('.context-menu .context-menu__item')].map((x) => (x.textContent || '').trim()).filter(Boolean));
        await closeMenus(page);
        const before = await enumInfo(page, fm);
        const b = await stateOf(page, []);
        const n0 = (await alerts(page)).filter((x) => x.priority === 'info' && x.message === 'An enumeration is deleted with its level.').length;
        await page.mouse.click(p.x, p.y);
        await page.waitForTimeout(400);
        await page.keyboard.press('Delete');
        await page.waitForTimeout(1500);
        const after = await enumInfo(page, fm);
        const a = await stateOf(page, []);
        const n1 = (await alerts(page)).filter((x) => x.priority === 'info' && x.message === 'An enumeration is deleted with its level.').length;
        return [menu.length === 0 && n1 - n0 === 1 && after.exists && eq(after, before) && sameCounts(a.snap, b.snap) && a.sig === b.sig,
            JSON.stringify({ menu, note: `${n0} -> ${n1}`, before: before.literals, after: after.literals })];
    });

    // Statement 60 and E1: a bottom level owning an enumerator; 60a's second half (no clabjects, no dialog).
    // O4 is placed above the pane by Auto layout in some runs (no placement until S7): pickNode pans until its point
    // hits the node, and fails as "setup missing" if it cannot.
    await step('S60+S60a E1 FR-4.5 a bottom level O4 with no clabjects that owns an enumerator (Size): its node\'s Delete key deletes it without a dialog and the enumerator goes with it; one Undo restores both, Size again in O4\'s ownedEnumerations', async () => {
        await clearDialog(page);
        await click(page);
        const r1 = await exec(page, 'executeAddLevel', [need('deep'), { typeModelId: need('O3') }]);
        await settled(page);
        if (!r1.ok || !r1.created?.length) return [false, JSON.stringify(r1)];
        const o4 = r1.created[0];
        I.O4 = o4;
        await click(page);
        const r2 = await call(page, ED, 'addEnumeration', [need('deep'), { levelId: o4, name: 'Size', literals: ['s', 'm'] }]);
        await settled(page);
        const en = r2.ret?.created?.[0];
        if (!r2.ret?.ok || !en) return [false, JSON.stringify(r2)];
        await relayout(page);
        await click(page);
        await page.keyboard.press('Escape');
        await pickNode(page, o4);
        // Taken after the selection click: a click that selects a node adds an undo entry of its own (measured
        // 2026-12-02: history 21 -> 22 on a click on RacingBike's node), so "one undo entry" is counted from here.
        const b = await stateOf(page, [o4]);
        await page.keyboard.press('Delete');
        const dialog = await dialogUp(page, 1500);
        const g = await gone(page, [o4, en, ...(r2.ret.created as string[]).slice(1)]);
        // Diagnostic only: which of O4, Size and Size's literals are still in idlookup, with their class.
        const remaining = await page.evaluate((xs: string[]) => xs.filter((x) => !!(window as any).store.getState().idlookup[x])
            .map((x) => `${x}:${(window as any).store.getState().idlookup[x].className}`), [o4, en, ...(r2.ret.created as string[]).slice(1)]);
        const left = await leftovers(page, [o4]);
        const a = await settled(page);
        await undo(page);
        const back = await waitUntil(page, (xs: string[]) => xs.every((x) => !!(window as any).store.getState().idlookup[x]), [o4, en], 20000);
        await settled(page);
        const owned = (await read(page))[o4]?.ownedEnumerations ?? [];
        const lits = (await enumInfo(page, en)).literals;
        return [!dialog && g && left.vertices === 0 && a.hist === b.snap.hist + 1 && back && owned.includes(en) && eq(lits, ['s', 'm']),
            JSON.stringify({ dialog, g, remaining, left, hist: `${b.snap.hist} -> ${a.hist}`, back, owned, lits })];
    });

    // Statement 60a: a level with clabjects asks first. O3 is deletable only while no level is typed by it (statement
    // 58), and S60's Undo brings O4 back, so O4 (or any other level typed by O3) is removed at the shell first: setup,
    // so that this check does not depend on S60's outcome (coordinator answer 11).
    await step('S60a FR-5.3 "Delete (with instances)…" on O3 (Frame134123, Bike134123) shows the ConfirmDialog naming O3 and both and stating 2 clabjects (a level is part of the delete); Cancel changes nothing', async () => {
        await clearDialog(page);
        const below = Object.values(await read(page)).filter((x) => x.cls === 'Model' && x.types.includes(need('O3'))).map((x) => x.id);
        for (const id of below) {
            await click(page);
            const r = await page.evaluate(async (a: any) => {
                try { return await (await import(a.ed)).deleteWithCascade(a.deep, [a.id], async () => true); } catch (e) { return { threw: String((e as Error)?.message ?? e).split('\n')[0] }; }
            }, { ed: ED, deep: need('deep'), id });
            await settled(page);
            if (r?.ok !== true || !(await gone(page, [id]))) throw new Error(`setup missing: the level ${id} typed by O3 could not be removed: ${JSON.stringify(r)}`);
        }
        await relayout(page);
        await click(page);
        const b = await stateOf(page, []);
        await nodeMenu(page, need('O3'));
        await menuChoose(page, DELETE_ITEM);
        const up = await dialogUp(page);
        const d = await dialogText(page);
        if (up) await dialogPress(page, 'Cancel');
        const a = await stateOf(page, []);
        return [up && !!d && d.message.includes("'O3'") && d.message.includes('Frame134123') && d.message.includes('Bike134123') && /\b2 clabjects\b/.test(d.message)
            && sameCounts(a.snap, b.snap) && a.sig === b.sig, JSON.stringify(d)];
    });
}

// ---------------------------------------------------------------- planning measurement #158: delete and one Ctrl+Z on the full BC1

/** The current user's undo history length (its change is what "quiet" waits on, as in the planning's procedure). */
async function historySig(page: Page): Promise<string> {
    return page.evaluate(async () => {
        const st: any = await import('/src/redux/store.tsx');
        const j: any = await import('/src/joiner/index.ts');
        return String(st.statehistory?.[j.DUser?.current]?.undoable?.length ?? -1);
    });
}

/** Waits until the undo history has not changed for quietMs (at most maxMs). */
async function historyQuiet(page: Page, quietMs = 450, maxMs = 30000): Promise<void> {
    // Polled in the page (every 20 ms, no round trip per poll), so the wait ends when the history has been quiet for
    // quietMs and not later (a slower poll let the operation finish first and hid #158 on c5bcee5ac).
    await page.evaluate(async (a: { quietMs: number; maxMs: number }) => {
        const st: any = await import('/src/redux/store.tsx');
        const j: any = await import('/src/joiner/index.ts');
        const len = () => st.statehistory?.[j.DUser?.current]?.undoable?.length ?? -1;
        const end = Date.now() + a.maxMs;
        let prev = len();
        let since = Date.now();
        while (Date.now() < end && Date.now() - since < a.quietMs) {
            await new Promise((r) => setTimeout(r, 20));
            const cur = len();
            if (cur !== prev) { prev = cur; since = Date.now(); }
        }
    }, { quietMs, maxMs });
}

/** A click on an empty spot of the MLM column (its bottom-left corner). */
async function clickColumnEmpty(page: Page): Promise<void> {
    const col = await page.locator('.dock-tabpane-active .mlm-column').first().boundingBox();
    if (!col) throw new Error('no MLM column in the active tab');
    await page.mouse.click(col.x + 8, col.y + col.height - 8);
}

/** A click on an empty spot of the canvas: a point whose topmost element is the React Flow pane itself. */
async function clickCanvasEmpty(page: Page): Promise<void> {
    const p = await page.evaluate((t: string) => {
        const pane = document.querySelector(`${t} .react-flow__pane`) as HTMLElement | null;
        if (!pane) return null;
        const r = pane.getBoundingClientRect();
        for (let v = r.top + 20; v < r.bottom - 20; v += 20) {
            for (let u = r.left + 20; u < r.right - 20; u += 20) if (document.elementFromPoint(u, v) === pane) return { x: u, y: v };
        }
        return null;
    }, TAB);
    if (!p) throw new Error('no empty spot on the canvas pane');
    await page.mouse.click(p.x, p.y);
}

/** Waits until no MLM operation runs (the delete's undo group is closed). */
async function mlmIdle(page: Page, timeout = 60000): Promise<boolean> {
    return page.evaluate(async (a: { ex: string; ms: number }) => {
        const ex = await import(a.ex);
        const end = Date.now() + a.ms;
        while (ex.isExecuting() && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
        return !ex.isExecuting();
    }, { ex: EX, ms: timeout });
}

/** The procedure of planning measurement #158: a click on an empty spot of the MLM column, the history quiet for
 *  450 ms, a click on an empty spot of the canvas, quiet again, then Ctrl/Cmd+Z. */
async function undo158(page: Page): Promise<boolean> {
    await clickColumnEmpty(page);
    await historyQuiet(page);
    await clickCanvasEmpty(page);
    await historyQuiet(page);
    // Diagnostic: whether an MLM operation (and so its undo group) was still running when Ctrl+Z was pressed.
    const busy = await page.evaluate(async (ex: string) => (await import(ex)).isExecuting() === true, EX);
    await page.keyboard.press(`${MOD}+z`);
    return busy;
}

/** The reader's view of some elements: name, types, potency, value (what "restored with types and values" compares). */
async function shapes(page: Page, ids: string[]): Promise<Record<string, unknown>> {
    const all = await read(page);
    return Object.fromEntries(ids.map((x) => [x, all[x] ? { name: all[x].name, types: all[x].types, pot: all[x].pot, value: all[x].value ?? null, features: all[x].features ?? null } : null]));
}

async function task158(page: Page): Promise<void> {
    for (const k of Object.keys(I)) delete I[k];

    await step('#158 setup: the full BC1 (4 levels, 10 clabjects, 25 attributes, FrameMaterial) built through the shell in a fourth MLM project', async () => {
        const pid = await newMlmProject(page, `S5_158_${Date.now()}`);
        if (!pid) return [false, 'project not created or not opened'];
        const deep = await page.evaluate(() => {
            const w = window as any;
            const idl = w.store.getState().idlookup;
            const p = idl[w.LProject.getProject().id];
            return (p?.models ?? []).find((m: string) => idl[m]?._state?.mlm?.role === 'deepModel') ?? null;
        });
        if (!deep) return [false, 'no deep model'];
        I.deep = deep;
        await click(page);
        // As S5-M0's buildBc1 (requirements §1.1), through the shell only.
        const built = await page.evaluate(async (a: { ex: string; ed: string; rd: string; deep: string }) => {
            const w = window as any;
            const ex = await import(a.ex);
            const ed = await import(a.ed);
            const rd = await import(a.rd);
            const sel: any = await import('/src/redux/selectors/selectors.ts');
            const S = sel.default ?? sel.Selectors;
            const prim = (n: string) => w.LPointerTargetable.from(S.getPrimitiveType(n)).id as string;
            const dm = () => rd.readDeepModel(w.store.getState(), a.deep);
            const find = (path: string): string | null => {
                const [x, y] = path.split('.');
                const top = [...dm().elements.values()].find((e: any) => (e.cls === 'Clabject' || e.cls === 'Model') && e.name === x) as any;
                if (!top) return null;
                if (!y) return top.id;
                const f = (top.features ?? []).map((id: string) => dm().elements.get(id)).find((e: any) => e && e.name === y);
                return f ? f.id : null;
            };
            const until = async (f: () => any, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = f(); if (v) return v; if (Date.now() > end) return null; await new Promise((r) => setTimeout(r, 50)); } };
            const failed: string[] = [];
            const ok = (label: string, r: any) => { if (!r || r.ok !== true) failed.push(`${label}: ${JSON.stringify(r)}`); };
            const O0 = find('O0') as string;
            ed.setPotency(O0, { start: 1, end: 1, depth: 3 });
            await until(() => dm().elements.get(O0)?.pot?.depth === 3);
            let typeLevel = O0;
            for (const n of ['O1', 'O2', 'O3']) {
                ok(`addLevel ${n}`, await ex.executeAddLevel(a.deep, { typeModelId: typeLevel }));
                typeLevel = await until(() => find(n));
            }
            const top = async (name: string, p: number[]) => ok(`top ${name}`, await ed.createTopClabject(a.deep, { levelId: O0, name, pot: { start: p[0], end: p[1], depth: p[2] } }));
            await top('Bicycle', [1, 1, 3]);
            await top('Component', [1, 1, 3]);
            await top('Customer', [3, 3, 1]);
            const EB = prim('EBoolean'), EDb = prim('EDouble'), ES = prim('EString');
            const attr = async (owner: string, name: string, dataType: string, p?: number[]) => {
                const req: any = { ownerId: find(owner), name, dataType };
                if (p) req.pot = { start: p[0], end: p[1], depth: p[2] };
                ok(`attr ${owner}.${name}`, await ex.executeAddAttribute(a.deep, req));
            };
            await attr('Bicycle', 'suitedForRace', EB, [1, 1, 1]);
            await attr('Bicycle', 'suitedForToughTerrain', EB, [1, 1, 1]);
            await attr('Bicycle', 'regularSalesPrice', EDb, [1, 1, 2]);
            await attr('Component', 'weight', EDb, [1, 1, 2]);
            await attr('Component', 'serialNumber', ES, [1, 1, 3]);
            await attr('Customer', 'fullName', ES);
            const enr = await ed.addEnumeration(a.deep, { levelId: O0, name: 'FrameMaterial', literals: ['steel', 'aluminum', 'carbon'] });
            ok('addEnumeration FrameMaterial', enr);
            const en = enr?.ok ? enr.created[0] : null;
            const inst = async (type: string, target: string, name: string, values?: Record<string, string>) =>
                ok(`instantiate ${type} -> ${target} ${name}`, await ex.executeInstantiate(a.deep, { typeId: find(type), targetModelId: find(target), name, values }));
            await inst('Bicycle', 'O1', 'RacingBike', { suitedForRace: 'true', suitedForToughTerrain: 'false' });
            await inst('Component', 'O1', 'RacingFrame');
            await attr('RacingBike', 'uciCertified', EB, [1, 1, 1]);
            for (const n of ['topTubeLength', 'downTubeLength', 'seatTubeLength']) await attr('RacingFrame', n, EDb, [1, 1, 1]);
            if (en) await attr('RacingFrame', 'material', en, [1, 1, 1]);
            await inst('RacingBike', 'O2', 'ChallengerA2XL', { regularSalesPrice: '4999.00', uciCertified: 'true' });
            await attr('ChallengerA2XL', 'forTallCyclists', EB, [1, 1, 0]);
            ed.setValue(find('ChallengerA2XL.forTallCyclists') as string, 'true');
            await inst('RacingFrame', 'O2', 'RocketA1XL');
            await inst('ChallengerA2XL', 'O3', 'Bike134123');
            await inst('RocketA1XL', 'O3', 'Frame134123', { serialNumber: 's134123' });
            await inst('Customer', 'O3', 'SusanStorm', { fullName: 'Susan Storm' });
            const m = dm();
            const els = [...m.elements.values()] as any[];
            return {
                failed,
                ids: { Frame134123: find('Frame134123'), 'Frame134123.serialNumber': find('Frame134123.serialNumber'), RacingFrame: find('RacingFrame'), RocketA1XL: find('RocketA1XL') },
                counts: { levels: els.filter((e) => e.cls === 'Model').length, clabjects: els.filter((e) => e.cls === 'Clabject').length, attributes: els.filter((e) => e.cls === 'Attribute').length },
            };
        }, { ex: EX, ed: ED, rd: RD, deep: need('deep') });
        Object.assign(I, Object.fromEntries(Object.entries(built.ids).filter(([, v]) => !!v)));
        await settled(page);
        await relayout(page);
        return [built.failed.length === 0 && built.counts.levels === 4 && !!I.Frame134123 && !!I['Frame134123.serialNumber'], JSON.stringify(built)];
    });

    // #158 (a): Frame134123 with the Delete key, three rounds (the measurement on S5-M0's flow failed in 2 of 3 runs).
    await step('#158 (a) full BC1, three rounds: Frame134123 deleted with the Delete key; once it is gone (not waiting for the operation): MLM column click, history quiet, canvas click, quiet, one Ctrl+Z: Frame134123 and its slot serialNumber come back with "s134123" within 60 s, and the undo history is back to its length before the delete; when the Ctrl+Z is pressed no MLM operation (undo group) is still open', async () => {
        const fr = need('Frame134123');
        const sn = need('Frame134123.serialNumber');
        const rounds: unknown[] = [];
        for (let i = 0; i < 3; i++) {
            await clearDialog(page);
            await click(page);
            await page.keyboard.press('Escape');
            await pickNode(page, fr);
            const b = await settled(page);
            await page.keyboard.press('Delete');
            // The user does not wait for the operation: once the node is gone, the procedure starts.
            const g = await gone(page, [fr, sn]);
            const busyAtUndo = await undo158(page);
            const back = await waitUntil(page, (xs: string[]) => xs.every((x) => !!(window as any).store.getState().idlookup[x]), [fr, sn], 60000);
            const value = await (async () => { const end = Date.now() + 60000; for (;;) { const v = (await read(page))[sn]?.value ?? null; if (v === 's134123' || Date.now() > end) return v; await page.waitForTimeout(250); } })();
            const idle = await mlmIdle(page);
            const u = await settled(page);
            rounds.push({ i, g, busyAtUndo, hist: `${b.hist} -> ${u.hist}`, back, value, slotBack: !!(await read(page))[sn] });
            if (!(g && !busyAtUndo && idle && back && value === 's134123' && (b.hist >= 99 || u.hist === b.hist))) return [false, JSON.stringify(rounds)];
            await relayout(page);
        }
        return [true, JSON.stringify(rounds)];
    });

    // #158 (b): the cascade from RacingFrame through its menu, with the planning's procedure (verification of
    // c5bcee5ac, 2026-12-07): the click/quiet procedure (quiet 600 ms) before the menu; after Confirm, wait only until
    // the three clabjects are gone from the deep model and their nodes from the canvas; the same procedure; Ctrl+Z.
    // A timeline (ms from the start; busy = isExecuting(); hist = undoable length) goes into the detail.
    await step('#158 (b) full BC1: click/quiet procedure, "Delete (with instances)…" on RacingFrame, Confirm; once RacingFrame, RocketA1XL and Frame134123 are gone from the deep model and the canvas: MLM column click, 600 ms, canvas click, 600 ms, one Ctrl+Z: the three clabjects and all their fields come back with their types and values within 60 s; no MLM operation (undo group) is still open at the Ctrl+Z', async () => {
        await clearDialog(page);
        await relayout(page);
        const three = [need('RacingFrame'), need('RocketA1XL'), need('Frame134123')];
        const ids = closure(await read(page), three);
        const before = await shapes(page, ids);
        const t0 = Date.now();
        const tl: unknown[] = [];
        const mark = async (what: string) => {
            const s = await page.evaluate(async (ex: string) => {
                const st: any = await import('/src/redux/store.tsx');
                const j: any = await import('/src/joiner/index.ts');
                return { busy: (await import(ex)).isExecuting() === true, hist: st.statehistory?.[j.DUser?.current]?.undoable?.length ?? -1 };
            }, EX);
            tl.push({ what, ms: Date.now() - t0, ...s });
            return s.busy;
        };
        await mark('start');
        await clickColumnEmpty(page);
        await historyQuiet(page, 600);
        await clickCanvasEmpty(page);
        await historyQuiet(page, 600);
        await nodeMenu(page, need('RacingFrame'));
        await menuChoose(page, DELETE_ITEM);
        if (!(await dialogUp(page))) return [false, 'no dialog'];
        await dialogPress(page, 'Confirm');
        await mark('confirm');
        // The user does not wait for the operation: once the three are gone from the deep model and the canvas.
        const g = await waitUntil(page, (a: { rd: string; deep: string; three: string[]; tab: string }) => {
            const w = window as any;
            const idl = w.store.getState().idlookup;
            const drawn = [...document.querySelectorAll(`${a.tab} .react-flow__node`)].map((e) => idl[e.getAttribute('data-id') ?? '']?.model);
            const m = w.__s5rd?.readDeepModel?.(w.store.getState(), a.deep);
            if (!m) { import(a.rd).then((x) => { w.__s5rd = x; }); return false; }
            return a.three.every((x) => !m.elements.has(x) && !drawn.includes(x));
        }, { rd: RD, deep: need('deep'), three, tab: TAB }, 60000);
        await mark('three gone');
        // A user who has seen the nodes go clicks and presses Ctrl+Z about 600 ms apart; they cannot see the history. A
        // history-quiet wait here let the delete's own entries (one per awaited step) push the Ctrl+Z past the end of the
        // group in this harness, while the planning's run of c5bcee5ac pressed it 1.3 s after the nodes went, inside the
        // group. So these two waits are fixed.
        await clickColumnEmpty(page);
        await page.waitForTimeout(600);
        await clickCanvasEmpty(page);
        await page.waitForTimeout(600);
        const busyAtUndo = await mark('just before Ctrl+Z');
        await page.keyboard.press(`${MOD}+z`);
        await page.waitForTimeout(250);
        await mark('just after Ctrl+Z');
        const back = await waitUntil(page, (xs: string[]) => xs.every((x) => !!(window as any).store.getState().idlookup[x]), ids, 60000);
        let after = await shapes(page, ids);
        const end = Date.now() + 60000;
        while (!eq(after, before) && Date.now() < end) { await page.waitForTimeout(500); after = await shapes(page, ids); }
        const idle = await mlmIdle(page);
        await mark('end');
        const missing = ids.filter((x) => !after[x]).map((x) => (before[x] as any)?.name ?? x);
        return [g && !busyAtUndo && idle && back && eq(after, before), JSON.stringify({ n: ids.length, g, busyAtUndo, idle, back, missing, same: eq(after, before), tl })];
    });
}

async function main(): Promise<number> {
    // S5_ONLY=158 (or 17,18,19,158) runs only those parts, for a quick red/green run; unset, everything runs.
    const only = process.env.S5_ONLY ? process.env.S5_ONLY.split(',').map((x) => x.trim()) : null;
    const parts: [string, (p: Page) => Promise<void>][] = [['17', task17], ['18', task18], ['19', task19], ['158', task158]];
    const { browser, page } = await launch();
    try {
        for (const [name, run] of parts) {
            if (only && !only.includes(name)) continue;
            try {
                await run(page);
            } catch (e) {
                check(`s5Instantiate ran to the end (${name} part)`, false, e instanceof Error ? e.stack ?? e.message : String(e));
            }
        }
    } finally {
        await browser.close();
    }
    return summary();
}

main().then((code) => { process.exitCode = code; }, (err: unknown) => {
    console.log(`ERROR ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
    summary();
    process.exitCode = 1;
});
