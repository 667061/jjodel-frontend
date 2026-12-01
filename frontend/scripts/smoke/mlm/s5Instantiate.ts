/**
 * s5Instantiate.ts -- slice S5 E2E (thesis plan Task 17): the MLM executor in the browser.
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
 * Expected on the branch head once Task 17 is in: only PASS lines, two `CONTROL ok ...` lines and
 * `SUMMARY pass=33 fail=0 controls_ok=2 controls_broken=0`, exit 0.
 * On the base (no executor.ts) every executor check fails: exit 1.
 *
 *   PROBE_URL=http://localhost:3075 MLM_BROWSER=msedge \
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

async function main(): Promise<number> {
    const { browser, page } = await launch();
    try {
        await task17(page);
    } catch (e) {
        check('s5Instantiate ran to the end', false, e instanceof Error ? e.stack ?? e.message : String(e));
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
