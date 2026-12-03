/**
 * s5Instantiate.ts -- slice S5 E2E (thesis plan Tasks 17, 18, 19): Instantiate, edits, delete, at the shell.
 *
 * One MLM project made through the New Project dialog ("multi-level (MLM)", the build on its first open, §3.2 as
 * amended); the MLM tab is open. BC1 (requirements §1.1) is then built through the shell, in the page, through the
 * Vite dev server's source URLs:
 *   - levels O1..O3 with executeAddLevel; O0's potency (1, 1, 3);
 *   - Bicycle, Component (1, 1, 3) and Customer (3, 3, 1) on O0; FrameMaterial (steel, aluminum, carbon) on O0;
 *   - their attributes and the extensions with executeAddAttribute;
 *   - RacingBike, RacingFrame, ChallengerA2XL, RocketA1XL, Bike134123, Frame134123 and SusanStorm with
 *     executeInstantiate (d = 0 values from the form's value map).
 *
 * Task 17 checks (executor): the shape of FR-2.4, FR-6.1, FR-6.2 (six fields), FR-6.6 and FR-6.8, read back through
 * the store and `dumpModel`; no `instances` or `owner` slot; FR-6.5 (one Ctrl+Z removes the new clabject and its slot,
 * one history entry, counts back); FR-6.4 (four refusals, stage 'plan', nothing created); pre-flight (a data type id
 * not in idlookup: stage 'preflight', nothing created); the flush before the group (an edit made just before an
 * Instantiate survives its Undo); Review Focus 3 (a second operation while one runs is refused, the first completes).
 * The time of one Instantiate on BC1 is printed as an INFO line [M].
 *
 * Task 18 checks (edits): FR-3.1 (createTopClabject), FR-3.3 (setFlag), FR-4.1, FR-4.2, FR-4.4 (a second `weight`,
 * WF-17 from the checker), FR-4.5 (addEnumeration, E1), FR-5.1 (setPotency stored, WF-9; one history entry, one
 * Ctrl+Z restores all three slots), FR-7.1 shell part (setValue "920.0", its WF-12 gone), setValue(null), rename and
 * setDataType, and E1 literal editing (setLiterals survives save and reload).
 * Task 19 checks (delete and hooks, in the MLM tab after the toolbar's Auto layout): the clabject node menu is
 * exactly "Instantiate…", "Add attribute…", "Delete (with instances)…"; a level's menu has no "Add …" and no
 * "Duplicate" (C1); "Instantiate…" selects the clabject (until S6); FR-11.1 with mlmHostHooks; FR-5.2 (Delete key,
 * no dialog, one Ctrl+Z); FR-5.3 (the dialog names the 2 instances; Cancel changes nothing; Confirm deletes the
 * branch and its nodes are no longer drawn; one Ctrl+Z restores it with types and values); edge deletes from the
 * edge menu and by Delete on edges only (nothing deleted, the note); a mixed selection (one dialog, the edge stays,
 * the note, one Ctrl+Z); an enumeration node (C2: info note) and a level typed by another (C3: warning); and E1
 * "delete O0 with its enumerator" (levels deleted bottom-up through deleteWithCascade).
 * A user's click outside the canvas comes first: Jjodel records undo entries outside an undo group only after its
 * document `mouseup` handler has run (reducer.ts:1349, :1506), which canvas clicks never reach.
 *
 * Expected on the branch head: only PASS lines, `CONTROL ok ...`, `SUMMARY pass=<n> fail=0 controls_ok=<n> controls_broken=0`.
 *
 *   PROBE_URL=http://localhost:3077 MLM_BROWSER=msedge \
 *     node --disable-warning=ExperimentalWarning --experimental-strip-types scripts/smoke/mlm/s5Instantiate.ts
 */
import type { Page } from '@playwright/test';
import { URL, WAIT_MS, check, clickPane, control, dumpModel, launch, summary } from './lib.ts';

const NAME = 'Bicycle';
const TAB = '.dock-tabpane-active .mlm-tab';
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
/** The refusal of a second operation while one runs (Review Focus 3; brief point 2). */
const BUSY = 'Another MLM operation is running.';

/** Waits for a page condition; false instead of a throw. */
async function waitUntil(page: Page, fn: (arg: any) => boolean, arg: unknown, timeout = WAIT_MS): Promise<boolean> {
    return page.waitForFunction(fn, arg, { timeout }).then(() => true, () => false);
}

/** Runs one check body; a throw is a FAIL with its message, so the red run goes on. */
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

/** Installs `window.__s5`, the page-side helpers of this script (module URLs, store reads, waits). */
async function installPageLib(page: Page, modelId: string): Promise<void> {
    await page.evaluate((mid: string) => {
        const w = window as any;
        const P: Record<string, string> = {
            EX: '/src/components/mlm/shell/executor.ts',
            ED: '/src/components/mlm/shell/edits.ts',
            HK: '/src/components/mlm/mlmHostHooks.ts',
            RD: '/src/components/mlm/shell/deepModelReader.ts',
            CA: '/src/components/editor-v2/hooks/createAdapter.ts',
            SEL: '/src/redux/selectors/selectors.ts',
        };
        const s: any = { mid, P };
        s.idl = () => w.store.getState().idlookup;
        s.imp = (k: string) => import(P[k]);
        s.dm = async () => (await s.imp('RD')).readDeepModel(w.store.getState(), mid);
        /** 'O1', 'RacingFrame' or 'RacingFrame.weight' -> id (first match), or null. */
        s.find = (dm: any, path: string) => {
            const [a, b] = path.split('.');
            const top = [...dm.elements.values()].find((e: any) => (e.cls === 'Clabject' || e.cls === 'Model') && e.name === a) as any;
            if (!top) return null;
            if (!b) return top.id;
            const f = (top.features ?? []).map((x: string) => dm.elements.get(x)).find((e: any) => e && e.name === b);
            return f ? f.id : null;
        };
        s.id = async (path: string) => s.find(await s.dm(), path);
        s.counts = () => {
            const c: Record<string, number> = { DObject: 0, DValue: 0, DVertex: 0 };
            for (const d of Object.values(s.idl()) as any[]) if (d && c[d.className] !== undefined) c[d.className]++;
            return c;
        };
        s.L = (id: string) => w.LPointerTargetable.fromPointer(id);
        s.prim = async (n: string) => { const m = await s.imp('SEL'); const S = m.default ?? m.Selectors; return S.getPrimitiveType(n).id as string; };
        s.sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
        s.until = async (f: () => any, ms = 60000) => {
            const end = Date.now() + ms;
            for (;;) {
                let v: any;
                try { v = await f(); } catch { v = undefined; }
                if (v) return v;
                if (Date.now() > end) return null;
                await s.sleep(50);
            }
        };
        /** The raw slots of an element: slot name -> raw values (first slot of a name wins). */
        s.raw = (id: string) => {
            const idl = s.idl();
            const out: Record<string, unknown[]> = {};
            for (const v of idl[id]?.features ?? []) {
                const r = idl[v];
                const n = idl[r?.instanceof]?.name;
                if (n && !(n in out)) out[n] = r.values ?? [];
            }
            return out;
        };
        s.undoLen = () => w.statehistory?.all?.undoable?.length ?? -1;
        w.__s5 = s;
    }, modelId);
}

/** One click outside the canvas, as a user makes: Jjodel's document `mouseup` handler sets
 *  `statehistory.globalcanundostate` (reducer.ts:1506), without which no write outside an undo group becomes an undo
 *  entry (reducer.ts:1349). Clicks on the React Flow pane alone never set it (measured in run S5-M0). */
async function userClickOutsideCanvas(page: Page): Promise<boolean> {
    await page.locator('.dock-tabpane-active .mlm-column').click({ position: { x: 20, y: 300 } }).catch(() => undefined);
    return waitUntil(page, () => (window as any).statehistory?.globalcanundostate === true, undefined, 5000);
}

/** New Project -> "multi-level (MLM)" -> the MLM tab is up. Returns the deep model id, or null. */
async function newMlmProject(page: Page): Promise<string | null> {
    await page.goto(`${URL}/#/allProjects`, { waitUntil: 'domcontentloaded', timeout: 300000 });
    await page.locator('button', { hasText: 'New Project' }).first().waitFor({ state: 'visible', timeout: 300000 });
    await page.waitForTimeout(1500);
    await page.locator('button', { hasText: 'New Project' }).first().click();
    const field = page.locator('#project-name');
    await field.waitFor({ state: 'visible', timeout: 10000 });
    await field.fill(NAME);
    await page.locator('.dialog-content label', { hasText: 'multi-level (MLM)' }).first().click({ timeout: 5000 });
    await page.locator('.dialog-content button', { hasText: /^\s*Create/ }).last().click();
    const entered = await waitUntil(page, () => /#\/project\?id=/.test(location.hash), undefined, 30000);
    if (!entered) return null;
    const tabUp = await waitUntil(page, (sel: string) => document.querySelectorAll(`${sel} .react-flow__node`).length >= 1, TAB, 120000);
    if (!tabUp) return null;
    await page.waitForTimeout(2000);
    await page.addStyleTag({ content: '.notification-widget, .notification-content, .donation-banner { pointer-events: none !important; display: none !important; }' }).catch(() => {});
    return page.evaluate(() => {
        const w = window as any;
        const idl = w.store.getState().idlookup;
        const p = idl[w.LProject.getProject().id];
        return ((p?.models ?? []) as string[]).find((m) => idl[m]?._state?.mlm?.role === 'deepModel') ?? null;
    });
}

/** BC1 through the shell: levels with executeAddLevel, O0's potency with setPotency, top clabjects with
 *  createTopClabject, FrameMaterial with addEnumeration (Task 18), attributes and extensions with
 *  executeAddAttribute, instances with executeInstantiate. Returns the failed steps and the time of one Instantiate. */
async function buildBc1(page: Page): Promise<{ failed: string[]; instantiateMs: number | null }> {
    return page.evaluate(async () => {
        const w = window as any;
        const s = w.__s5;
        const failed: string[] = [];
        let instantiateMs: number | null = null;
        let ex: any;
        let ed: any;
        try { ex = await s.imp('EX'); } catch (e) { return { failed: [`import executor: ${String(e).split('\n')[0]}`], instantiateMs }; }
        try { ed = await s.imp('ED'); } catch (e) { return { failed: [`import edits: ${String(e).split('\n')[0]}`], instantiateMs }; }
        const mid = s.mid;
        const ok = (label: string, r: any) => { if (!r || r.ok !== true) failed.push(`${label}: ${JSON.stringify(r)}`); return r?.ok === true; };
        const O0 = await s.id('O0');
        // O0 (1, 1, 3) (requirements §1.1, "M0 has potency (1, 1, 3)").
        ed.setPotency(O0, { start: 1, end: 1, depth: 3 });
        await s.until(() => String(s.raw(O0).depth?.[0]) === '3');
        let typeLevel = O0;
        for (const n of ['O1', 'O2', 'O3']) {
            ok(`addLevel ${n}`, await ex.executeAddLevel(mid, { typeModelId: typeLevel }));
            typeLevel = await s.until(() => s.id(n));
        }
        const top = async (name: string, pot: [number, number, number]) => {
            ok(`top ${name}`, await ed.createTopClabject(mid, { levelId: O0, name, pot: { start: pot[0], end: pot[1], depth: pot[2] } }));
        };
        await top('Bicycle', [1, 1, 3]);
        await top('Component', [1, 1, 3]);
        await top('Customer', [3, 3, 1]);
        const EB = await s.prim('EBoolean'); const ED = await s.prim('EDouble'); const ES = await s.prim('EString');
        const attr = async (owner: string, name: string, dataType: string, pot?: [number, number, number]) => {
            const req: any = { ownerId: await s.id(owner), name, dataType };
            if (pot) req.pot = { start: pot[0], end: pot[1], depth: pot[2] };
            ok(`attr ${owner}.${name}`, await ex.executeAddAttribute(mid, req));
        };
        await attr('Bicycle', 'suitedForRace', EB, [1, 1, 1]);
        await attr('Bicycle', 'suitedForToughTerrain', EB, [1, 1, 1]);
        await attr('Bicycle', 'regularSalesPrice', ED, [1, 1, 2]);
        await attr('Component', 'weight', ED, [1, 1, 2]);
        await attr('Component', 'serialNumber', ES, [1, 1, 3]);
        await attr('Customer', 'fullName', ES);
        // FrameMaterial (E1): a DEnumerator in mlmTypes, listed in O0.ownedEnumerations (FR-4.5).
        const enr = await ed.addEnumeration(mid, { levelId: O0, name: 'FrameMaterial', literals: ['steel', 'aluminum', 'carbon'] });
        ok('addEnumeration FrameMaterial', enr);
        const en = enr?.ok ? enr.created[0] : null;
        const inst = async (type: string, target: string, name: string, values?: Record<string, string>) => {
            const t0 = performance.now();
            const r = await ex.executeInstantiate(mid, { typeId: await s.id(type), targetModelId: await s.id(target), name, values });
            const ms = performance.now() - t0;
            ok(`instantiate ${type} -> ${target} ${name}`, r);
            return ms;
        };
        await inst('Bicycle', 'O1', 'RacingBike', { suitedForRace: 'true', suitedForToughTerrain: 'false' });
        await inst('Component', 'O1', 'RacingFrame');
        await attr('RacingBike', 'uciCertified', EB, [1, 1, 1]);
        for (const n of ['topTubeLength', 'downTubeLength', 'seatTubeLength']) await attr('RacingFrame', n, ED, [1, 1, 1]);
        if (en) await attr('RacingFrame', 'material', en, [1, 1, 1]);
        await inst('RacingBike', 'O2', 'ChallengerA2XL', { regularSalesPrice: '4999.00', uciCertified: 'true' });
        await attr('ChallengerA2XL', 'forTallCyclists', EB, [1, 1, 0]);
        ed.setValue(await s.id('ChallengerA2XL.forTallCyclists'), 'true');
        await inst('RacingFrame', 'O2', 'RocketA1XL');
        await inst('ChallengerA2XL', 'O3', 'Bike134123');
        instantiateMs = await inst('RocketA1XL', 'O3', 'Frame134123', { serialNumber: 's134123' });
        await inst('Customer', 'O3', 'SusanStorm', { fullName: 'Susan Storm' });
        return { failed, instantiateMs };
    });
}

/** What the shape checks read about one element and its fields. */
interface Shape { id: string | null; types: string[]; pot: unknown[]; isAbstract: unknown[]; isMultiType: unknown[]; supers: unknown[];
    fields: { name: string; typeOf: string | null; pot: unknown[]; dataType: unknown; value: unknown[] }[] }

async function shapeOf(page: Page, path: string): Promise<Shape> {
    return page.evaluate(async (p: string) => {
        const s = (window as any).__s5;
        const dm = await s.dm();
        const id = s.find(dm, p);
        const pathOf = (x: string | undefined) => {
            const e = x ? dm.elements.get(x) : undefined;
            if (!e) return x ?? null;
            const c = e.container ? dm.elements.get(e.container) : null;
            return c && c.cls === 'Clabject' ? `${c.name}.${e.name}` : e.name;
        };
        if (!id) return { id: null, types: [], pot: [], isAbstract: [], isMultiType: [], supers: [], fields: [] };
        const r = s.raw(id);
        const e = dm.elements.get(id);
        const fields = (e.features ?? []).map((f: string) => {
            const fr = s.raw(f);
            const dt = s.idl()[(fr.type ?? [])[0]];
            return { name: dm.elements.get(f)?.name, typeOf: pathOf((fr.types ?? [])[0]), pot: [fr.start, fr.end, fr.depth].map((v: any) => (v ?? []).map(String)),
                dataType: dt ? dt.name : null, value: fr.value ?? [] };
        });
        return { id, types: (r.types ?? []).map((t: string) => pathOf(t)), pot: [r.start, r.end, r.depth].map((v: any) => (v ?? []).map(String)),
            isAbstract: (r.isAbstract ?? []).map(String), isMultiType: (r.isMultiType ?? []).map(String), supers: r.supers ?? [], fields };
    }, path);
}

const potIs = (pot: unknown[], s: number, e: number, d: number) => JSON.stringify(pot) === JSON.stringify([[String(s)], [String(e)], [String(d)]]);

/** FR-6.1 on the shape of RacingFrame. Its typed fields are the two the Instantiate created; the extensions added
 *  after it (FR-4.2) are untyped. */
function fr61(x: Shape): boolean {
    const typed = x.fields.filter((y) => y.typeOf !== null);
    const f = Object.fromEntries(typed.map((y) => [y.name, y]));
    return !!x.id && JSON.stringify(x.types) === '["Component"]' && potIs(x.pot, 1, 1, 2)
        && JSON.stringify(x.isAbstract) === '["false"]' && JSON.stringify(x.isMultiType) === '["false"]' && x.supers.length === 0
        && typed.length === 2 && !!f.weight && !!f.serialNumber
        && f.weight.typeOf === 'Component.weight' && potIs(f.weight.pot, 1, 1, 1) && f.weight.dataType === 'EDouble' && f.weight.value.length === 0
        && f.serialNumber.typeOf === 'Component.serialNumber' && potIs(f.serialNumber.pot, 1, 1, 2) && f.serialNumber.dataType === 'EString' && f.serialNumber.value.length === 0;
}

async function task17(page: Page, modelId: string): Promise<void> {
    const t0 = Date.now();
    const built = await buildBc1(page);
    console.log(`INFO BC1 built through the shell in ${Date.now() - t0} ms; one Instantiate (RocketA1XL -> O3 Frame134123, in-page performance.now around executeInstantiate) took ${built.instantiateMs === null ? 'n/a' : Math.round(built.instantiateMs)} ms`);
    check('T17 BC1 built through the shell: every executeAddLevel, executeAddAttribute and executeInstantiate returned ok', built.failed.length === 0, JSON.stringify(built.failed).slice(0, 1500));

    await step('T17 FR-2.4 (shell) executeAddLevel: O1..O3 are root Models with level 1..3, typed by the level above, potency (1,1,2), (1,1,1), (1,1,0)', async () => {
        const r = await page.evaluate(async () => {
            const s = (window as any).__s5;
            const dm = await s.dm();
            return ['O1', 'O2', 'O3'].map((n) => {
                const e = dm.elements.get(s.find(dm, n));
                return e ? { n, level: e.level, types: e.types.map((t: string) => dm.elements.get(t)?.name), pot: e.pot, container: e.container, root: (s.idl()[s.mid].objects ?? []).includes(e.id) } : { n };
            });
        });
        const want = [['O0', 2], ['O1', 1], ['O2', 0]] as const;
        const ok = r.length === 3 && r.every((x: any, i: number) => x.level === i + 1 && JSON.stringify(x.types) === JSON.stringify([want[i][0]])
            && x.pot?.start === 1 && x.pot?.end === 1 && x.pot?.depth === want[i][1] && x.container === null && x.root === true);
        return [ok, JSON.stringify(r)];
    });

    const rf = await shapeOf(page, 'RacingFrame');
    check('T17 FR-6.1 (shell) RacingFrame: types {Component}, (1,1,2), both flags false, no supers; weight (1,1,1) and serialNumber (1,1,2) typed by Component\'s fields, with their data types, no values',
        fr61(rf), JSON.stringify(rf));
    control('negative control (P12): the FR-6.1 predicate accepts RacingFrame with potency (1,1,3)', fr61({ ...rf, pot: [['1'], ['1'], ['3']] }));

    await step('T17 FR-6.2 (shell) RocketA1XL: exactly six fields typed by RacingFrame\'s; weight and the four extensions (1,1,0), serialNumber (1,1,1); none typed by a field of Component; no values', async () => {
        const x = await shapeOf(page, 'RocketA1XL');
        const want = ['weight', 'serialNumber', 'topTubeLength', 'downTubeLength', 'seatTubeLength', 'material'];
        const names = x.fields.map((f) => f.name);
        const ok = x.fields.length === 6 && want.every((n) => names.includes(n))
            && x.fields.every((f) => f.typeOf === `RacingFrame.${f.name}` && f.value.length === 0
                && (f.name === 'serialNumber' ? potIs(f.pot, 1, 1, 1) : potIs(f.pot, 1, 1, 0)))
            && x.fields.find((f) => f.name === 'material')?.dataType === 'FrameMaterial'
            && JSON.stringify(x.types) === '["RacingFrame"]' && potIs(x.pot, 1, 1, 1);
        return [ok, JSON.stringify(x)];
    });
    await step('T17 FR-6.6 (shell) Frame134123: types {RocketA1XL}, (1,1,0), one slot serialNumber typed by RocketA1XL.serialNumber holding "s134123"', async () => {
        const x = await shapeOf(page, 'Frame134123');
        const f = x.fields[0];
        return [JSON.stringify(x.types) === '["RocketA1XL"]' && potIs(x.pot, 1, 1, 0) && x.fields.length === 1 && f.name === 'serialNumber'
            && f.typeOf === 'RocketA1XL.serialNumber' && potIs(f.pot, 1, 1, 0) && JSON.stringify(f.value) === '["s134123"]', JSON.stringify(x)];
    });
    await step('T17 FR-6.8 (shell) Customer -> O3 SusanStorm: types {Customer}, (1,1,0), fullName typed by Customer.fullName = "Susan Storm"', async () => {
        const x = await shapeOf(page, 'SusanStorm');
        const f = x.fields[0];
        const onO3 = await page.evaluate(async () => { const s = (window as any).__s5; const dm = await s.dm(); return dm.elements.get(s.find(dm, 'SusanStorm'))?.container === s.find(dm, 'O3'); });
        return [onO3 && JSON.stringify(x.types) === '["Customer"]' && potIs(x.pot, 1, 1, 0) && x.fields.length === 1 && f.name === 'fullName'
            && f.typeOf === 'Customer.fullName' && JSON.stringify(f.value) === '["Susan Storm"]', JSON.stringify({ onO3, ...x })];
    });
    await step('T17 dumpModel: RacingFrame is in O1.elements typed by Component with depth 2; no object of the deep model has an instances or owner slot', async () => {
        const dump = await dumpModel(page, modelId);
        const lines = dump.split('\n');
        const line = lines.find((l) => l.startsWith(`${NAME}/O1/elements/RacingFrame |`)) ?? '';
        const ok = /types=\[@Bicycle\/O0\/elements\/Component\]/.test(line) && /depth=\["?2"?\]/.test(line)
            && !lines.some((l) => / instances=| owner=/.test(l));
        return [ok, line.slice(0, 400)];
    });

    // FR-6.5 shape: RocketA1XL -> O3 Frame2 with no value; one Ctrl+Z removes Frame2 and its slot.
    await step('T17 FR-6.5 (shell) RocketA1XL -> O3 Frame2 without a value: one slot, no value, one history entry; one Ctrl+Z removes Frame2 and its slot, and the DObject/DValue/DVertex counts return', async () => {
        await clickPane(page);
        const before = await page.evaluate(() => { const s = (window as any).__s5; return { counts: s.counts(), undo: s.undoLen() }; });
        const res = await page.evaluate(async () => {
            const s = (window as any).__s5;
            const ex = await s.imp('EX');
            const r = await ex.executeInstantiate(s.mid, { typeId: await s.id('RocketA1XL'), targetModelId: await s.id('O3'), name: 'Frame2' });
            const id = await s.id('Frame2');
            const slots = id ? (await s.dm()).elements.get(id).features.map((f: string) => ({ name: s.raw(f).name, value: s.raw(f).value })) : [];
            return { r, id, slots, undo: s.undoLen() };
        });
        await page.waitForFunction(() => { const s = (window as any).__s5; return Object.keys(s.idl()).length > 0; });
        await page.waitForTimeout(800);
        const mid = await page.evaluate(() => { const s = (window as any).__s5; return { counts: s.counts() }; });
        await clickPane(page);
        await page.keyboard.press(`${MOD}+z`);
        const gone = await waitUntil(page, (id: string) => !(window as any).__s5.idl()[id], res.id ?? 'x', 30000);
        await page.waitForTimeout(1500);
        const after = await page.evaluate((ids: string[]) => { const s = (window as any).__s5; return { counts: s.counts(), alive: ids.filter((x) => !!s.idl()[x]) }; },
            [res.id ?? '', ...(res.r?.created ?? [])]);
        const ok = res.r?.ok === true && res.slots.length === 1 && JSON.stringify(res.slots[0].value) === '[]' && res.undo === before.undo + 1
            && gone && after.alive.length === 0 && JSON.stringify(after.counts) === JSON.stringify(before.counts);
        return [ok, JSON.stringify({ res, before, mid, after })];
    });

    await step('T17 FR-6.4 (shell) four refused requests (Bike134123 d = 0; abstract Component; Customer -> O1 outside its range; a taken name) return stage plan and change no count', async () => {
        const r = await page.evaluate(async () => {
            const s = (window as any).__s5;
            const ex = await s.imp('EX');
            const before = s.counts();
            const comp = await s.id('Component');
            const out: any[] = [];
            out.push(await ex.executeInstantiate(s.mid, { typeId: await s.id('Bike134123'), targetModelId: await s.id('O3'), name: 'X1' }));
            s.L(comp).$isAbstract.value = true;
            await s.until(() => String(s.raw(comp).isAbstract?.[0]) === 'true');
            out.push(await ex.executeInstantiate(s.mid, { typeId: comp, targetModelId: await s.id('O1'), name: 'X2' }));
            s.L(comp).$isAbstract.value = false;
            await s.until(() => String(s.raw(comp).isAbstract?.[0]) === 'false');
            out.push(await ex.executeInstantiate(s.mid, { typeId: await s.id('Customer'), targetModelId: await s.id('O1'), name: 'X3' }));
            out.push(await ex.executeInstantiate(s.mid, { typeId: comp, targetModelId: await s.id('O1'), name: 'RacingFrame' }));
            await s.sleep(800);
            return { out, before, after: s.counts() };
        });
        const ok = r.out.length === 4 && r.out.every((x: any) => x?.ok === false && x.stage === 'plan' && typeof x.message === 'string' && x.message.length > 0)
            && JSON.stringify(r.before) === JSON.stringify(r.after);
        return [ok, JSON.stringify(r)];
    });

    await step('T17 pre-flight: a data type id not in idlookup is refused with stage preflight (executeAddAttribute, and executeInstantiate of a type whose field has it) and nothing is created', async () => {
        const r = await page.evaluate(async () => {
            const s = (window as any).__s5;
            const w = window as any;
            const ex = await s.imp('EX');
            const ghostType = 'Pointer_MLM_S5_NO_SUCH_TYPE';
            const before = s.counts();
            const a = await ex.executeAddAttribute(s.mid, { ownerId: await s.id('RacingFrame'), name: 'ghostAttr', dataType: ghostType });
            // Component.serialNumber is an EString: EString is taken out of idlookup for the synchronous part of the call
            // (read, plan, pre-flight run before the first await) and put back at once. (A reference write of a pointer
            // that does not exist is not stored by Jjodel, so a dangling data type cannot be built through the L-API.)
            const req = { typeId: await s.id('Component'), targetModelId: await s.id('O1'), name: 'GhostInstance' };
            const es = await s.prim('EString');
            const lookup = w.store.getState().idlookup;
            const saved = lookup[es];
            delete lookup[es];
            const removed = !(es in lookup);
            const pending = ex.executeInstantiate(s.mid, req);
            lookup[es] = saved;
            const b = await pending;
            await s.sleep(800);
            return { removed, a, b, before, after: s.counts(), ghostAttr: await s.id('RacingFrame.ghostAttr'), ghostInstance: await s.id('GhostInstance') };
        });
        const ok = r.removed && r.a?.ok === false && r.a.stage === 'preflight' && r.b?.ok === false && r.b.stage === 'preflight'
            && JSON.stringify(r.before) === JSON.stringify(r.after) && r.ghostAttr === null && r.ghostInstance === null;
        return [ok, JSON.stringify(r)];
    });

    await step('T17 flush before the group (T2.2 §6.2): an edit made just before an Instantiate survives the Ctrl+Z that removes the instance', async () => {
        await clickPane(page);
        const res = await page.evaluate(async () => {
            const s = (window as any).__s5;
            const ex = await s.imp('EX');
            const tube = await s.id('RacingFrame.topTubeLength');
            s.L(tube).$value.value = '555.5';
            const r = await ex.executeInstantiate(s.mid, { typeId: await s.id('RocketA1XL'), targetModelId: await s.id('O3'), name: 'Frame3' });
            return { r, tube, id: await s.id('Frame3') };
        });
        await clickPane(page);
        await page.keyboard.press(`${MOD}+z`);
        const gone = await waitUntil(page, (id: string) => !(window as any).__s5.idl()[id], res.id ?? 'x', 30000);
        await page.waitForTimeout(1000);
        const value = await page.evaluate((t: string) => (window as any).__s5.raw(t).value, res.tube);
        return [res.r?.ok === true && gone && JSON.stringify(value) === '["555.5"]', JSON.stringify({ res, gone, value })];
    });

    await step('T17 Review Focus 3: a second executeInstantiate started while the first runs is refused with stage plan and "Another MLM operation is running.", isExecuting() is true meanwhile, and the first completes', async () => {
        const r = await page.evaluate(async () => {
            const s = (window as any).__s5;
            const ex = await s.imp('EX');
            const req = { typeId: await s.id('RocketA1XL'), targetModelId: await s.id('O3'), name: 'Frame4' };
            const first = ex.executeInstantiate(s.mid, req);
            const during = ex.isExecuting();
            const second = await ex.executeInstantiate(s.mid, { ...req, name: 'Frame5' });
            const a = await first;
            return { during, second, first: a, after: ex.isExecuting(), f4: !!(await s.id('Frame4')), f5: !!(await s.id('Frame5')), f4id: await s.id('Frame4') };
        });
        // Frame4 is undone, so that the model stays BC1 for the later checks (FR-5.3 counts 2 instances of RacingFrame).
        await clickPane(page);
        await page.keyboard.press(`${MOD}+z`);
        await waitUntil(page, (id: string) => !(window as any).__s5.idl()[id], r.f4id ?? 'x', 30000);
        await page.waitForTimeout(800);
        const ok = r.during === true && r.second?.ok === false && r.second.stage === 'plan' && r.second.message === BUSY
            && r.first?.ok === true && r.after === false && r.f4 && !r.f5;
        return [ok, JSON.stringify(r)];
    });

    // Fix pass, BUG-1 (found in the browser check): the next operation must see what the previous one created.
    await step('T17 back to back: the moment createTopClabject, executeAddAttribute and executeInstantiate return, the reader shows every created element with its name and potency, so the next operation plans on them (the instance\'s field is named like its type\'s)', async () => {
        const r = await page.evaluate(async () => {
            const s = (window as any).__s5;
            const ex = await s.imp('EX');
            const ed = await s.imp('ED');
            const seen: any[] = [];
            const look = async (label: string, res: any) => {
                const dm = await s.dm();
                seen.push({ label, ok: res?.ok, els: (res?.created ?? []).map((id: string) => { const e = dm.elements.get(id); return e ? { name: e.name, pot: e.pot } : null; }) });
            };
            const top = await ed.createTopClabject(s.mid, { levelId: await s.id('O0'), name: 'Quick', pot: { start: 1, end: 1, depth: 1 } });
            await look('top', top);
            const q = top.ok ? top.created[0] : null;
            const att = await ex.executeAddAttribute(s.mid, { ownerId: q, name: 'q', dataType: await s.prim('EString'), pot: { start: 1, end: 1, depth: 1 } });
            await look('attr', att);
            const ins = await ex.executeInstantiate(s.mid, { typeId: q, targetModelId: await s.id('O1'), name: 'QuickI' });
            await look('inst', ins);
            return seen;
        });
        const p = (x: any, s: number, e: number, d: number) => x?.pot?.start === s && x?.pot?.end === e && x?.pot?.depth === d;
        const [top, att, ins] = r;
        const ok = r.length === 3 && r.every((x: any) => x.ok === true)
            && top.els[0]?.name === 'Quick' && p(top.els[0], 1, 1, 1)
            && att.els[0]?.name === 'q' && p(att.els[0], 1, 1, 1)
            && ins.els.length === 2 && ins.els[0]?.name === 'QuickI' && p(ins.els[0], 1, 1, 0) && ins.els[1]?.name === 'q' && p(ins.els[1], 1, 1, 0);
        return [ok, JSON.stringify(r)];
    });
}

/** Runs the checker in the page on the current deep model; the records of `rule` as { element, related } with names. */
async function records(page: Page, rule: string): Promise<{ element: string; related: string[] }[]> {
    return page.evaluate(async (r: string) => {
        const s = (window as any).__s5;
        const { runChecker } = await import('/src/model/mlm/checker/runChecker.ts');
        const dm = await s.dm();
        const label = (x: string) => {
            const e = dm.elements.get(x);
            const c = e?.container ? dm.elements.get(e.container) : null;
            return e ? (c && c.cls === 'Clabject' ? `${c.name}.${e.name}` : e.name) : x;
        };
        return runChecker(dm).records.filter((x: any) => x.rule === r).map((x: any) => ({ element: label(x.element), related: x.related.map(label), id: x.element, relatedIds: x.related }));
    }, rule);
}

/** Saves the open project (ProjectsApi.save, silent), reloads the page, and opens the deep model again in the MLM tab
 *  (Jjodel restores no editor tab after a reload, S3's known limit). */
async function saveReloadReopen(page: Page, modelId: string): Promise<boolean> {
    const saved = await page.evaluate(async () => {
        const w = window as any;
        const { ProjectsApi } = await import('/src/api/persistance/index.ts');
        await ProjectsApi.save(w.LProject.getProject(), { silent: true });
        return true;
    }).catch(() => false);
    if (!saved) return false;
    await page.waitForTimeout(1500);
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 300000 });
    const loaded = await waitUntil(page, (mid: string) => !!(window as any).store?.getState?.().idlookup?.[mid] && !!(window as any).LProject?.getProject?.(), modelId, 120000);
    if (!loaded) return false;
    await page.waitForTimeout(3000);
    await page.evaluate(async (mid: string) => {
        const w = window as any;
        const D = w.defaultContext?.DockManager ?? (await import('/src/components/abstract/DockManager.tsx')).default;
        await D.open2(w.LPointerTargetable.fromPointer(mid));
    }, modelId).catch(() => undefined);
    const tabUp = await waitUntil(page, (sel: string) => document.querySelectorAll(`${sel} .react-flow__node`).length >= 1, TAB, 120000);
    await page.waitForTimeout(2000);
    await page.addStyleTag({ content: '.notification-widget, .notification-content, .donation-banner { pointer-events: none !important; display: none !important; }' }).catch(() => {});
    await installPageLib(page, modelId);
    return tabUp && await userClickOutsideCanvas(page);
}

async function task18(page: Page, modelId: string): Promise<void> {
    await step('T18 FR-3.1 createTopClabject: Bicycle and Component are in O0\'s elements, untyped, with stored potency (1,1,3)', async () => {
        const r = await page.evaluate(async () => {
            const s = (window as any).__s5;
            const dm = await s.dm();
            const O0 = dm.elements.get(s.find(dm, 'O0'));
            return ['Bicycle', 'Component'].map((n) => {
                const e = dm.elements.get(s.find(dm, n));
                return { n, inO0: !!e && O0.elements.includes(e.id), types: e?.types, pot: e?.pot, container: e?.container === O0.id };
            });
        });
        return [r.every((x: any) => x.inO0 && x.container && x.types?.length === 0 && x.pot?.start === 1 && x.pot?.end === 1 && x.pot?.depth === 3), JSON.stringify(r)];
    });
    await step('T18 FR-3.3 setFlag(Component, isAbstract, true): the flag is stored, the potency unchanged; setFlag(false) stores false', async () => {
        const r = await page.evaluate(async () => {
            const s = (window as any).__s5;
            const ed = await s.imp('ED');
            const c = await s.id('Component');
            ed.setFlag(c, 'isAbstract', true);
            const on = await s.until(() => String(s.raw(c).isAbstract?.[0]) === 'true', 5000);
            const potOn = [s.raw(c).start, s.raw(c).end, s.raw(c).depth].map((v: any) => String(v?.[0]));
            ed.setFlag(c, 'isAbstract', false);
            const off = await s.until(() => String(s.raw(c).isAbstract?.[0]) === 'false', 5000);
            return { on: !!on, off: !!off, potOn };
        });
        return [r.on && r.off && JSON.stringify(r.potOn) === '["1","1","3"]', JSON.stringify(r)];
    });
    await step('T18 FR-4.1 Component owns weight: EDouble (1,1,2), untyped, on level 0', async () => {
        const r = await page.evaluate(async () => {
            const s = (window as any).__s5;
            const dm = await s.dm();
            const c = s.find(dm, 'Component');
            const e = dm.elements.get(s.find(dm, 'Component.weight'));
            return { owner: e?.container === c, types: e?.types, pot: e?.pot, dt: e?.dataType?.name, ownerLevel: dm.elements.get(dm.elements.get(c).container)?.level };
        });
        return [r.owner && r.types?.length === 0 && r.pot?.start === 1 && r.pot?.end === 1 && r.pot?.depth === 2 && r.dt === 'EDouble' && r.ownerLevel === 0, JSON.stringify(r)];
    });
    await step('T18 FR-4.2 RacingFrame owns topTubeLength: EDouble (1,1,1) untyped, next to its weight and serialNumber typed by Component\'s fields', async () => {
        const x = await shapeOf(page, 'RacingFrame');
        const t = x.fields.find((f) => f.name === 'topTubeLength');
        const ok = !!t && t.typeOf === null && potIs(t.pot, 1, 1, 1) && t.dataType === 'EDouble'
            && x.fields.find((f) => f.name === 'weight')?.typeOf === 'Component.weight' && x.fields.find((f) => f.name === 'serialNumber')?.typeOf === 'Component.serialNumber';
        return [ok, JSON.stringify(x.fields)];
    });
    await step('T18 FR-4.5 addEnumeration: FrameMaterial is a DEnumerator in mlmTypes with steel, aluminum, carbon, listed in O0.ownedEnumerations; RacingFrame.material is typed FrameMaterial', async () => {
        const r = await page.evaluate(async () => {
            const s = (window as any).__s5;
            const idl = s.idl();
            const dm = await s.dm();
            const O0 = dm.elements.get(s.find(dm, 'O0'));
            const en = (Object.values(idl) as any[]).filter((d) => d?.className === 'DEnumerator' && d.name === 'FrameMaterial');
            const e = en[0];
            const mat = dm.elements.get(s.find(dm, 'RacingFrame.material'));
            return { n: en.length, pkg: e ? idl[e.father]?.name : null, literals: e ? (e.literals ?? []).map((l: string) => idl[l]?.name) : [],
                owned: e ? O0.ownedEnumerations.includes(e.id) : false, material: mat?.dataType, reader: e ? dm.enumerations?.get(e.id) : null };
        });
        return [r.n === 1 && r.pkg === 'mlmTypes' && JSON.stringify(r.literals) === '["steel","aluminum","carbon"]' && r.owned
            && r.material?.kind === 'enum' && r.material?.name === 'FrameMaterial', JSON.stringify(r)];
    });
    await step('T18 FR-4.4 a second attribute weight on RocketA1XL is created, and the checker reports WF-17 on RocketA1XL', async () => {
        const r = await page.evaluate(async () => {
            const s = (window as any).__s5;
            const ex = await s.imp('EX');
            const res = await ex.executeAddAttribute(s.mid, { ownerId: await s.id('RocketA1XL'), name: 'weight', dataType: await s.prim('EDouble') });
            const dm = await s.dm();
            const rk = dm.elements.get(s.find(dm, 'RocketA1XL'));
            return { res, weights: rk.features.filter((f: string) => dm.elements.get(f)?.name === 'weight').length };
        });
        const wf17 = await records(page, 'WF-17');
        return [r.res?.ok === true && r.weights === 2 && wf17.some((x) => x.element === 'RocketA1XL'), JSON.stringify({ r, wf17 })];
    });
    await step('T18 FR-5.1 setPotency(RacingBike, (2,1,1)) is stored, WF-9 is reported on RacingBike; it is ONE history entry and one Ctrl+Z restores all three slots (1,1,2)', async () => {
        await clickPane(page);
        const r1 = await page.evaluate(async () => {
            const s = (window as any).__s5;
            const ed = await s.imp('ED');
            const rb = await s.id('RacingBike');
            const before = s.undoLen();
            ed.setPotency(rb, { start: 2, end: 1, depth: 1 });
            const stored = await s.until(() => ['start', 'end', 'depth'].map((k) => String(s.raw(rb)[k]?.[0])).join() === '2,1,1', 5000);
            await s.sleep(1200);
            return { rb, before, after: s.undoLen(), stored: !!stored };
        });
        const wf9 = await records(page, 'WF-9');
        await clickPane(page);
        await page.keyboard.press(`${MOD}+z`);
        const restored = await waitUntil(page, (rb: string) => ['start', 'end', 'depth'].map((k) => String((window as any).__s5.raw(rb)[k]?.[0])).join() === '1,1,2', r1.rb, 30000);
        const ok = r1.stored && wf9.some((x) => x.element === 'RacingBike') && r1.after === r1.before + 1 && restored;
        return [ok, JSON.stringify({ r1, wf9, restored })];
    });
    await step('T18 FR-7.1 (shell) setValue(RocketA1XL.weight, "920.0") stores "920.0" and its WF-12 warning disappears', async () => {
        const before = await records(page, 'WF-12');
        const r = await page.evaluate(async () => {
            const s = (window as any).__s5;
            const ed = await s.imp('ED');
            const dm = await s.dm();
            const rk = dm.elements.get(s.find(dm, 'RocketA1XL'));
            const w = rk.features.find((f: string) => dm.elements.get(f)?.name === 'weight' && dm.elements.get(f)?.types.length === 1);
            ed.setValue(w, '920.0');
            const stored = await s.until(() => JSON.stringify(s.raw(w).value) === '["920.0"]', 5000);
            return { w, stored: !!stored };
        });
        const after = await records(page, 'WF-12');
        const on = (list: any[]) => list.filter((x) => x.id === r.w || (x.relatedIds ?? []).includes(r.w)).length;
        return [r.stored && on(before) >= 1 && on(after) === 0, JSON.stringify({ r, before: on(before), after: on(after) })];
    });
    await step('T18 setValue(null) clears a value; rename and setDataType write the name and the type pointer', async () => {
        const r = await page.evaluate(async () => {
            const s = (window as any).__s5;
            const ed = await s.imp('ED');
            const tall = await s.id('ChallengerA2XL.forTallCyclists');
            ed.setValue(tall, null);
            const cleared = await s.until(async () => (await s.dm()).elements.get(tall)?.value === null && (s.raw(tall).value ?? ['x']).every((v: unknown) => v === null), 5000);
            ed.setValue(tall, 'true');
            const back = await s.until(() => JSON.stringify(s.raw(tall).value) === '["true"]', 5000);
            const su = await s.id('SusanStorm');
            ed.rename(su, 'Susan');
            const renamed = await s.until(() => JSON.stringify(s.raw(su).name) === '["Susan"]' && s.idl()[su].name === 'Susan', 5000);
            ed.rename(su, 'SusanStorm');
            await s.until(() => s.idl()[su].name === 'SusanStorm', 5000);
            const down = await s.id('RacingFrame.downTubeLength');
            const ei = await s.prim('EInt');
            ed.setDataType(down, ei);
            const typed = await s.until(() => (s.raw(down).type ?? [])[0] === ei, 5000);
            const edb = await s.prim('EDouble');
            ed.setDataType(down, edb);
            const typedBack = await s.until(() => (s.raw(down).type ?? [])[0] === edb, 5000);
            return { cleared: !!cleared, back: !!back, renamed: !!renamed, typed: !!typed, typedBack: !!typedBack };
        });
        return [Object.values(r).every(Boolean), JSON.stringify(r)];
    });
    await step('T18 E1 literal editing: setLiterals(FrameMaterial, steel, aluminum, carbon, titanium) survives save and reload, and RacingFrame.material still resolves to it', async () => {
        const set = await page.evaluate(async () => {
            const s = (window as any).__s5;
            const ed = await s.imp('ED');
            const en = (Object.values(s.idl()) as any[]).find((d) => d?.className === 'DEnumerator' && d.name === 'FrameMaterial')?.id;
            const res = await ed.setLiterals(en, ['steel', 'aluminum', 'carbon', 'titanium']);
            const lits = () => (s.idl()[en].literals ?? []).map((l: string) => s.idl()[l]?.name);
            const ok = res?.ok === true && await s.until(() => JSON.stringify(lits()) === '["steel","aluminum","carbon","titanium"]', 5000);
            return { en, res, ok: !!ok, lits: lits() };
        });
        const reopened = await saveReloadReopen(page, modelId);
        const after = await page.evaluate(async (en: string) => {
            const s = (window as any).__s5;
            const dm = await s.dm();
            const mat = dm.elements.get(s.find(dm, 'RacingFrame.material'));
            return { lits: (s.idl()[en]?.literals ?? []).map((l: string) => s.idl()[l]?.name), material: mat?.dataType };
        }, set.en);
        return [set.ok && reopened && JSON.stringify(after.lits) === '["steel","aluminum","carbon","titanium"]' && after.material?.kind === 'enum'
            && JSON.stringify(after.material.literals) === '["steel","aluminum","carbon","titanium"]', JSON.stringify({ set, reopened, after })];
    });
    // Fix pass, review finding I2 (Elias, choice C8): setLiterals is one MLM operation in one undo group.
    await step('T18 setLiterals reorders and adds (titanium, aluminum, steel, carbon, bronze) without losing a literal, as one history entry that one Ctrl+Z undoes; an empty list and a duplicate literal are refused with stage plan', async () => {
        await clickPane(page);
        const r = await page.evaluate(async () => {
            const s = (window as any).__s5;
            const ed = await s.imp('ED');
            const en = (Object.values(s.idl()) as any[]).find((d) => d?.className === 'DEnumerator' && d.name === 'FrameMaterial')?.id;
            const lits = () => (s.idl()[en].literals ?? []).map((l: string) => s.idl()[l]?.name);
            const before = s.undoLen();
            const res = await ed.setLiterals(en, ['titanium', 'aluminum', 'steel', 'carbon', 'bronze']);
            await s.sleep(800);
            const after = { lits: lits(), undo: s.undoLen() };
            const empty = await ed.setLiterals(en, []);
            const dup = await ed.setLiterals(en, ['steel', 'steel']);
            await s.sleep(500);
            return { en, res, before, after, empty, dup, unchanged: lits() };
        });
        await clickPane(page);
        await page.keyboard.press(`${MOD}+z`);
        const undone = await waitUntil(page, (en: string) => {
            const s = (window as any).__s5;
            return JSON.stringify((s.idl()[en]?.literals ?? []).map((l: string) => s.idl()[l]?.name)) === '["steel","aluminum","carbon","titanium"]';
        }, r.en, 30000);
        const ok = r.res?.ok === true && JSON.stringify(r.after.lits) === '["titanium","aluminum","steel","carbon","bronze"]' && r.after.undo === r.before + 1
            && r.empty?.ok === false && r.empty.stage === 'plan' && r.dup?.ok === false && r.dup.stage === 'plan'
            && JSON.stringify(r.unchanged) === JSON.stringify(r.after.lits) && undone;
        return [ok, JSON.stringify({ ...r, undone })];
    });
}

/** The note of an edge delete in the MLM tab (brief point 9; architecture §6.3). */
const EDGE_NOTE = "Types, supertypes and level membership can't be removed by deleting an edge.";

/** Records every toast message (U.alert and toast.* both dispatch JjodelEvents.TOAST, 'jjodel:toast') in `__s5.toasts`. */
async function recordToasts(page: Page): Promise<void> {
    await page.evaluate(() => {
        const w = window as any;
        w.__s5.toasts = [] as { priority: string; text: string }[];
        window.addEventListener('jjodel:toast', (e: Event) => {
            const d = (e as CustomEvent).detail ?? {};
            w.__s5.toasts.push({ priority: String(d.priority ?? ''), text: `${d.title ?? ''} ${d.message ?? ''}`.trim() });
        });
    });
}
const toastCount = (page: Page, text: string) => page.evaluate((t: string) => ((window as any).__s5.toasts as any[]).filter((x) => x.text.includes(t)).length, text);

/** The canvas node of an element: the vertex whose `model` is the element, in the active MLM tab. */
async function nodeSel(page: Page, path: string): Promise<string | null> {
    const vid = await page.evaluate(async (p: string) => {
        const s = (window as any).__s5;
        const id = p.startsWith('enum:') ? (Object.values(s.idl()) as any[]).find((d) => d?.className === 'DEnumerator' && d.name === p.slice(5))?.id : await s.id(p);
        if (!id) return null;
        const vs = (Object.values(s.idl()) as any[]).filter((d) => d && /Vertex$/.test(d.className) && d.model === id).map((d) => d.id as string);
        return vs.find((v) => document.querySelector(`.dock-tabpane-active .mlm-tab .react-flow__node[data-id="${v}"]`)) ?? null;
    }, path);
    return vid ? `${TAB} .react-flow__node[data-id="${vid}"]` : null;
}

/** The canvas edge whose D-edge runs from the vertex of `from` to the vertex of `to` (an M1 reference edge), as
 *  { id, point } with a screen point on its path, or null. */
async function edgeBetween(page: Page, from: string, to: string): Promise<{ id: string; x: number; y: number } | null> {
    return page.evaluate(async (a: string[]) => {
        const s = (window as any).__s5;
        const idl = s.idl();
        const [f, t] = [await s.id(a[0]), await s.id(a[1])];
        const vOf = (id: string) => new Set((Object.values(idl) as any[]).filter((d) => d && /Vertex$/.test(d.className) && d.model === id).map((d) => d.id));
        const vf = vOf(f); const vt = vOf(t);
        const els = [...document.querySelectorAll('.dock-tabpane-active .mlm-tab .react-flow__edge')] as HTMLElement[];
        for (const el of els) {
            const id = el.getAttribute('data-id') ?? '';
            const d = idl[id];
            const st = d?.start ?? d?.__raw?.start; const en = d?.end ?? d?.__raw?.end;
            if (!(vf.has(st) && vt.has(en))) continue;
            const p = (el.querySelector('path[stroke="transparent"]') ?? el.querySelector('path[d]')) as SVGPathElement | null;
            const m = p?.getScreenCTM();
            if (!p || !m) continue;
            const q = p.getPointAtLength(p.getTotalLength() * 0.5);
            return { id, x: q.x * m.a + q.y * m.c + m.e, y: q.x * m.b + q.y * m.d + m.f };
        }
        return null;
    }, [from, to]);
}

const menuItems = (page: Page) => page.evaluate(() => [...document.querySelectorAll('.context-menu .context-menu__item')].map((e) => (e.textContent || '').trim()));
/** Jjodel's undo history (all users) and the focused element, for the details of the Undo checks. */
const histOf = (page: Page) => page.evaluate(() => { const h = (window as any).statehistory; const k = Object.keys(h).find((x) => x !== 'all' && h[x]?.undoable);
    return { undo: h.all.undoable.length, redo: k ? h[k].redoable?.length : -1, focus: String((document.activeElement as HTMLElement | null)?.className ?? '').slice(0, 40) }; });

/** Waits until no MLM operation runs (executor.isExecuting), i.e. a delete's undo group is closed. */
async function idle(page: Page): Promise<void> {
    await page.evaluate(async () => {
        const s = (window as any).__s5;
        const ex = await s.imp('EX');
        await s.until(() => !ex.isExecuting(), 60000);
    });
}

/** Closes an open context menu (a click on the empty pane) and waits until it is gone. */
async function closeMenu(page: Page): Promise<void> {
    if (await page.locator('.context-menu').count() === 0) return;
    await clickPane(page);
    await waitUntil(page, () => document.querySelectorAll('.context-menu .context-menu__item').length === 0, undefined, 5000);
}
async function openNodeMenu(page: Page, path: string): Promise<string[]> {
    const sel = await nodeSel(page, path);
    if (!sel) throw new Error(`no canvas node for ${path}`);
    await closeMenu(page);
    await page.locator(sel).first().click({ button: 'right', force: true });
    await waitUntil(page, () => document.querySelectorAll('.context-menu .context-menu__item').length > 0, undefined, 5000);
    return menuItems(page);
}
async function clickMenu(page: Page, label: string): Promise<void> {
    const ok = await page.evaluate((l: string) => {
        const it = [...document.querySelectorAll('.context-menu .context-menu__item')].find((e) => (e.textContent || '').trim() === l) as HTMLElement | undefined;
        if (!it) return false;
        it.click();
        return true;
    }, label);
    if (!ok) throw new Error(`no menu item ${label}`);
}
/** Selects a node by a click on its bottom edge (away from the name, whose double click edits it). */
async function selectNode(page: Page, path: string, shift = false): Promise<void> {
    const sel = await nodeSel(page, path);
    if (!sel) throw new Error(`no canvas node for ${path}`);
    const b = await page.locator(sel).first().boundingBox();
    if (!b) throw new Error(`no box for ${path}`);
    if (shift) await page.keyboard.down('Shift');
    await page.mouse.click(b.x + b.width / 2, b.y + b.height - 4);
    if (shift) await page.keyboard.up('Shift');
    await page.waitForTimeout(400);
}
const dialogText = (page: Page) => page.evaluate(() => {
    const d = document.querySelector('.confirm-dialog');
    return d ? { title: d.querySelector('.confirm-dialog-title')?.textContent ?? '', message: d.querySelector('.confirm-dialog-message')?.textContent ?? '',
        buttons: [...d.querySelectorAll('button')].map((b) => (b.textContent || '').trim()) } : null;
});

/** Ids, slots and counts of the RacingFrame branch (RacingFrame, RocketA1XL, Frame134123 and their fields). */
async function branch(page: Page): Promise<{ ids: string[]; alive: number; counts: Record<string, number>; values: Record<string, unknown>; types: Record<string, unknown> }> {
    return page.evaluate(async () => {
        const s = (window as any).__s5;
        const dm = await s.dm();
        const ids: string[] = [];
        for (const n of ['RacingFrame', 'RocketA1XL', 'Frame134123']) {
            const id = s.find(dm, n);
            if (!id) continue;
            ids.push(id, ...dm.elements.get(id).features);
        }
        const values: Record<string, unknown> = {}; const types: Record<string, unknown> = {};
        for (const id of ids) {
            const e = dm.elements.get(id);
            const c = e?.container ? dm.elements.get(e.container) : null;
            const key = c && c.cls === 'Clabject' ? `${c.name}.${e.name}` : e?.name;
            values[key] = s.raw(id).value ?? null;
            types[key] = (e?.types ?? []).map((t: string) => dm.elements.get(t)?.name ?? t);
        }
        return { ids, alive: ids.filter((x) => !!s.idl()[x]).length, counts: s.counts(), values, types };
    });
}

async function task19(page: Page, modelId: string): Promise<void> {
    await recordToasts(page);
    // New nodes are not placed until slice S7, so they overlap; the toolbar's Auto layout (ELK) spreads them, as a
    // user would, so that nodes and edges can be clicked.
    await page.locator(`${TAB} button[title="Auto layout"]`).first().click().catch(() => undefined);
    await page.waitForTimeout(4000);
    if (process.env.S5_SHOT) await page.screenshot({ path: process.env.S5_SHOT }).catch(() => undefined);
    await step('T19 node menu of a clabject: exactly "Instantiate…", "Add attribute…", "Delete (with instances)…" (no "Add …" item, no "Duplicate")', async () => {
        const items = await openNodeMenu(page, 'RocketA1XL');
        await closeMenu(page);
        return [JSON.stringify(items) === JSON.stringify(['Instantiate…', 'Add attribute…', 'Delete (with instances)…']), JSON.stringify(items)];
    });
    await step('T19 node menu of a level (choice C1): Jjodel\'s defaults without any "Add …" item and without "Duplicate"', async () => {
        const items = await openNodeMenu(page, 'O1');
        await closeMenu(page);
        return [items.length > 0 && !items.some((i) => /^Add /.test(i) || i === 'Duplicate') && items.includes('Delete'), JSON.stringify(items)];
    });
    await step('T19 the "Instantiate…" item (until S6) selects the clabject on the canvas', async () => {
        await openNodeMenu(page, 'RocketA1XL');
        await clickMenu(page, 'Instantiate…');
        const sel = await nodeSel(page, 'RocketA1XL');
        const ok = await waitUntil(page, (s: string) => !!document.querySelector(`${s}.selected`), sel, 5000);
        return [ok, String(sel)];
    });
    await step('T19 FR-11.1 with mlmHostHooks: no palette of linguistic metaclasses and no Duplicate button in the MLM tab', async () => {
        const r = await page.evaluate((tab: string) => ({ tab: document.querySelectorAll(tab).length, palette: document.querySelectorAll(`${tab} .editor-v2-palette`).length,
            dup: document.querySelectorAll(`${tab} button[title="Duplicate selected"]`).length }), TAB);
        return [r.tab === 1 && r.palette === 0 && r.dup === 0, JSON.stringify(r)];
    });

    await step('T19 FR-5.2 Delete key on Frame134123: it goes with its slot and no confirmation; one Ctrl+Z restores both', async () => {
        const before = await page.evaluate(async () => { const s = (window as any).__s5; const id = await s.id('Frame134123'); return { id, slot: await s.id('Frame134123.serialNumber') }; });
        await clickPane(page);
        await selectNode(page, 'Frame134123');
        const h0 = await histOf(page);
        await page.keyboard.press('Delete');
        const gone = await waitUntil(page, (a: string[]) => !(window as any).__s5.idl()[a[0]] && !(window as any).__s5.idl()[a[1]], [before.id, before.slot], 30000);
        await idle(page);
        const dialog = await dialogText(page);
        await page.waitForTimeout(800);
        await clickPane(page);
        const h1 = await histOf(page);
        await page.keyboard.press(`${MOD}+z`);
        const back = await waitUntil(page, (a: string[]) => !!(window as any).__s5.idl()[a[0]] && !!(window as any).__s5.idl()[a[1]], [before.id, before.slot], 30000);
        const h2 = await histOf(page);
        await page.waitForTimeout(1000);
        const value = await page.evaluate((sl: string) => (window as any).__s5.raw(sl).value, before.slot);
        return [gone && dialog === null && back && JSON.stringify(value) === '["s134123"]', JSON.stringify({ before, gone, dialog, back, value, h0, h1, h2 })];
    });

    await step('T19 FR-5.3 "Delete (with instances)…" on RacingFrame, then Cancel: the dialog names the 2 instances RocketA1XL and Frame134123 (buttons Confirm, Cancel); nothing changes', async () => {
        const b0 = await branch(page);
        await openNodeMenu(page, 'RacingFrame');
        await clickMenu(page, 'Delete (with instances)…');
        await waitUntil(page, () => !!document.querySelector('.confirm-dialog'), undefined, 10000);
        const d = await dialogText(page);
        await page.locator('.confirm-dialog button', { hasText: 'Cancel' }).click();
        await page.waitForTimeout(1500);
        const b1 = await branch(page);
        const names = (x: { message: string; buttons: string[] } | null) => !!x && /\b2 instances\b/.test(x.message) && x.message.includes('RocketA1XL')
            && x.message.includes('Frame134123') && x.message.includes('RacingFrame') && JSON.stringify([...x.buttons].sort()) === '["Cancel","Confirm"]';
        control('negative control (P12): the FR-5.3 dialog predicate accepts a dialog that names only RocketA1XL',
            names({ message: "Deleting 'RacingFrame' also deletes 1 instance: RocketA1XL.", buttons: ['Cancel', 'Confirm'] }));
        const ok = names(d) && !(await dialogText(page))
            && b1.alive === b0.ids.length && JSON.stringify(b1.counts) === JSON.stringify(b0.counts);
        return [ok, JSON.stringify({ d, before: b0.counts, after: b1.counts, alive: `${b0.ids.length} -> ${b1.alive}` })];
    });

    await step('T19 FR-5.3 confirmed: RacingFrame, both instances and all their fields are gone and none of their nodes is drawn (their DVertex stay as orphans, as with Jjodel\'s own delete, choice C7); one Ctrl+Z restores all of them with types and values', async () => {
        const b0 = await branch(page);
        await clickPane(page);
        await openNodeMenu(page, 'RacingFrame');
        await clickMenu(page, 'Delete (with instances)…');
        await waitUntil(page, () => !!document.querySelector('.confirm-dialog'), undefined, 10000);
        await page.locator('.confirm-dialog button', { hasText: 'Confirm' }).click();
        const gone = await waitUntil(page, (ids: string[]) => ids.every((x) => !(window as any).__s5.idl()[x]), b0.ids, 60000);
        await idle(page);
        await page.waitForTimeout(1500);
        const b1 = await page.evaluate(() => (window as any).__s5.counts());
        const orphans = await page.evaluate(() => { const s = (window as any).__s5; const idl = s.idl(); return (Object.values(idl) as any[]).filter((d) => d && /Vertex$/.test(d.className) && d.model && !idl[d.model]).length; });
        const drawn = await page.evaluate((ids: string[]) => {
            const idl = (window as any).__s5.idl();
            const vs = (Object.values(idl) as any[]).filter((d) => d && /Vertex$/.test(d.className) && ids.includes(d.model)).map((d) => d.id);
            return vs.filter((v) => document.querySelector(`.dock-tabpane-active .mlm-tab .react-flow__node[data-id="${v}"]`)).length;
        }, b0.ids);
        console.log(`INFO FR-5.3 cascade: ${b0.ids.length} elements deleted, ${orphans} orphan DVertex left (Jjodel's syncDeleteVertex does not delete the vertex; choice C7)`);
        await clickPane(page);
        await page.keyboard.press(`${MOD}+z`);
        const back = await waitUntil(page, (ids: string[]) => ids.every((x) => !!(window as any).__s5.idl()[x]), b0.ids, 60000);
        await page.waitForTimeout(1500);
        const b2 = await branch(page);
        const ok = gone && drawn === 0 && b1.DVertex <= b0.counts.DVertex && b1.DObject === b0.counts.DObject - b0.ids.length && back
            && JSON.stringify(b2.values) === JSON.stringify(b0.values) && JSON.stringify(b2.types) === JSON.stringify(b0.types)
            && JSON.stringify(b2.counts) === JSON.stringify(b0.counts);
        return [ok, JSON.stringify({ n: b0.ids.length, before: b0.counts, deleted: b1, drawn, orphanVertices: orphans, restored: b2.counts, valuesEqual: JSON.stringify(b2.values) === JSON.stringify(b0.values) })];
    });

    await step('T19 edge menu delete on the typing edge Frame134123 -> RocketA1XL: nothing is deleted and the note appears', async () => {
        const e = await edgeBetween(page, 'Frame134123', 'RocketA1XL');
        if (!e) throw new Error('no canvas edge Frame134123 -> RocketA1XL');
        const n0 = await toastCount(page, EDGE_NOTE);
        const c0 = await page.evaluate(() => (window as any).__s5.counts());
        await page.keyboard.press('Escape');
        await page.mouse.click(e.x, e.y, { button: 'right' });
        await waitUntil(page, () => document.querySelectorAll('.context-menu .context-menu__item').length > 0, undefined, 5000);
        const items = await menuItems(page);
        const del = items.find((i) => i === 'Delete reference' || i === 'Delete inheritance');
        if (!del) throw new Error(`no delete item in the edge menu ${JSON.stringify(items)}`);
        await clickMenu(page, del);
        await page.waitForTimeout(1500);
        const r = await page.evaluate(async (id: string) => { const s = (window as any).__s5; return { edge: !!s.idl()[id], counts: s.counts(), types: (await s.dm()).elements.get(await s.id('Frame134123'))?.types }; }, e.id);
        const note = (await toastCount(page, EDGE_NOTE)) === n0 + 1;
        return [r.edge && note && JSON.stringify(r.counts) === JSON.stringify(c0) && r.types?.length === 1, JSON.stringify({ items, ...r, note })];
    });
    await step('T19 Delete on a selection of edges only: nothing is deleted and the note appears', async () => {
        const e = await edgeBetween(page, 'Frame134123', 'RocketA1XL');
        if (!e) throw new Error('no canvas edge Frame134123 -> RocketA1XL');
        const n0 = await toastCount(page, EDGE_NOTE);
        const c0 = await page.evaluate(() => (window as any).__s5.counts());
        await page.keyboard.press('Escape');
        await page.mouse.click(e.x, e.y);
        await page.waitForTimeout(400);
        const sel = await page.evaluate((tab: string) => ({ nodes: document.querySelectorAll(`${tab} .react-flow__node.selected`).length, edges: document.querySelectorAll(`${tab} .react-flow__edge.selected`).length }), TAB);
        await page.keyboard.press('Delete');
        await page.waitForTimeout(1500);
        const c1 = await page.evaluate(() => (window as any).__s5.counts());
        const note = (await toastCount(page, EDGE_NOTE)) === n0 + 1;
        return [sel.nodes === 0 && sel.edges === 1 && note && JSON.stringify(c1) === JSON.stringify(c0), JSON.stringify({ sel, note, c0, c1 })];
    });
    await step('T19 mixed selection RacingFrame + the edge Bike134123 -> ChallengerA2XL, Delete: one confirmation; RacingFrame and its instances go, the edge stays, the note appears; one Ctrl+Z restores everything', async () => {
        const b0 = await branch(page);
        const e = await edgeBetween(page, 'Bike134123', 'ChallengerA2XL');
        if (!e) throw new Error('no canvas edge Bike134123 -> ChallengerA2XL');
        const n0 = await toastCount(page, EDGE_NOTE);
        await clickPane(page);
        await page.mouse.click(e.x, e.y);
        await page.waitForTimeout(400);
        await selectNode(page, 'RacingFrame', true);
        const sel = await page.evaluate((tab: string) => ({ nodes: document.querySelectorAll(`${tab} .react-flow__node.selected`).length, edges: document.querySelectorAll(`${tab} .react-flow__edge.selected`).length }), TAB);
        const hist = () => page.evaluate(() => { const h = (window as any).statehistory; const u = Object.keys(h).filter((k) => k !== 'all' && h[k]?.undoable).map((k) => ({ k: k.slice(-12), undo: h[k].undoable.length, redo: h[k].redoable?.length })); return { all: h.all.undoable.length, users: u, gcu: h.globalcanundostate }; });
        const h0 = await hist();
        let dialogs = 0;
        await page.keyboard.press('Delete');
        if (await waitUntil(page, () => !!document.querySelector('.confirm-dialog'), undefined, 10000)) {
            dialogs++;
            await page.locator('.confirm-dialog button', { hasText: 'Confirm' }).click();
        }
        const gone = await waitUntil(page, (ids: string[]) => ids.every((x) => !(window as any).__s5.idl()[x]), b0.ids, 60000);
        await idle(page);
        await page.waitForTimeout(1500);
        const survivors = await page.evaluate((ids: string[]) => ids.filter((x) => !!(window as any).__s5.idl()[x]).map((x) => `${(window as any).__s5.idl()[x]?.name}:${x}`), b0.ids);
        if (await dialogText(page)) dialogs++;
        const mid = await page.evaluate(async (id: string) => { const s = (window as any).__s5; return { edge: !!s.idl()[id], bikeTypes: (await s.dm()).elements.get(await s.id('Bike134123'))?.types.length }; }, e.id);
        const note = (await toastCount(page, EDGE_NOTE)) === n0 + 1;
        const h1 = await hist();
        await clickPane(page);
        await page.keyboard.press(`${MOD}+z`);
        const back = await waitUntil(page, (ids: string[]) => ids.every((x) => !!(window as any).__s5.idl()[x]), b0.ids, 60000);
        const h2 = await hist();
        await page.waitForTimeout(1500);
        const b2 = await branch(page);
        const ok = sel.nodes === 1 && sel.edges === 1 && dialogs === 1 && gone && mid.edge && mid.bikeTypes === 1 && note && back
            && JSON.stringify(b2.values) === JSON.stringify(b0.values) && JSON.stringify(b2.counts) === JSON.stringify(b0.counts);
        return [ok, JSON.stringify({ sel, dialogs, gone, survivors, mid, note, back, before: b0.counts, after: b2.counts, h0, h1, h2 })];
    });
    // Fix pass, review finding I1: the note only when a selected edge stays.
    await step('T19 mixed selection RacingFrame + the typing edge RocketA1XL -> RacingFrame (it goes with the deleted nodes), Delete, Confirm: no edge note; one Ctrl+Z restores everything', async () => {
        const b0 = await branch(page);
        const e = await edgeBetween(page, 'RocketA1XL', 'RacingFrame');
        if (!e) throw new Error('no canvas edge RocketA1XL -> RacingFrame');
        const n0 = await toastCount(page, EDGE_NOTE);
        await clickPane(page);
        await page.mouse.click(e.x, e.y);
        await page.waitForTimeout(400);
        await selectNode(page, 'RacingFrame', true);
        const sel = await page.evaluate((tab: string) => ({ nodes: document.querySelectorAll(`${tab} .react-flow__node.selected`).length, edges: document.querySelectorAll(`${tab} .react-flow__edge.selected`).length }), TAB);
        await page.keyboard.press('Delete');
        const dialog = await waitUntil(page, () => !!document.querySelector('.confirm-dialog'), undefined, 10000);
        if (dialog) await page.locator('.confirm-dialog button', { hasText: 'Confirm' }).click();
        const gone = await waitUntil(page, (ids: string[]) => ids.every((x) => !(window as any).__s5.idl()[x]), b0.ids, 60000);
        await idle(page);
        await page.waitForTimeout(1500);
        const edgeLeft = await page.evaluate((id: string) => !!(window as any).__s5.idl()[id], e.id);
        const notes = (await toastCount(page, EDGE_NOTE)) - n0;
        await clickPane(page);
        await page.keyboard.press(`${MOD}+z`);
        const back = await waitUntil(page, (ids: string[]) => ids.every((x) => !!(window as any).__s5.idl()[x]), b0.ids, 60000);
        await page.waitForTimeout(1500);
        const b2 = await branch(page);
        const ok = sel.nodes === 1 && sel.edges === 1 && dialog && gone && !edgeLeft && notes === 0 && back && JSON.stringify(b2.values) === JSON.stringify(b0.values);
        return [ok, JSON.stringify({ sel, dialog, gone, edgeLeft, notes, back })];
    });

    await step('T19 choice C2: Delete on the FrameMaterial enumeration node deletes nothing and shows an info note', async () => {
        const sel = await nodeSel(page, 'enum:FrameMaterial');
        if (!sel) throw new Error('no canvas node for the enumeration FrameMaterial');
        const t0 = await page.evaluate(() => (window as any).__s5.toasts.length);
        const c0 = await page.evaluate(() => (window as any).__s5.counts());
        await page.keyboard.press('Escape');
        const b = await page.locator(sel).first().boundingBox();
        if (!b) throw new Error('no box');
        await page.mouse.click(b.x + b.width / 2, b.y + b.height - 4);
        await page.waitForTimeout(400);
        await page.keyboard.press('Delete');
        await page.waitForTimeout(1500);
        const r = await page.evaluate((n: number) => { const s = (window as any).__s5; return { toasts: s.toasts.slice(n), counts: s.counts(), en: (Object.values(s.idl()) as any[]).some((d) => d?.className === 'DEnumerator' && d.name === 'FrameMaterial') }; }, t0);
        return [r.en && JSON.stringify(r.counts) === JSON.stringify(c0) && r.toasts.length === 1 && r.toasts[0].priority === 'info', JSON.stringify(r)];
    });
    await step('T19 choice C3: Delete on level O1 while O2 is typed by it deletes nothing and shows planDelete\'s refusal as a warning', async () => {
        const t0 = await page.evaluate(() => (window as any).__s5.toasts.length);
        const c0 = await page.evaluate(() => (window as any).__s5.counts());
        await page.keyboard.press('Escape');
        await selectNode(page, 'O1');
        await page.keyboard.press('Delete');
        await page.waitForTimeout(1500);
        const r = await page.evaluate((n: number) => { const s = (window as any).__s5; return { toasts: s.toasts.slice(n), counts: s.counts() }; }, t0);
        return [JSON.stringify(r.counts) === JSON.stringify(c0) && r.toasts.length === 1 && r.toasts[0].priority === 'warning' && /R-LVL-2/.test(r.toasts[0].text), JSON.stringify(r)];
    });

    await step('T19 E1 point "delete O0 with its enumerator": deleting the levels bottom-up (deleteWithCascade) removes O0\'s FrameMaterial with O0', async () => {
        const r = await page.evaluate(async () => {
            const s = (window as any).__s5;
            const ed = await s.imp('ED');
            const out: any[] = [];
            const asked: string[][] = [];
            for (const n of ['O3', 'O2', 'O1', 'O0']) {
                out.push(await ed.deleteWithCascade(s.mid, [await s.id(n)], async (_sum: unknown, names: string[]) => { asked.push([...names]); return true; }));
            }
            await s.sleep(1500);
            const enums = (Object.values(s.idl()) as any[]).filter((d) => d?.className === 'DEnumerator' && d.name === 'FrameMaterial').length;
            const lits = (Object.values(s.idl()) as any[]).filter((d) => d?.className === 'DEnumLiteral' && ['steel', 'aluminum', 'carbon', 'titanium'].includes(d.name)).length;
            const dm = await s.dm();
            return { ok: out.map((x) => x.ok), enums, lits, left: dm.elements.size, askedO0: asked[3] };
        });
        return [r.ok.every(Boolean) && r.enums === 0 && r.lits === 0 && r.left === 0, JSON.stringify(r)];
    });
}

async function main(): Promise<number> {
    const { browser, page } = await launch();
    try {
        const modelId = await newMlmProject(page);
        check('S5 setup: an MLM project through the New Project dialog opens its deep model in the MLM tab', !!modelId, String(modelId));
        if (modelId) {
            await installPageLib(page, modelId);
            check('S5 setup: a click outside the canvas sets Jjodel\'s globalcanundostate', await userClickOutsideCanvas(page));
            await task17(page, modelId);
            await task18(page, modelId);
            await task19(page, modelId);
        }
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
