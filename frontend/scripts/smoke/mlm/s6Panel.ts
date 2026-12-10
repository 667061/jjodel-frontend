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
 * controls_broken=0`, exit 0. S6_ONLY=20,21,22 runs only those parts; S6_MATCH=<regex> only the matching steps.
 *
 *   PROBE_URL=http://localhost:3075 MLM_BROWSER=msedge \
 *     node --disable-warning=ExperimentalWarning --experimental-strip-types scripts/smoke/mlm/s6Panel.ts
 */
import type { Page } from '@playwright/test';
import { URL, WAIT_MS, check, clickPane, control, launch, summary } from './lib.ts';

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

/** S6_MATCH=<regex> runs only the steps whose label matches it, plus every setup step (a debugging aid; the gate
 *  runs without it). */
const MATCH = process.env.S6_MATCH ? new RegExp(process.env.S6_MATCH) : null;

async function step(label: string, body: () => Promise<[boolean, string]>): Promise<boolean> {
    if (MATCH && !/ setup/.test(label) && !MATCH.test(label)) return true;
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

    await step('T20 review F13: Enter in the name of "+ untyped clabject" creates Thing2; Enter in the name of "+ enumeration" creates Shade', async () => {
        await pickLevel(page, 'O0');
        if (!(await page.locator(`${LEVELS} .mlm-levels__untyped-form`).count())) await page.locator(`${LEVELS} button.mlm-levels__add-untyped`).first().click({ timeout: 10000 });
        await page.locator(`${LEVELS} .mlm-levels__untyped-form input.mlm-levels__untyped-name`).fill('Thing2');
        await page.locator(`${LEVELS} .mlm-levels__untyped-form input.mlm-levels__untyped-name`).press('Enter');
        await mlmIdle(page);
        const thing = await readUntil(page, (x) => !!clabjectNamed(x, 'Thing2'), 5000);
        await page.locator(`${LEVELS} button.mlm-levels__add-enum`).first().click({ timeout: 10000 });
        await page.locator(`${LEVELS} .mlm-levels__enum-form input.mlm-levels__enum-name`).fill('Shade');
        await page.locator(`${LEVELS} .mlm-levels__enum-form input.mlm-levels__enum-literals`).fill('dark, light');
        await page.locator(`${LEVELS} .mlm-levels__enum-form input.mlm-levels__enum-name`).press('Enter');
        await mlmIdle(page);
        const shade = await waitUntil(page, () => Object.values((window as any).store.getState().idlookup as Record<string, any>).some((x) => x?.className === 'DEnumerator' && x.name === 'Shade'), undefined, 5000);
        return [thing.ok && shade, JSON.stringify({ thing2: thing.ok, shade })];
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

    await step('T20 review F1: clickPane (lib.ts) in a tab without an MLM column returns within 3 s (no wait for a missing column)', async () => {
        // The column's class is taken off for the call, so to clickPane the active tab looks like a two-level tab.
        await page.evaluate((sel: string) => document.querySelector(sel)?.classList.replace('mlm-column', 'mlm-column-off'), COL);
        const t0 = Date.now();
        const err = await clickPane(page).then(() => null, (e: unknown) => String(e));
        const ms = Date.now() - t0;
        await page.evaluate(() => document.querySelector('.dock-tabpane-active .mlm-column-off')?.classList.replace('mlm-column-off', 'mlm-column'));
        return [err === null && ms < 3000, JSON.stringify({ ms, err })];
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

// ---------------------------------------------------------------- canvas helpers (as s5Instantiate.ts, Task 19)

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const SEL = `${COL} [data-section="Selection"]`;

/** The node selector of an element (its DVertex's data-id), or one that matches nothing. */
async function nodeOf(page: Page, elementId: string): Promise<string> {
    const vid = await page.evaluate((a: string[]) => {
        const idl = (window as any).store.getState().idlookup as Record<string, any>;
        const ids = [...document.querySelectorAll(`${a[0]} .react-flow__node`)].map((e) => e.getAttribute('data-id') ?? '');
        return ids.find((x) => idl[x]?.className === 'DVertex' && idl[x].model === a[1]) ?? null;
    }, [TAB, elementId]);
    return `${TAB} .react-flow__node[data-id="${vid ?? 'no-node-for-' + elementId}"]`;
}

/** Escape, and a click on the column's empty bottom-left corner when a context menu is still open. */
async function closeMenus(page: Page): Promise<void> {
    await page.keyboard.press('Escape');
    if (await page.locator('.context-menu').count()) {
        const col = await page.locator(COL).first().boundingBox();
        if (col) await page.mouse.click(col.x + 4, col.y + col.height - 4);
    }
    await waitUntil(page, () => !document.querySelector('.context-menu'), undefined, 3000);
}

/** The toolbar's Auto layout (a DOM click), so that nodes no longer overlap. */
async function relayout(page: Page): Promise<void> {
    await closeMenus(page);
    const ok = await page.evaluate((tab: string) => {
        const b = document.querySelector(`${tab} button[title="Auto layout"]`) as HTMLButtonElement | null;
        if (!b) return false;
        b.click();
        return true;
    }, TAB);
    if (ok) await page.waitForTimeout(2500);
}

async function hits(page: Page, sel: string, x: number, y: number): Promise<boolean> {
    return page.evaluate((a: { sel: string; x: number; y: number }) => !!document.elementFromPoint(a.x, a.y)?.closest(a.sel), { sel, x, y });
}

/** Pans the canvas with drags on empty pane spots until (x, y) is near the pane's centre; returns the new point. */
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

/** A point of the node's box that hits the node, panning first if it does not. */
async function nodePoint(page: Page, id: string, where: (b: { x: number; y: number; width: number; height: number }) => { x: number; y: number }): Promise<{ sel: string; x: number; y: number }> {
    const sel = await nodeOf(page, id);
    if (!(await page.locator(sel).count())) throw new Error(`setup missing: no node for ${id}`);
    let b = await page.locator(sel).first().boundingBox();
    if (!b) throw new Error(`no node box for ${id}`);
    let pt = where(b);
    if (await hits(page, sel, pt.x, pt.y)) return { sel, ...pt };
    await panTo(page, pt.x, pt.y);
    b = await page.locator(sel).first().boundingBox();
    if (!b) throw new Error(`no node box for ${id}`);
    pt = where(b);
    if (!(await hits(page, sel, pt.x, pt.y))) throw new Error(`setup missing: the node of ${id} cannot be hit even after panning`);
    return { sel, ...pt };
}

/** Selects a node with a real click near its bottom edge. */
async function pickNode(page: Page, id: string): Promise<void> {
    if (await page.locator('.context-menu .context-menu__item').count()) await closeMenus(page);
    const pt = await nodePoint(page, id, (b) => ({ x: b.x + b.width / 2, y: b.y + b.height - 6 }));
    await page.mouse.click(pt.x, pt.y);
    await page.waitForTimeout(400);
}

/** Opens the node's context menu (right click near its header) and returns the item labels with their disabled state. */
async function nodeMenu(page: Page, id: string): Promise<{ label: string; disabled: boolean }[]> {
    await closeMenus(page);
    const pt = await nodePoint(page, id, (b) => ({ x: b.x + 12, y: b.y + 8 }));
    await page.mouse.click(pt.x, pt.y, { button: 'right' });
    await waitUntil(page, () => document.querySelectorAll('.context-menu .context-menu__item').length > 0, undefined, 5000);
    return page.evaluate(() => [...document.querySelectorAll('.context-menu .context-menu__item')].map((e) => ({
        label: (e.textContent || '').trim(),
        disabled: (e as HTMLButtonElement).disabled === true || e.getAttribute('aria-disabled') === 'true' || e.classList.contains('disabled') || e.classList.contains('context-menu__item--disabled'),
    })).filter((x) => x.label));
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

/** The undo-arming flags: statehistory.globalcanundostate and U.userHasInteracted. */
async function undoFlags(page: Page): Promise<{ globalcanundostate: boolean; userHasInteracted: boolean }> {
    return page.evaluate(async () => {
        const st: any = await import('/src/redux/store.tsx');
        const u: any = await import('/src/common/U.tsx');
        return { globalcanundostate: st.statehistory?.globalcanundostate === true, userHasInteracted: (u.U ?? u.default)?.userHasInteracted === true };
    });
}

/** The current user's undo history length. */
async function historyLength(page: Page): Promise<number> {
    return page.evaluate(async () => {
        const st: any = await import('/src/redux/store.tsx');
        const j: any = await import('/src/joiner/index.ts');
        return st.statehistory?.[j.DUser?.current]?.undoable?.length ?? -1;
    });
}

/** The records runChecker gives on the current deep model (rule, element name path, message). */
async function records(page: Page): Promise<{ rule: string; element: string; message: string }[]> {
    return page.evaluate(async (a: string[]) => {
        const rd = await import(a[0]);
        const ck = await import('/src/model/mlm/checker/runChecker.ts');
        const m = rd.readDeepModel((window as any).store.getState(), a[1]);
        return ck.runChecker(m).records.map((r: any) => ({ rule: r.rule, element: r.element, message: r.message }));
    }, [RD, need('deep')]);
}

// ---------------------------------------------------------------- Task 21: Selection section, forms, potency bound

/** The Selection section as the user sees it. */
async function inspector(page: Page): Promise<{ header: string; pot: string[]; potText: string; refusal: string; fields: { name: string; label: string }[] }> {
    return page.evaluate((sel: string) => {
        const root = document.querySelector(sel);
        const t = (e: Element | null | undefined) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
        return {
            header: t(root?.querySelector('.mlm-selection__header')),
            pot: [...(root?.querySelectorAll('.mlm-selection__potency input[data-part]') ?? [])].map((e) => (e as HTMLInputElement).value),
            potText: t(root?.querySelector('.mlm-selection__potency .mlm-potency__text')),
            refusal: t(root?.querySelector('.mlm-selection__potency .mlm-potency__refusal')),
            fields: [...(root?.querySelectorAll('.mlm-field') ?? [])].map((e) => ({ name: e.getAttribute('data-name') ?? '', label: t(e.querySelector('.mlm-field__label')) })),
        };
    }, SEL);
}

/** Selects a clabject with a real click on its node and waits until the Selection section shows it. */
async function selectClabject(page: Page, name: string): Promise<boolean> {
    await pickNode(page, need(name));
    return waitUntil(page, (a: { sel: string; name: string }) => {
        const h = (document.querySelector(`${a.sel} .mlm-selection__header`)?.textContent ?? '').trim();
        return h === a.name || h.startsWith(`${a.name} :`);
    }, { sel: SEL, name }, 10000);
}

/** Types into the clabject's potency inputs and commits with Enter. */
async function typePotency(page: Page, s: string, e: string, d: string): Promise<void> {
    const base = `${SEL} .mlm-selection__potency`;
    await page.locator(`${base} input[data-part="start"]`).fill(s);
    await page.locator(`${base} input[data-part="end"]`).fill(e);
    await page.locator(`${base} input[data-part="depth"]`).fill(d);
    await page.locator(`${base} input[data-part="depth"]`).press('Enter');
    await page.waitForTimeout(600);
}

/** The value editor of a field row of the Selection section. */
const valueOf = (name: string) => `${SEL} .mlm-field[data-name="${name}"] .mlm-value`;

async function task21(page: Page): Promise<void> {
    if (!(await step('T21 setup: a new MLM project with BC1 plus Customer built through the shell; Auto layout', async () => {
        const [ok, d] = await openProjectWithDeep(page, `S6_T21_${Date.now()}`);
        if (!ok) return [false, d];
        const r = await buildBc1(page);
        await relayout(page);
        return r;
    }))) return;

    await step('T21 select RocketA1XL on the canvas: header "RocketA1XL : RacingFrame", potency inputs 1 1 1 and text 1-1-1, six fields with their data types', async () => {
        const shown = await selectClabject(page, 'RocketA1XL');
        const v = await inspector(page);
        const want = ['weight : EDouble', 'serialNumber : EString', 'topTubeLength : EDouble', 'downTubeLength : EDouble', 'seatTubeLength : EDouble', 'material : FrameMaterial'];
        const labels = v.fields.map((f) => f.label);
        const ok = shown && v.header === 'RocketA1XL : RacingFrame' && eq(v.pot, ['1', '1', '1']) && v.potText === '1-1-1'
            && labels.length === 6 && want.every((w, i) => labels[i]?.startsWith(w));
        return [ok, JSON.stringify(v)];
    });

    await step('T21 review F12: no element inside the MLM column\'s sections carries an inline colour (they use Bootstrap\'s text-muted, text-danger, text-warning-emphasis, border and border-top)', async () => {
        const found = await page.evaluate((sel: string) => [...document.querySelectorAll(`${sel} .mlm-column__scroll *`)]
            .map((e) => { const s = (e as HTMLElement).style; return s && [s.color, s.borderColor, s.borderTopColor, s.backgroundColor, s.background].some((x) => !!x) ? `${e.className}: ${s.cssText}` : null; })
            .filter((x): x is string => !!x), COL);
        return [found.length === 0, JSON.stringify({ n: found.length, first: found.slice(0, 4) })];
    });

    await step('T21 FR-7.1 type 920.0 in weight and press Enter: "920.0" is stored', async () => {
        await page.locator(valueOf('weight')).fill('920.0');
        await page.locator(valueOf('weight')).press('Enter');
        const { els, ok } = await readUntil(page, (x) => x[need('RocketA1XL.weight')]?.value === '920.0', 10000);
        return [ok, JSON.stringify({ value: els[need('RocketA1XL.weight')]?.value ?? null })];
    });

    await step('T21 review F6: weight stored as " 920.0" (through the shell); focusing and leaving its input without typing writes nothing, so " 920.0" stays', async () => {
        const w = need('RocketA1XL.weight');
        await page.evaluate(async (a: string[]) => (await import(a[0])).setValue(a[1], ' 920.0'), [ED, w]);
        const set = await readUntil(page, (x) => x[w]?.value === ' 920.0', 10000);
        const shown = await waitUntil(page, (sel: string) => (document.querySelector(sel) as HTMLInputElement | null)?.value === ' 920.0', valueOf('weight'), 5000);
        await page.locator(valueOf('weight')).first().focus();
        await page.locator(valueOf('weight')).first().blur();
        await page.waitForTimeout(1000);
        const after = (await read(page))[w]?.value ?? null;
        await page.evaluate(async (a: string[]) => (await import(a[0])).setValue(a[1], '920.0'), [ED, w]);
        await readUntil(page, (x) => x[w]?.value === '920.0', 10000);
        return [set.ok && shown && after === ' 920.0', JSON.stringify({ set: set.ok, shown, after })];
    });

    await step('T21 Review Focus 4 typing " 700.5 " in topTubeLength (blur) stores "700.5"; clearing it stores no value (null)', async () => {
        const tube = () => read(page).then((x) => Object.values(x).find((e) => e.container === need('RocketA1XL') && e.name === 'topTubeLength'));
        await page.locator(valueOf('topTubeLength')).fill(' 700.5 ');
        await page.locator(valueOf('topTubeLength')).blur();
        let t = await tube();
        for (let i = 0; i < 20 && t?.value !== '700.5'; i++) { await page.waitForTimeout(250); t = await tube(); }
        const trimmed = t?.value ?? null;
        await page.locator(valueOf('topTubeLength')).fill('');
        await page.locator(valueOf('topTubeLength')).press('Enter');
        t = await tube();
        for (let i = 0; i < 20 && t?.value != null; i++) { await page.waitForTimeout(250); t = await tube(); }
        return [trimmed === '700.5' && t?.value === null, JSON.stringify({ trimmed, cleared: t?.value })];
    });

    await step('T21 FR-7.3 material is a select of exactly steel, aluminum, carbon (plus the empty choice), no free text; choosing carbon stores "carbon" and its WF-12 record leaves the Problems list (review F8)', async () => {
        const rec = `${COL} [data-section="Problems"] .mlm-problems__record[data-rule="WF-12"][data-element="${need('RocketA1XL.material')}"]`;
        const listed = await waitUntil(page, (sel: string) => !!document.querySelector(sel), rec, 5000);
        const info = await page.locator(valueOf('material')).evaluate((e) => ({
            tag: e.tagName, options: [...((e as HTMLSelectElement).options ?? [])].map((o) => o.value),
        }));
        await page.locator(valueOf('material')).selectOption('carbon');
        const { els, ok } = await readUntil(page, (x) => x[need('RocketA1XL.material')]?.value === 'carbon', 10000);
        const gone = await waitUntil(page, (sel: string) => !document.querySelector(sel), rec, 5000);
        return [info.tag === 'SELECT' && eq(info.options, ['', 'steel', 'aluminum', 'carbon']) && ok && listed && gone,
            JSON.stringify({ info, value: els[need('RocketA1XL.material')]?.value ?? null, listed, gone })];
    });

    await step('T21 FR-5.4 E2E: RocketA1XL potency 1 1 2 is refused with WF-10\'s text and the stored triple stays (1, 1, 1); 1 1 0 is stored; then 1 1 1 is stored', async () => {
        await selectClabject(page, 'RocketA1XL');
        const rocket = need('RocketA1XL');
        await typePotency(page, '1', '1', '2');
        const want = "'RocketA1XL' has potency 1-1-2, more than its type 'RacingFrame' allows (1-1-1).";
        const shown = await waitUntil(page, (a: { sel: string; want: string }) => (document.querySelector(`${a.sel} .mlm-selection__potency .mlm-potency__refusal`)?.textContent ?? '').includes(a.want), { sel: SEL, want }, 5000);
        await page.waitForTimeout(800);
        const kept = (await read(page))[rocket]?.pot;
        const afterRefusal = await inspector(page);
        await typePotency(page, '1', '1', '0');
        const low = await readUntil(page, (x) => potIs(x[rocket]?.pot, 1, 1, 0), 10000);
        await typePotency(page, '1', '1', '1');
        const back = await readUntil(page, (x) => potIs(x[rocket]?.pot, 1, 1, 1), 10000);
        return [shown && potIs(kept, 1, 1, 1) && eq(afterRefusal.pot, ['1', '1', '1']) && low.ok && back.ok,
            JSON.stringify({ shown, refusal: afterRefusal.refusal, kept, inputs: afterRefusal.pot, low: low.els[rocket]?.pot, back: back.els[rocket]?.pot })];
    });

    await step('T21 FR-5.1 E2E: RacingBike potency 2 1 1 is stored (a WF-9 triple is not refused)', async () => {
        await selectClabject(page, 'RacingBike');
        await typePotency(page, '2', '1', '1');
        const { els, ok } = await readUntil(page, (x) => potIs(x[need('RacingBike')]?.pot, 2, 1, 1), 10000);
        const v = await inspector(page);
        // Restore, so the rest of the part works on BC1's potency.
        await typePotency(page, '1', '1', '2');
        await readUntil(page, (x) => potIs(x[need('RacingBike')]?.pot, 1, 1, 2), 10000);
        return [ok && v.refusal === '', JSON.stringify({ pot: els[need('RacingBike')]?.pot, refusal: v.refusal })];
    });

    await step('T21 EBoolean value: ChallengerA2XL.forTallCyclists is a select of exactly (empty), true, false; choosing false stores "false"', async () => {
        await selectClabject(page, 'ChallengerA2XL');
        const info = await page.locator(valueOf('forTallCyclists')).evaluate((e) => ({ tag: e.tagName, options: [...((e as HTMLSelectElement).options ?? [])].map((o) => o.value) }));
        await page.locator(valueOf('forTallCyclists')).selectOption('false');
        const { els, ok } = await readUntil(page, (x) => Object.values(x).some((e) => e.container === need('ChallengerA2XL') && e.name === 'forTallCyclists' && e.value === 'false'), 10000);
        return [info.tag === 'SELECT' && eq(info.options, ['', 'true', 'false']) && ok, JSON.stringify({ info, ok, n: Object.keys(els).length })];
    });

    await step('T21 FR-6.8 E2E: "Instantiate…" in the Selection section of Customer offers O3 as its only target level', async () => {
        await selectClabject(page, 'Customer');
        await page.locator(`${SEL} button.mlm-selection__instantiate`).click({ timeout: 10000 });
        const targets = await page.locator(`${SEL} .mlm-instantiate select.mlm-instantiate__target option`).allTextContents();
        return [eq(targets.map((x) => x.trim()), ['O3']), JSON.stringify(targets)];
    });

    await step('T21 FR-6.5 E2E: Instantiate… on RocketA1XL offers only O3; name Frame134123b, value left empty -> Frame134123b with one slot serialNumber and no value, exactly one WF-12 on it; after a pane click, one Ctrl+Z removes both and nothing else (review F7: the earlier forTallCyclists = "false" stays, the undo history shrinks by exactly one)', async () => {
        await selectClabject(page, 'RocketA1XL');
        await clickPane(page);
        await selectClabject(page, 'RocketA1XL');
        await page.locator(`${SEL} button.mlm-selection__instantiate`).click({ timeout: 10000 });
        const form = `${SEL} .mlm-instantiate`;
        const targets = (await page.locator(`${form} select.mlm-instantiate__target option`).allTextContents()).map((x) => x.trim());
        await page.locator(`${form} input.mlm-instantiate__name`).fill('Frame134123b');
        const h0 = await historyLength(page);
        await page.locator(`${form} button.mlm-instantiate__submit`).click();
        await mlmIdle(page);
        const made = await readUntil(page, (x) => !!clabjectNamed(x, 'Frame134123b'), 20000);
        const fb = clabjectNamed(made.els, 'Frame134123b');
        const slots = (fb?.features ?? []).map((f) => made.els[f]).filter(Boolean);
        const recs = (await records(page)).filter((r) => r.rule === 'WF-12' && slots.some((s) => s.id === r.element));
        const ids = fb ? [fb.id, ...(fb.features ?? [])] : [];
        await page.waitForTimeout(800);
        const h1 = await historyLength(page);
        await clickPane(page);
        await page.keyboard.press(`${MOD}+z`);
        const goneOk = ids.length > 0 && await waitUntil(page, (xs: string[]) => xs.every((x) => !(window as any).store.getState().idlookup[x]), ids, 20000);
        await page.waitForTimeout(800);
        const h2 = await historyLength(page);
        const tall = Object.values(await read(page)).find((e) => e.container === need('ChallengerA2XL') && e.name === 'forTallCyclists')?.value ?? null;
        const ok = h2 === h1 - 1 && tall === 'false' && eq(targets, ['O3']) && !!fb && fb.container === need('O3') && eq(fb.types, [need('RocketA1XL')]) && slots.length === 1
            && slots[0].name === 'serialNumber' && slots[0].value === null && recs.length === 1 && goneOk;
        return [ok, JSON.stringify({ targets, fb: fb ? { container: fb.container, types: fb.types } : null, slots: slots.map((s) => [s.name, s.value]), wf12: recs.length, hist: `${h0} -> ${h1} -> ${h2}`, goneOk, forTallCyclists: tall })];
    });

    await step('T21 FR-6.6 E2E: Instantiate… on RocketA1XL, O3, name Frame134123c, serialNumber "s134123" -> the slot holds it and Frame134123c has no record', async () => {
        await selectClabject(page, 'RocketA1XL');
        await page.locator(`${SEL} button.mlm-selection__instantiate`).click({ timeout: 10000 });
        const form = `${SEL} .mlm-instantiate`;
        await page.locator(`${form} input.mlm-instantiate__name`).fill('Frame134123c');
        await page.locator(`${form} .mlm-instantiate__value[data-field="serialNumber"]`).fill('s134123');
        await page.locator(`${form} button.mlm-instantiate__submit`).click();
        await mlmIdle(page);
        const made = await readUntil(page, (x) => !!clabjectNamed(x, 'Frame134123c'), 20000);
        const fc = clabjectNamed(made.els, 'Frame134123c');
        const slots = (fc?.features ?? []).map((f) => made.els[f]).filter(Boolean);
        const mine = new Set([fc?.id, ...(fc?.features ?? [])]);
        const recs = (await records(page)).filter((r) => mine.has(r.element));
        return [!!fc && slots.length === 1 && slots[0].value === 's134123' && recs.length === 0, JSON.stringify({ slots: slots.map((s) => [s.name, s.value]), recs })];
    });

    await step('T21 palette: select O2 in Levels and click RacingFrame -> the Instantiate form opens for RacingFrame with O2 preset', async () => {
        await pickLevel(page, 'O2');
        await page.locator(`${LEVELS} .mlm-levels__type`, { hasText: 'RacingFrame' }).first().click({ timeout: 10000 });
        const ok = await waitUntil(page, (sel: string) => !!document.querySelector(`${sel} .mlm-instantiate`), SEL, 10000);
        const title = await textOf(page, `${SEL} .mlm-instantiate .mlm-instantiate__title`);
        const target = await page.locator(`${SEL} .mlm-instantiate select.mlm-instantiate__target`).evaluate((e) => (e as HTMLSelectElement).selectedOptions[0]?.textContent?.trim() ?? '').catch(() => '');
        return [ok && title === 'Instantiate RacingFrame' && target === 'O2', JSON.stringify({ ok, title, target })];
    });

    await step('T21 review F9 FR-6.8 E2E: palette of O3, Customer, name SusanStorm, fullName "Susan Storm", Instantiate -> SusanStorm on O3 typed by Customer, potency (1, 1, 0), one slot fullName typed by Customer.fullName holding "Susan Storm"', async () => {
        await pickLevel(page, 'O3');
        await page.locator(`${LEVELS} .mlm-levels__type`, { hasText: 'Customer' }).first().click({ timeout: 10000 });
        const form = `${SEL} .mlm-instantiate`;
        const opened = await waitUntil(page, (sel: string) => (document.querySelector(`${sel} .mlm-instantiate__title`)?.textContent ?? '').trim() === 'Instantiate Customer', form, 10000);
        await page.locator(`${form} input.mlm-instantiate__name`).fill('SusanStorm');
        await page.locator(`${form} .mlm-instantiate__value[data-field="fullName"]`).fill('Susan Storm');
        await page.locator(`${form} button.mlm-instantiate__submit`).click();
        await mlmIdle(page);
        const { els, ok } = await readUntil(page, (x) => !!clabjectNamed(x, 'SusanStorm'), 20000);
        const s = clabjectNamed(els, 'SusanStorm');
        const slots = (s?.features ?? []).map((f) => els[f]).filter(Boolean);
        const fullNameType = Object.values(els).find((e) => e.container === need('Customer') && e.name === 'fullName')?.id ?? null;
        const good = opened && ok && !!s && s.container === need('O3') && eq(s.types, [need('Customer')]) && potIs(s.pot, 1, 1, 0)
            && slots.length === 1 && slots[0].name === 'fullName' && eq(slots[0].types, [fullNameType]) && slots[0].value === 'Susan Storm';
        return [good, JSON.stringify({ opened, s: s ? { container: s.container, types: s.types, pot: s.pot } : null, slots: slots.map((x) => ({ name: x.name, types: x.types, value: x.value ?? null })), fullNameType })];
    });

    await step('T21 node menu: "Instantiate…" on RocketA1XL opens the column\'s Instantiate form for RocketA1XL; "Add attribute…" opens the "+ attribute" form', async () => {
        const items = await nodeMenu(page, need('RocketA1XL'));
        await menuChoose(page, 'Instantiate…');
        const inst = await waitUntil(page, (sel: string) => (document.querySelector(`${sel} .mlm-instantiate .mlm-instantiate__title`)?.textContent ?? '').trim() === 'Instantiate RocketA1XL', SEL, 10000);
        const header = (await inspector(page)).header;
        await nodeMenu(page, need('RocketA1XL'));
        await menuChoose(page, 'Add attribute…');
        const add = await waitUntil(page, (sel: string) => !!document.querySelector(`${sel} .mlm-add-attribute`), SEL, 10000);
        return [inst && add && header === 'RocketA1XL : RacingFrame', JSON.stringify({ items: items.map((i) => i.label), inst, add, header })];
    });

    await step('T21 FR-4.4 E2E: "+ attribute" on RocketA1XL offers the primitives plus FrameMaterial as data types; name weight, EDouble -> a second weight is created', async () => {
        await selectClabject(page, 'RocketA1XL');
        if (!(await page.locator(`${SEL} .mlm-add-attribute`).count())) await page.locator(`${SEL} button.mlm-selection__add-attribute`).click({ timeout: 10000 });
        const form = `${SEL} .mlm-add-attribute`;
        const types = (await page.locator(`${form} select.mlm-add-attribute__type option`).allTextContents()).map((x) => x.trim());
        const want = ['EString', 'EBoolean', 'EChar', 'EByte', 'EShort', 'EInt', 'ELong', 'EFloat', 'EDouble', 'EDate', 'FrameMaterial'];
        await page.locator(`${form} input.mlm-add-attribute__name`).fill('weight');
        await page.locator(`${form} select.mlm-add-attribute__type`).selectOption({ label: 'EDouble' });
        await page.locator(`${form} button.mlm-add-attribute__submit`).click();
        await mlmIdle(page);
        const { els, ok } = await readUntil(page, (x) => (x[need('RocketA1XL')]?.features ?? []).filter((f) => x[f]?.name === 'weight').length === 2, 20000);
        return [ok && eq(types, want), JSON.stringify({ types, weights: (els[need('RocketA1XL')]?.features ?? []).filter((f) => els[f]?.name === 'weight').length })];
    });

    await step('T21 review F13: in "+ attribute" Enter in the name adds height, and Enter in a potency input adds depthX (1, 1, 0); in the Instantiate form Enter in a value field creates Frame134123e', async () => {
        await selectClabject(page, 'RocketA1XL');
        const form = `${SEL} .mlm-add-attribute`;
        const openAdd = async () => { if (!(await page.locator(form).count())) await page.locator(`${SEL} button.mlm-selection__add-attribute`).click({ timeout: 10000 }); };
        const has = (x: Els, n: string) => (x[need('RocketA1XL')]?.features ?? []).some((f) => x[f]?.name === n);
        await openAdd();
        await page.locator(`${form} input.mlm-add-attribute__name`).fill('height');
        await page.locator(`${form} input.mlm-add-attribute__name`).press('Enter');
        await mlmIdle(page);
        const height = (await readUntil(page, (x) => has(x, 'height'), 5000)).ok;
        await openAdd();
        await page.locator(`${form} input.mlm-add-attribute__name`).fill('depthX');
        await page.locator(`${form} .mlm-potency input[data-part="start"]`).fill('1');
        await page.locator(`${form} .mlm-potency input[data-part="end"]`).fill('1');
        await page.locator(`${form} .mlm-potency input[data-part="depth"]`).fill('0');
        await page.locator(`${form} .mlm-potency input[data-part="depth"]`).press('Enter');
        await mlmIdle(page);
        const depthX = (await readUntil(page, (x) => has(x, 'depthX'), 5000)).ok;
        await page.locator(`${SEL} button.mlm-selection__instantiate`).click({ timeout: 10000 });
        const inst = `${SEL} .mlm-instantiate`;
        await page.locator(`${inst} input.mlm-instantiate__name`).fill('Frame134123e');
        await page.locator(`${inst} .mlm-instantiate__value[data-field="serialNumber"]`).fill('s9');
        await page.locator(`${inst} .mlm-instantiate__value[data-field="serialNumber"]`).press('Enter');
        await mlmIdle(page);
        const made = (await readUntil(page, (x) => !!clabjectNamed(x, 'Frame134123e'), 5000)).ok;
        return [height && depthX && made, JSON.stringify({ height, depthX, frame134123e: made })];
    });

    await step('T21 Review Focus 3: while an MLM operation runs (the executor\'s lock held), the form\'s Instantiate button and the node menu\'s "Instantiate…" are disabled; both are enabled again after it', async () => {
        await selectClabject(page, 'RocketA1XL');
        await page.locator(`${SEL} button.mlm-selection__instantiate`).click({ timeout: 10000 });
        const form = `${SEL} .mlm-instantiate`;
        await page.locator(`${form} input.mlm-instantiate__name`).fill('Frame134123d');
        // An operation that holds the executor's lock (the lock every Instantiate takes) until released below, so the
        // check does not race a fast Instantiate.
        await page.evaluate(async (ex: string) => {
            const m = await import(ex);
            (window as any).__s6op = m.runExclusive(() => new Promise((r) => { (window as any).__s6release = () => r({ ok: true, created: [] }); }));
        }, EX);
        const formDisabled = await waitUntil(page, (sel: string) => (document.querySelector(`${sel} button.mlm-instantiate__submit`) as HTMLButtonElement | null)?.disabled === true, form, 3000);
        const items = await nodeMenu(page, need('RocketA1XL')).catch(() => [] as { label: string; disabled: boolean }[]);
        const stillBusy = await page.evaluate(async (ex: string) => (await import(ex)).isExecuting() === true, EX);
        await closeMenus(page);
        await page.evaluate(async () => { (window as any).__s6release?.(); await (window as any).__s6op; });
        await mlmIdle(page);
        const itemsAfter = await nodeMenu(page, need('RocketA1XL')).catch(() => [] as { label: string; disabled: boolean }[]);
        await closeMenus(page);
        const enabledAfter = await waitUntil(page, (sel: string) => (document.querySelector(`${sel} button.mlm-instantiate__submit`) as HTMLButtonElement | null)?.disabled === false, form, 5000);
        const menuItem = items.find((i) => i.label === 'Instantiate…');
        const menuAfter = itemsAfter.find((i) => i.label === 'Instantiate…');
        return [formDisabled && !!menuItem?.disabled && stillBusy && enabledAfter && menuAfter?.disabled === false,
            JSON.stringify({ formDisabled, menuItem, stillBusy, enabledAfter, menuAfter, formThere: await page.locator(form).count() })];
    });

    await step('T21 review F5: while the executor\'s lock is held, a value typed in weight and a name typed for RocketA1XL are not stored, and both inputs go back to the stored text', async () => {
        await selectClabject(page, 'RocketA1XL');
        const w = need('RocketA1XL.weight');
        const stored = (await read(page))[w]?.value ?? null;
        await page.evaluate(async (ex: string) => {
            const m = await import(ex);
            (window as any).__s6op = m.runExclusive(() => new Promise((r) => { (window as any).__s6release = () => r({ ok: true, created: [] }); }));
        }, EX);
        await page.locator(valueOf('weight')).first().fill('1.5');
        await page.locator(valueOf('weight')).first().press('Enter');
        await page.locator(`${SEL} input.mlm-selection__name`).fill('RocketX');
        await page.locator(`${SEL} input.mlm-selection__name`).press('Enter');
        await page.waitForTimeout(500);
        const shownValue = await page.locator(valueOf('weight')).first().inputValue();
        const shownName = await page.locator(`${SEL} input.mlm-selection__name`).inputValue();
        await page.evaluate(async () => { (window as any).__s6release?.(); await (window as any).__s6op; });
        await mlmIdle(page);
        const els = await read(page);
        const ok = shownValue === (stored ?? '') && shownName === 'RocketA1XL' && els[w]?.value === stored && els[need('RocketA1XL')]?.name === 'RocketA1XL';
        return [ok, JSON.stringify({ stored, shownValue, shownName, after: { value: els[w]?.value ?? null, name: els[need('RocketA1XL')]?.name } })];
    });

    await step('T21 clickPane (lib.ts) arms Undo in the MLM tab: after a reload, a pane click alone sets U.userHasInteracted and statehistory.globalcanundostate', async () => {
        // Save, reload (U.userHasInteracted starts false again), reopen the project: the deep model opens in the MLM tab.
        await page.evaluate(async () => {
            const mod = await import('/src/api/persistance/projects.ts');
            await (mod as any).ProjectsApi.save((window as any).LProject.getProject(), { silent: true });
        });
        await page.waitForTimeout(1500);
        await page.goto(`${URL}/#/allProjects`, { waitUntil: 'domcontentloaded', timeout: 300000 });
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 300000 });
        await page.locator('button', { hasText: 'New Project' }).first().waitFor({ state: 'visible', timeout: 300000 });
        await page.goto(`${URL}/#/project?id=${need('pid')}`, { waitUntil: 'domcontentloaded', timeout: 300000 });
        await waitUntil(page, (id: string) => (window as any).LProject?.getProject?.()?.id === id && !!(window as any).store?.getState?.().idlookup?.[id], need('pid'));
        await page.waitForTimeout(2000);
        // A reopened project shows no model tab: open the deep model (open2 opens it in the MLM tab).
        await page.evaluate(async (deep: string) => {
            const w = window as any;
            const D = w.defaultContext?.DockManager ?? (await import('/src/components/abstract/DockManager.tsx')).default;
            await D.open2(w.LPointerTargetable.fromPointer(deep));
        }, need('deep'));
        const tabUp = await waitUntil(page, (sel: string) => document.querySelectorAll(`${sel} .react-flow__pane`).length === 1, TAB);
        if (!tabUp) return [false, 'the MLM tab did not reopen after the reload'];
        await page.waitForTimeout(3000);
        await page.addStyleTag({ content: '.notification-widget, .notification-content, .donation-banner { pointer-events: none !important; display: none !important; }' }).catch(() => {});
        const before = await undoFlags(page);
        await clickPane(page);
        const after = await undoFlags(page);
        return [!before.globalcanundostate && after.globalcanundostate && after.userHasInteracted, JSON.stringify({ before, after })];
    });
}


// ---------------------------------------------------------------- Task 22: live check and Problems section

const PROB = `${COL} [data-section="Problems"]`;

/** The Problems section as the user sees it. */
async function problems(page: Page): Promise<{ summary: string; records: { rule: string; element: string; severity: string; text: string }[]; evaluated: string; time: string; checks: number }> {
    return page.evaluate((sel: string) => {
        const root = document.querySelector(sel);
        const t = (e: Element | null | undefined) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
        return {
            summary: t(root?.querySelector('.mlm-problems__summary')),
            records: [...(root?.querySelectorAll('.mlm-problems__record') ?? [])].map((e) => ({
                rule: e.getAttribute('data-rule') ?? '', element: e.getAttribute('data-element') ?? '',
                severity: e.closest('.mlm-problems__group')?.getAttribute('data-severity') ?? '', text: t(e),
            })),
            evaluated: t(root?.querySelector('.mlm-problems__evaluated')),
            time: t(root?.querySelector('.mlm-problems__time')),
            checks: Number(root?.querySelector('.mlm-problems')?.getAttribute('data-checks') ?? '-1'),
        };
    }, PROB);
}

const EVALUATED = `Evaluated: ${Array.from({ length: 18 }, (_, i) => `WF-${i + 1}`).join(', ')}`;

/** The DOM signature of a node (tag and class of every element down to depth 3), as T2.3 compared them (FR-9.3). */
async function nodeSignature(page: Page, elementId: string): Promise<string | null> {
    const sel = await nodeOf(page, elementId);
    return page.evaluate((s: string) => {
        const root = document.querySelector(s);
        if (!root) return null;
        const sig = (e: Element, d: number): string => `${e.tagName}.${[...e.classList].filter((c) => !/selected|ir-view-|^is-/.test(c)).sort().join('.')}`
            + (d < 3 ? `[${[...e.children].slice(0, 1).map((c) => sig(c, d + 1)).join(',')}]` : '');
        return sig(root, 0);
    }, sel);
}

async function nodeText(page: Page, elementId: string): Promise<string> {
    const sel = await nodeOf(page, elementId);
    if (!(await page.locator(sel).count())) return '';
    return ((await page.locator(sel).first().innerText()) ?? '').replace(/\s+/g, ' ').trim();
}

/** A node's header: its text (whitespace collapsed) up to its potency ("1 - 1 - 0"), which follows the header. The
 *  header's name, ':' and types are separate inline elements, so the node's first text line holds the name only. */
async function nodeHeader(page: Page, elementId: string): Promise<string> {
    return (await nodeText(page, elementId)).split(/ (?=-?\d+ - (?:-?\d+|\*) - )/)[0] ?? '';
}

/** The FR-9.1 predicate on Frame134123's node: its header and its text. */
const frame134123Shown = (header: string, text: string) => header === 'Frame134123 : RocketA1XL' && text.includes('serialNumber : EString = s134123');

async function task22(page: Page): Promise<void> {
    control('negative control (P12, review F10): the FR-9.1 predicate accepts the header "Frame134123 : Clabject" when RocketA1XL appears elsewhere in the node',
        frame134123Shown('Frame134123 : Clabject', 'Frame134123 : Clabject 0 - 0 - 0 serialNumber : EString = s134123 type RocketA1XL'));
    const logged: string[] = [];
    page.on('console', (msg) => { const s = msg.text(); if (s.startsWith('[mlm-check]')) logged.push(s); });

    if (!(await step('T22 setup: a new MLM project with BC1 plus Customer built through the shell (RocketA1XL.weight without a value); Auto layout', async () => {
        const [ok, d] = await openProjectWithDeep(page, `S6_T22_${Date.now()}`);
        if (!ok) return [false, d];
        const r = await buildBc1(page);
        await relayout(page);
        return r;
    }))) return;

    await step('T22 FR-9.1 Frame134123\'s node header is "Frame134123 : RocketA1XL" (review F10) and its text contains "serialNumber : EString = s134123"', async () => {
        const t = await nodeText(page, need('Frame134123'));
        const h = await nodeHeader(page, need('Frame134123'));
        return [frame134123Shown(h, t), JSON.stringify({ header: h, text: t })];
    });

    await step('T22 FR-9.2 Bicycle\'s node shows its potency 1 - 1 - 3 and the row "regularSalesPrice : EDouble 1 - 1 - 2", and no ": " type in its header', async () => {
        const t = await nodeText(page, need('Bicycle'));
        return [t.startsWith('Bicycle') && t.includes('1 - 1 - 3') && t.includes('regularSalesPrice : EDouble 1 - 1 - 2') && !t.startsWith('Bicycle :'), t];
    });

    await step('T22 FR-9.3 all nine clabject nodes (BC1\'s eight and Customer) share one DOM signature', async () => {
        const names = ['Bicycle', 'Component', 'Customer', 'RacingBike', 'RacingFrame', 'ChallengerA2XL', 'RocketA1XL', 'Bike134123', 'Frame134123'];
        const sigs = await Promise.all(names.map((n) => nodeSignature(page, need(n))));
        return [sigs.every((s) => !!s) && new Set(sigs).size === 1, JSON.stringify({ distinct: [...new Set(sigs)] })];
    });

    await step('T22 Problems on BC1 without weight\'s value: "0 errors, 5 warnings", all WF-12, including "Slot \'RocketA1XL.weight\' has no value."', async () => {
        const ok = await waitUntil(page, (sel: string) => (document.querySelector(`${sel} .mlm-problems__summary`)?.textContent ?? '').trim() === '0 errors, 5 warnings', PROB, 10000);
        const v = await problems(page);
        return [ok && v.records.length === 5 && v.records.every((r) => r.rule === 'WF-12' && r.severity === 'warning') && v.records.some((r) => r.text.includes("Slot 'RocketA1XL.weight' has no value.")), JSON.stringify(v)];
    });

    await step('T22 FR-7.1 live check: after 920.0 is entered in weight (Enter), Problems shows "0 errors, 4 warnings" without "Check now", within about one second, and the weight record is gone', async () => {
        await selectClabject(page, 'RocketA1XL');
        const n0 = (await problems(page)).checks;
        await page.locator(valueOf('weight')).fill('920.0');
        const t0 = Date.now();
        await page.locator(valueOf('weight')).press('Enter');
        const ok = await waitUntil(page, (sel: string) => (document.querySelector(`${sel} .mlm-problems__summary`)?.textContent ?? '').trim() === '0 errors, 4 warnings', PROB, 5000);
        const ms = Date.now() - t0;
        const v = await problems(page);
        return [ok && ms <= 1500 && !v.records.some((r) => r.text.includes("'RocketA1XL.weight'")) && v.checks > n0, JSON.stringify({ ms, summary: v.summary, checks: `${n0} -> ${v.checks}` })];
    });

    await step('T22 FR-8.4 E2E: the footer lists WF-1 ... WF-18 as evaluated', async () => {
        const v = await problems(page);
        return [v.evaluated === EVALUATED, v.evaluated];
    });

    await step('T22 FR-8.7 BC1: the four warnings include "Slot \'RocketA1XL.material\' has no value."; a click on it selects RocketA1XL\'s node on the canvas and opens material in the Selection section', async () => {
        await clickPane(page);
        await waitUntil(page, (sel: string) => (document.querySelector(`${sel} .mlm-selection__header`)?.textContent ?? '').trim() === '' || !document.querySelector(`${sel} .mlm-selection__header`), SEL, 5000);
        const rec = `${PROB} .mlm-problems__record[data-element="${need('RocketA1XL.material')}"]`;
        const listed = (await page.locator(rec).count()) === 1 && (await textOf(page, rec)).includes("Slot 'RocketA1XL.material' has no value.");
        await page.locator(rec).first().click({ timeout: 10000 });
        const vid = (await nodeOf(page, need('RocketA1XL'))).match(/data-id="([^"]+)"/)?.[1] ?? '';
        const selected = await waitUntil(page, (a: { tab: string; vid: string }) => {
            const sel = [...document.querySelectorAll(`${a.tab} .react-flow__node.selected`)].map((e) => e.getAttribute('data-id'));
            return sel.length === 1 && sel[0] === a.vid;
        }, { tab: TAB, vid }, 5000);
        const opened = await waitUntil(page, (sel: string) => document.querySelector(`${sel} .mlm-field[data-name="material"]`)?.getAttribute('data-open') === 'true', SEL, 5000);
        const header = (await inspector(page)).header;
        return [listed && selected && opened && header === 'RocketA1XL : RacingFrame', JSON.stringify({ listed, selected, opened, header })];
    });

    await step('T22 "Check now" runs the check at once (the run count grows, the time is shown)', async () => {
        const n0 = (await problems(page)).checks;
        await page.locator(`${PROB} button.mlm-problems__check-now`).click();
        const ok = await waitUntil(page, (a: { sel: string; n0: number }) => Number(document.querySelector(a.sel)?.getAttribute('data-checks') ?? '-1') > a.n0, { sel: `${PROB} .mlm-problems`, n0 }, 2000);
        const v = await problems(page);
        return [ok && /^Checked in \d+ ms$/.test(v.time), JSON.stringify({ checks: `${n0} -> ${v.checks}`, time: v.time })];
    });

    await step('T22 review F11: two changes less than 400 ms apart give exactly one check run (the 500 ms debounce)', async () => {
        await page.waitForTimeout(1500);
        const n0 = (await problems(page)).checks;
        // A shell write lands in the store a little later: each write is awaited until the deep model's signature
        // changed, and the second follows the first at once, so the two changes land less than 400 ms apart.
        const seen = await page.evaluate(async (a: string[]) => {
            const ed = await import(a[0]);
            const rd = await import(a[2]);
            const sig = () => rd.deepModelSignature((window as any).store.getState(), a[3]);
            const landed = async (prev: string) => { const end = Date.now() + 3000; while (sig() === prev && Date.now() < end) await new Promise((r) => setTimeout(r, 5)); return sig() !== prev ? Date.now() : null; };
            const s0 = sig();
            ed.setValue(a[1], '921.0');
            const t1 = await landed(s0);
            const s1 = sig();
            ed.setValue(a[1], '920.0');
            const t2 = await landed(s1);
            return { t1: t1 != null, t2: t2 != null, gapMs: t1 != null && t2 != null ? t2 - t1 : null };
        }, [ED, need('RocketA1XL.weight'), RD, need('deep')]);
        await page.waitForTimeout(1500);
        const n1 = (await problems(page)).checks;
        return [seen.gapMs != null && seen.gapMs < 400 && n1 - n0 === 1, JSON.stringify({ seen, checks: `${n0} -> ${n1}` })];
    });

    await step('T22 FR-4.4 E2E: after "+ attribute" adds a second weight to RocketA1XL, WF-17 is listed on RocketA1XL', async () => {
        await selectClabject(page, 'RocketA1XL');
        await page.locator(`${SEL} button.mlm-selection__add-attribute`).click({ timeout: 10000 });
        const form = `${SEL} .mlm-add-attribute`;
        await page.locator(`${form} input.mlm-add-attribute__name`).fill('weight');
        await page.locator(`${form} select.mlm-add-attribute__type`).selectOption({ label: 'EDouble' });
        await page.locator(`${form} button.mlm-add-attribute__submit`).click();
        await mlmIdle(page);
        const ok = await waitUntil(page, (a: { sel: string; el: string }) => !!document.querySelector(`${a.sel} .mlm-problems__record[data-rule="WF-17"][data-element="${a.el}"]`), { sel: PROB, el: need('RocketA1XL') }, 5000);
        return [ok, JSON.stringify((await problems(page)).records.filter((r) => r.rule === 'WF-17'))];
    });

    await step('T22 review F14 NFR-2.1 fixtures made through the column: "920 gr" in weight (WF-14 on it), RacingFrame potency 1 1 1 (WF-10 on RocketA1XL), ChallengerA2XL potency 1 1 0 (WF-6 on Bike134123) are stored and listed', async () => {
        await selectClabject(page, 'RocketA1XL');
        await page.locator(valueOf('weight')).first().fill('920 gr');
        await page.locator(valueOf('weight')).first().press('Enter');
        await selectClabject(page, 'RacingFrame');
        await typePotency(page, '1', '1', '1');
        await selectClabject(page, 'ChallengerA2XL');
        await typePotency(page, '1', '1', '0');
        const want = [['WF-14', need('RocketA1XL.weight')], ['WF-10', need('RocketA1XL')], ['WF-6', need('Bike134123')]];
        const ok = await waitUntil(page, (a: { sel: string; want: string[][] }) => a.want.every(([r, el]) => !!document.querySelector(`${a.sel} .mlm-problems__record[data-rule="${r}"][data-element="${el}"]`)), { sel: PROB, want }, 5000);
        return [ok, JSON.stringify((await problems(page)).records.filter((r) => ['WF-14', 'WF-10', 'WF-6'].includes(r.rule)).map((r) => `${r.rule}|${r.text}`))];
    });

    await step('T22 NFR-2.1 sample: RacingBike potency 2 1 1 is stored and WF-9 is listed; save and reload succeed, and the same records come back, WF-14, WF-10 and WF-6 of review F14 among them', async () => {
        await selectClabject(page, 'RacingBike');
        await typePotency(page, '2', '1', '1');
        const listed = await waitUntil(page, (a: { sel: string; el: string }) => !!document.querySelector(`${a.sel} .mlm-problems__record[data-rule="WF-9"][data-element="${a.el}"]`), { sel: PROB, el: need('RacingBike') }, 5000);
        const before = (await problems(page)).records.map((r) => `${r.rule}|${r.element}|${r.text}`).sort();
        const saved = await page.evaluate(async () => {
            const w = window as any;
            const mod = await import('/src/api/persistance/projects.ts');
            await (mod as any).ProjectsApi.save(w.LProject.getProject(), { silent: true });
            return true;
        }).catch((e) => String(e));
        await page.waitForTimeout(1500);
        await page.goto(`${URL}/#/allProjects`, { waitUntil: 'domcontentloaded', timeout: 300000 });
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 300000 });
        await page.locator('button', { hasText: 'New Project' }).first().waitFor({ state: 'visible', timeout: 300000 });
        await page.goto(`${URL}/#/project?id=${need('pid')}`, { waitUntil: 'domcontentloaded', timeout: 300000 });
        await waitUntil(page, (id: string) => (window as any).LProject?.getProject?.()?.id === id && !!(window as any).store?.getState?.().idlookup?.[id], need('pid'));
        await page.waitForTimeout(2000);
        // A reopened project shows no model tab: open the deep model (open2 opens it in the MLM tab).
        await page.evaluate(async (deep: string) => {
            const w = window as any;
            const D = w.defaultContext?.DockManager ?? (await import('/src/components/abstract/DockManager.tsx')).default;
            await D.open2(w.LPointerTargetable.fromPointer(deep));
        }, need('deep'));
        const reopened = await waitUntil(page, (sel: string) => document.querySelectorAll(`${sel} .mlm-problems__record`).length > 0, PROB, WAIT_MS);
        await page.waitForTimeout(1500);
        const after = (await problems(page)).records.map((r) => `${r.rule}|${r.element}|${r.text}`).sort();
        const fixtures = ['WF-9', 'WF-14', 'WF-10', 'WF-6'].every((r) => after.some((x) => x.startsWith(`${r}|`)));
        return [listed && saved === true && reopened && eq(before, after) && fixtures, JSON.stringify({ listed, saved, reopened, same: eq(before, after), fixtures, n: before.length })];
    });

    await step('T22 NFR-6 (review F2): each run shows lastMs as "Checked in <n> ms" (five "Check now" samples), and the check logs nothing to the console', async () => {
        const samples: number[] = [];
        for (let i = 0; i < 5; i++) {
            const n0 = (await problems(page)).checks;
            await page.locator(`${PROB} button.mlm-problems__check-now`).click();
            await waitUntil(page, (a: { sel: string; n0: number }) => Number(document.querySelector(a.sel)?.getAttribute('data-checks') ?? '-1') > a.n0, { sel: `${PROB} .mlm-problems`, n0 }, 2000);
            const t = /^Checked in (\d+) ms$/.exec((await problems(page)).time);
            if (t) samples.push(Number(t[1]));
        }
        return [samples.length === 5 && logged.length === 0, JSON.stringify({ lastMs: samples, consoleLines: logged.length })];
    });
}


async function main(): Promise<number> {
    const only = process.env.S6_ONLY ? process.env.S6_ONLY.split(',').map((x) => x.trim()) : null;
    const parts: [string, (p: Page) => Promise<void>][] = [['20', task20], ['21', task21], ['22', task22]];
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
