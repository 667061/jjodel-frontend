/**
 * s6Panel.ts -- slice S6 E2E (thesis plan Tasks 20-22): the MLM column of the MLM tab.
 * Requirements: thesis/specs/requirements.md (FR-2.2, FR-2.4, FR-6.7, FR-11.1 for Task 20); architecture §6.2.
 * This script grows per task of the slice (Task 21: Selection section and forms; Task 22: live check and Problems).
 *
 * Each part opens its own MLM project through the dashboard dialog (as s3Project.ts and s5Instantiate.ts make it), so
 * one part's edits never change another part's expectations. BC1 (requirements §1.1) plus Customer (3, 3, 1) on O0
 * (FR-6.7, FR-6.8) is built through the S5 shell, in the page, through the Vite dev server's source URLs (setup, not
 * under test). Every check then drives the column with real clicks and typing and reads the result from the column's
 * DOM and from the store (deepModelReader.readDeepModel).
 * Negative controls (P12): the level-list predicate must reject the levels in another order; the palette predicate
 * must reject a list with one name more.
 *
 * Expected on the branch head: only PASS lines, `CONTROL ok ...` lines and `SUMMARY pass=<n> fail=0 controls_ok=<n>
 * controls_broken=0`, exit 0. S6_ONLY=20,21,22 runs only those parts.
 *
 *   PROBE_URL=http://localhost:3075 MLM_BROWSER=msedge \
 *     node --disable-warning=ExperimentalWarning --experimental-strip-types scripts/smoke/mlm/s6Panel.ts
 */
import type { Page } from '@playwright/test';
import { URL, WAIT_MS, check, control, launch, summary } from './lib.ts';

const EX = '/src/components/mlm/shell/executor.ts';
const ED = '/src/components/mlm/shell/edits.ts';
const RD = '/src/components/mlm/shell/deepModelReader.ts';
const TAB = '.dock-tabpane-active .mlm-tab';
const COL = '.dock-tabpane-active .mlm-column';
const LEVELS = `${COL} [data-section="Levels"]`;

type Pot = { start: number | null; end: number | null; depth: number | null };
/** A DeepElement as readDeepModel returns it (only the fields the checks read). */
type El = { id: string; cls: string; name: string; pot: Pot; types: string[]; container: string | null; level?: number; elements?: string[];
    features?: string[]; isAbstract?: boolean | null; ownedEnumerations?: string[]; dataType?: { kind: string; id?: string; name?: string; literals?: string[] } | null; value?: string | null };
type Els = Record<string, El>;

/** Ids found while building, per part; a missing one makes the dependent check fail. */
const I: Record<string, string> = {};
const need = (k: string): string => { if (!I[k]) throw new Error(`setup missing: ${k}`); return I[k]; };
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const potIs = (p: Pot | undefined, s: number | null, e: number | null, d: number | null) => !!p && p.start === s && p.end === e && p.depth === d;

// ---------------------------------------------------------------- page helpers

async function waitUntil(page: Page, fn: (arg: any) => boolean, arg: unknown, timeout = WAIT_MS): Promise<boolean> {
    return page.waitForFunction(fn, arg, { timeout }).then(() => true, () => false);
}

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

/** The deep model as readDeepModel reads it, elements keyed by id. */
async function read(page: Page): Promise<Els> {
    return page.evaluate(async (a: string[]) => {
        const r = await import(a[0]);
        const m = r.readDeepModel((window as any).store.getState(), a[1]);
        return Object.fromEntries([...m.elements]);
    }, [RD, need('deep')]);
}

/** The deep model's signature (deepModelSignature): equal before and after means nothing was written. */
async function signature(page: Page): Promise<string> {
    return page.evaluate(async (a: string[]) => (await import(a[0])).deepModelSignature((window as any).store.getState(), a[1]), [RD, need('deep')]);
}

/** Re-reads until pred holds (at most timeout ms); returns the last read and whether it held. */
async function readUntil(page: Page, pred: (els: Els) => boolean, timeout = 20000): Promise<{ els: Els; ok: boolean }> {
    const end = Date.now() + timeout;
    for (;;) {
        const els = await read(page);
        if (pred(els)) return { els, ok: true };
        if (Date.now() > end) return { els, ok: false };
        await page.waitForTimeout(250);
    }
}

const levelNamed = (els: Els, name: string) => Object.values(els).find((e) => e.cls === 'Model' && e.name === name);
const clabjectNamed = (els: Els, name: string) => Object.values(els).find((e) => e.cls === 'Clabject' && e.name === name);

/** Waits until no MLM operation runs. */
async function mlmIdle(page: Page, timeout = 60000): Promise<boolean> {
    return page.evaluate(async (a: { ex: string; ms: number }) => {
        const ex = await import(a.ex);
        const end = Date.now() + a.ms;
        while (ex.isExecuting() && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
        return !ex.isExecuting();
    }, { ex: EX, ms: timeout });
}

// ---------------------------------------------------------------- column helpers

/** The level rows of the Levels section, in display order: their data-name and their text. */
async function levelRows(page: Page): Promise<{ name: string; text: string }[]> {
    return page.evaluate((sel: string) => [...document.querySelectorAll(`${sel} .mlm-levels__level`)]
        .map((e) => ({ name: e.getAttribute('data-name') ?? '', text: (e.textContent ?? '').replace(/\s+/g, ' ').trim() })), LEVELS);
}

/** Clicks the level row named `name` in the Levels section. */
async function pickLevel(page: Page, name: string): Promise<void> {
    await page.locator(`${LEVELS} .mlm-levels__level[data-name="${name}"]`).first().click({ timeout: 10000 });
    await page.waitForTimeout(200);
}

/** The palette heading and the names it offers, or null when no palette is shown. */
async function palette(page: Page): Promise<{ heading: string; names: string[] } | null> {
    return page.evaluate((sel: string) => {
        const p = document.querySelector(`${sel} .mlm-levels__palette`);
        if (!p) return null;
        return {
            heading: (p.querySelector('.mlm-levels__palette-heading')?.textContent ?? '').trim(),
            names: [...p.querySelectorAll('.mlm-levels__type')].map((e) => (e.textContent ?? '').trim()),
        };
    }, LEVELS);
}

const visible = async (page: Page, sel: string): Promise<boolean> => (await page.locator(sel).count()) > 0 && page.locator(sel).first().isVisible();
const textOf = async (page: Page, sel: string): Promise<string> => ((await page.locator(sel).count()) ? ((await page.locator(sel).first().textContent()) ?? '').trim() : '');

// ---------------------------------------------------------------- projects and BC1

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

/** A new MLM project whose deep model id lands in I.deep and O0's id in I.O0. */
async function openProjectWithDeep(page: Page, name: string): Promise<[boolean, string]> {
    for (const k of Object.keys(I)) delete I[k];
    const pid = await newMlmProject(page, name);
    if (!pid) return [false, 'project not created or not opened'];
    I.pid = pid;
    const deep = await page.evaluate(() => {
        const w = window as any;
        const idl = w.store.getState().idlookup;
        const p = idl[w.LProject.getProject().id];
        return (p?.models ?? []).find((m: string) => idl[m]?._state?.mlm?.role === 'deepModel') ?? null;
    });
    if (!deep) return [false, 'no deep model'];
    I.deep = deep;
    const o0 = levelNamed(await read(page), 'O0');
    if (o0) I.O0 = o0.id;
    return [!!I.O0, JSON.stringify({ pid, deep, O0: I.O0 ?? null })];
}

/** BC1 (requirements §1.1) plus Customer (3, 3, 1) with fullName on O0, built through the shell (as s5Instantiate.ts
 *  task158, without SusanStorm). Ids of the named elements land in I. */
async function buildBc1(page: Page): Promise<[boolean, string]> {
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
        const names = ['O0', 'O1', 'O2', 'O3', 'Bicycle', 'Component', 'Customer', 'RacingBike', 'RacingFrame', 'ChallengerA2XL', 'RocketA1XL', 'Bike134123', 'Frame134123',
            'RocketA1XL.weight', 'RocketA1XL.material', 'Frame134123.serialNumber', 'Bicycle.regularSalesPrice'];
        const ids: Record<string, string | null> = Object.fromEntries(names.map((n) => [n, find(n)]));
        const els = [...dm().elements.values()] as any[];
        return {
            failed, ids, FrameMaterial: en, EDouble: EDb, EString: ES, EBoolean: EB,
            counts: { levels: els.filter((e) => e.cls === 'Model').length, clabjects: els.filter((e) => e.cls === 'Clabject').length, attributes: els.filter((e) => e.cls === 'Attribute').length },
        };
    }, { ex: EX, ed: ED, rd: RD, deep: need('deep') });
    Object.assign(I, Object.fromEntries(Object.entries(built.ids).filter(([, v]) => !!v)));
    for (const k of ['FrameMaterial', 'EDouble', 'EString', 'EBoolean'] as const) if (built[k]) I[k] = built[k] as string;
    await mlmIdle(page);
    await page.waitForTimeout(1500);
    const ok = built.failed.length === 0 && built.counts.levels === 4 && built.counts.clabjects === 9 && built.counts.attributes === 26;
    return [ok, JSON.stringify({ failed: built.failed, counts: built.counts })];
}

// ---------------------------------------------------------------- Task 20: column and Levels section

/** The FR-11.1 predicate: the level rows read exactly O0..O3 with these potencies, in this order. */
const bc1Levels = (rows: { name: string; text: string }[]) => eq(rows.map((r) => r.text), ['O0 1-1-3', 'O1 1-1-2', 'O2 1-1-1', 'O3 1-1-0']);
/** The FR-6.7 predicate: the palette offers exactly these names (in any order). */
const offersExactly = (names: string[] | undefined, want: string[]) => !!names && eq([...names].sort(), [...want].sort());

async function task20(page: Page): Promise<void> {
    control('negative control (P12): the FR-11.1 level-list predicate accepts O1 before O0',
        bc1Levels([{ name: 'O1', text: 'O1 1-1-2' }, { name: 'O0', text: 'O0 1-1-3' }, { name: 'O2', text: 'O2 1-1-1' }, { name: 'O3', text: 'O3 1-1-0' }]));
    control('negative control (P12): the FR-6.7 palette predicate accepts RacingBike, RacingFrame, Bicycle for "exactly RacingBike, RacingFrame"',
        offersExactly(['RacingBike', 'RacingFrame', 'Bicycle'], ['RacingBike', 'RacingFrame']));

    // Part A: a new MLM project with O0 only.
    if (!(await step('T20 setup A: a new MLM project opens in the MLM tab with O0', () => openProjectWithDeep(page, `S6_T20A_${Date.now()}`)))) return;

    await step('T20 FR-2.4 Levels lists O0; select O0, "+ level": O1 appears directly below O0 in the list, and the store has a level O1 typed by O0', async () => {
        const before = await levelRows(page);
        await pickLevel(page, 'O0');
        await page.locator(`${LEVELS} button.mlm-levels__add-level`).first().click({ timeout: 10000 });
        await mlmIdle(page);
        const listed = await waitUntil(page, (sel: string) => [...document.querySelectorAll(`${sel} .mlm-levels__level`)].map((e) => e.getAttribute('data-name')).join(',') === 'O0,O1', LEVELS, 20000);
        const { els } = await readUntil(page, (x) => !!levelNamed(x, 'O1'));
        const o1 = levelNamed(els, 'O1');
        if (o1) I.O1 = o1.id;
        return [listed && eq(before.map((r) => r.name), ['O0']) && !!o1 && eq(o1.types, [need('O0')]), JSON.stringify({ before, after: await levelRows(page), o1: o1 ? { types: o1.types, level: o1.level } : null })];
    });

    await step('T20 FR-3 "+ untyped clabject" with O0 selected: name Thing, potency 1 1 2 -> a clabject Thing on O0 with no types, potency (1, 1, 2), not abstract', async () => {
        await pickLevel(page, 'O0');
        await page.locator(`${LEVELS} button.mlm-levels__add-untyped`).first().click({ timeout: 10000 });
        const form = `${LEVELS} .mlm-levels__untyped-form`;
        await page.locator(`${form} input.mlm-levels__untyped-name`).fill('Thing');
        await page.locator(`${form} .mlm-potency input[data-part="start"]`).fill('1');
        await page.locator(`${form} .mlm-potency input[data-part="end"]`).fill('1');
        await page.locator(`${form} .mlm-potency input[data-part="depth"]`).fill('2');
        await page.locator(`${form} button.mlm-levels__untyped-create`).click();
        await mlmIdle(page);
        const { els, ok } = await readUntil(page, (x) => !!clabjectNamed(x, 'Thing'));
        const t = clabjectNamed(els, 'Thing');
        return [ok && !!t && t.container === need('O0') && t.types.length === 0 && potIs(t.pot, 1, 1, 2) && t.isAbstract === false, JSON.stringify(t ?? null)];
    });

    await step('T20 FR-4.5 "+ enumeration" with O0 selected: name Colour, literals "red, green" -> an enumeration Colour with literals [red, green] owned by O0', async () => {
        await pickLevel(page, 'O0');
        await page.locator(`${LEVELS} button.mlm-levels__add-enum`).first().click({ timeout: 10000 });
        const form = `${LEVELS} .mlm-levels__enum-form`;
        await page.locator(`${form} input.mlm-levels__enum-name`).fill('Colour');
        await page.locator(`${form} input.mlm-levels__enum-literals`).fill('red, green');
        await page.locator(`${form} button.mlm-levels__enum-create`).click();
        await mlmIdle(page);
        const ok = await waitUntil(page, (a: { rd: string; deep: string; o0: string }) => {
            const w = window as any;
            const st = w.store.getState();
            const idl = st.idlookup;
            const m = w.__s6rd?.readDeepModel?.(st, a.deep);
            if (!m) { import(a.rd).then((x) => { w.__s6rd = x; }); return false; }
            const owned = (m.elements.get(a.o0)?.ownedEnumerations ?? []) as string[];
            return owned.some((x) => idl[x]?.name === 'Colour' && JSON.stringify((idl[x].literals ?? []).map((l: string) => idl[l]?.name)) === '["red","green"]');
        }, { rd: RD, deep: need('deep'), o0: need('O0') }, 20000);
        return [ok, `message: ${await textOf(page, `${LEVELS} .mlm-levels__message`)}`];
    });

    await step('T20 R-TYP-5 "+ untyped clabject" is offered with O0 selected and not with O1 selected', async () => {
        await pickLevel(page, 'O0');
        const onTop = await visible(page, `${LEVELS} button.mlm-levels__add-untyped`);
        await pickLevel(page, 'O1');
        const onO1 = await visible(page, `${LEVELS} button.mlm-levels__add-untyped`);
        return [onTop && !onO1, JSON.stringify({ onTop, onO1 })];
    });

    await step('T20 each section (Levels, Selection, Problems) collapses and expands on a click on its title', async () => {
        const out: Record<string, unknown> = {};
        for (const s of ['Levels', 'Selection', 'Problems']) {
            const sel = `${COL} details[data-section="${s}"]`;
            if (!(await page.locator(sel).count())) { out[s] = 'missing'; continue; }
            const open0 = await page.locator(sel).first().evaluate((e) => (e as HTMLDetailsElement).open);
            await page.locator(`${sel} > summary`).first().click();
            const open1 = await page.locator(sel).first().evaluate((e) => (e as HTMLDetailsElement).open);
            await page.locator(`${sel} > summary`).first().click();
            const open2 = await page.locator(sel).first().evaluate((e) => (e as HTMLDetailsElement).open);
            out[s] = open0 === true && open1 === false && open2 === true;
        }
        return [Object.values(out).every((v) => v === true), JSON.stringify(out)];
    });

    // Part B: BC1 plus Customer.
    if (!(await step('T20 setup B: a new MLM project with BC1 plus Customer (3, 3, 1) built through the shell', async () => {
        const [ok, d] = await openProjectWithDeep(page, `S6_T20B_${Date.now()}`);
        if (!ok) return [false, d];
        return buildBc1(page);
    }))) return;

    await step('T20 FR-11.1 BC1 open: the Levels section lists O0 1-1-3, O1 1-1-2, O2 1-1-1, O3 1-1-0, in this order', async () => {
        const ok = await waitUntil(page, (sel: string) => document.querySelectorAll(`${sel} .mlm-levels__level`).length === 4, LEVELS, 20000);
        const rows = await levelRows(page);
        return [ok && bc1Levels(rows), JSON.stringify(rows)];
    });

    await step('T20 FR-2.2 select O3 (d = 0), "+ level": the planner\'s refusal text is shown and the deep model is unchanged', async () => {
        await pickLevel(page, 'O3');
        const before = await signature(page);
        await page.locator(`${LEVELS} button.mlm-levels__add-level`).first().click({ timeout: 10000 });
        await mlmIdle(page);
        const want = "'O3' has depth 0, so no level can be added below it (R-INST-6, R-POT-2)";
        const shown = await waitUntil(page, (a: { sel: string; want: string }) => (document.querySelector(`${a.sel} .mlm-levels__message`)?.textContent ?? '').includes(a.want), { sel: LEVELS, want }, 10000);
        await page.waitForTimeout(1000);
        const after = await signature(page);
        return [shown && before === after, JSON.stringify({ message: await textOf(page, `${LEVELS} .mlm-levels__message`), unchanged: before === after })];
    });

    await step('T20 FR-6.7 select O2: the palette "Create on O2" offers exactly RacingBike and RacingFrame', async () => {
        await pickLevel(page, 'O2');
        const p = await palette(page);
        return [!!p && p.heading === 'Create on O2' && offersExactly(p.names, ['RacingBike', 'RacingFrame']), JSON.stringify(p)];
    });

    await step('T20 FR-6.7 select O3: the palette "Create on O3" offers exactly ChallengerA2XL, Customer and RocketA1XL', async () => {
        await pickLevel(page, 'O3');
        const p = await palette(page);
        return [!!p && p.heading === 'Create on O3' && offersExactly(p.names, ['ChallengerA2XL', 'Customer', 'RocketA1XL']), JSON.stringify(p)];
    });

    await step('T20 R-TYP-5 BC1: "+ untyped clabject" is offered on O0 only (not on O1, O2, O3)', async () => {
        const out: Record<string, boolean> = {};
        for (const n of ['O0', 'O1', 'O2', 'O3']) {
            await pickLevel(page, n);
            out[n] = await visible(page, `${LEVELS} button.mlm-levels__add-untyped`);
        }
        return [eq(out, { O0: true, O1: false, O2: false, O3: false }), JSON.stringify(out)];
    });
}

// ---------------------------------------------------------------- main

async function main(): Promise<number> {
    const only = process.env.S6_ONLY ? process.env.S6_ONLY.split(',').map((x) => x.trim()) : null;
    const parts: [string, (p: Page) => Promise<void>][] = [['20', task20]];
    const { browser, page } = await launch();
    try {
        for (const [name, run] of parts) {
            if (only && !only.includes(name)) continue;
            try {
                await run(page);
            } catch (e) {
                check(`s6Panel ran to the end (${name} part)`, false, e instanceof Error ? e.stack ?? e.message : String(e));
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
