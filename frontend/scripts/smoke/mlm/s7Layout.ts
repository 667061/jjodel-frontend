/**
 * s7Layout.ts -- slice S7 E2E, Task 23 (FR-9.4): level-band layout and placement of new nodes.
 * Requirements: thesis/runs/S7-M2/01-requirements.md R-25, R-25a, R-26, R-27, R-30 to R-33 and R-32a (E2E part), with
 * R-22 to R-24 as the criterion on the canvas; test plan thesis/runs/S7-M2/03-tests.md. Design 02-design.md §4.1.
 *
 * One MLM project, opened through the dashboard dialog as s6Panel.ts opens it. The path to FR-9.4's first open is C7 and
 * C10 (R-25, R-25a): close the deep model's tab; build BC1 (requirements §1.1: O0..O3, 8 clabjects, FrameMaterial; no
 * Customer) through the shell with no canvas mounted, as s6Panel.ts buildBc1 builds it (setup), observing that every
 * operation succeeds without placement and without an error (R-32a, C8); the labelled step "clear layout record"
 * measures which vertices of the deep model have a layout record, prints the case found (`R-25a CASE ...`) and clears
 * the records in the script only; then the deep model is opened again (DockManager.open2, as s6Panel.ts reopens it).
 * Positions are read from the canvas: each node's flow position from its React Flow transform, its size from the DOM
 * (nodes are top-level, in absolute flow coordinates: coordinator answer 7). A node's element is DVertex.model.
 * "Below" is strict with heights; "first" is the smallest x of the level's nodes (01 answer 13).
 * Tolerance (OQ-4, the test designer's call): a position "kept" is within 2 flow px; a drag "about 200 px right"
 * moves it by 150..250 px with at most 30 px vertically.
 * Negative controls (P12): the R-22 predicate must reject O3's row above O2's; the R-23 predicate must reject a clabject
 * left of its level node; the overlap predicate must reject two intersecting boxes; the "kept" predicate must reject a
 * 3 px move.
 *
 * Expected on the branch head once S7 is in: only PASS lines, an `R-25a CASE ...` line, four `CONTROL ok ...` lines and
 * `SUMMARY pass=12 fail=0 controls_ok=4 controls_broken=0`, exit 0.
 *
 *   PROBE_URL=http://localhost:3077 MLM_BROWSER=msedge \
 *     node --disable-warning=ExperimentalWarning --experimental-strip-types scripts/smoke/mlm/s7Layout.ts
 */
import type { Page } from '@playwright/test';
import { URL, WAIT_MS, check, clickPane, control, launch, summary } from './lib.ts';

const EX = '/src/components/mlm/shell/executor.ts';
const ED = '/src/components/mlm/shell/edits.ts';
const RD = '/src/components/mlm/shell/deepModelReader.ts';
const REG = '/src/events/registry.ts';
const DM = '/src/components/abstract/DockManager.tsx';
const TAB = '.dock-tabpane-active .mlm-tab';
const COL = '.dock-tabpane-active .mlm-column';
const SEL = `${COL} [data-section="Selection"]`;
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const BC1_NAMES = ['O0', 'O1', 'O2', 'O3', 'Bicycle', 'Component', 'RacingBike', 'RacingFrame', 'ChallengerA2XL', 'RocketA1XL', 'Bike134123', 'Frame134123', 'FrameMaterial'];
const KEPT_PX = 2;

type El = { id: string; cls: string; name: string; types: string[]; container: string | null; features?: string[]; value?: string | null };
type Els = Record<string, El>;
/** A node on the canvas: flow position and size, its element, the element's level (enumerations: their owner's). */
type Box = { vid: string; eid: string; name: string; isLevel: boolean; level: number; x: number; y: number; w: number; h: number };

const I: Record<string, string> = {};
const need = (k: string): string => { if (!I[k]) throw new Error(`setup missing: ${k}`); return I[k]; };
let pageErrors = 0;

// ---------------------------------------------------------------- page helpers (as s6Panel.ts)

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

async function read(page: Page): Promise<Els> {
    return page.evaluate(async (a: string[]) => {
        const r = await import(a[0]);
        const m = r.readDeepModel((window as any).store.getState(), a[1]);
        return Object.fromEntries([...m.elements]);
    }, [RD, need('deep')]);
}

async function readUntil(page: Page, pred: (els: Els) => boolean, timeout = 20000): Promise<{ els: Els; ok: boolean }> {
    const end = Date.now() + timeout;
    for (;;) {
        const els = await read(page);
        if (pred(els)) return { els, ok: true };
        if (Date.now() > end) return { els, ok: false };
        await page.waitForTimeout(250);
    }
}

async function mlmIdle(page: Page, timeout = 60000): Promise<boolean> {
    return page.evaluate(async (a: { ex: string; ms: number }) => {
        const ex = await import(a.ex);
        const end = Date.now() + a.ms;
        while (ex.isExecuting() && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
        return !ex.isExecuting();
    }, { ex: EX, ms: timeout });
}

async function historyLength(page: Page): Promise<number> {
    return page.evaluate(async () => {
        const st: any = await import('/src/redux/store.tsx');
        const j: any = await import('/src/joiner/index.ts');
        return st.statehistory?.[j.DUser?.current]?.undoable?.length ?? -1;
    });
}

async function records(page: Page): Promise<{ rule: string; element: string }[]> {
    return page.evaluate(async (a: string[]) => {
        const rd = await import(a[0]);
        const ck = await import('/src/model/mlm/checker/runChecker.ts');
        const m = rd.readDeepModel((window as any).store.getState(), a[1]);
        return ck.runChecker(m).records.map((r: any) => ({ rule: r.rule, element: r.element }));
    }, [RD, need('deep')]);
}

// ---------------------------------------------------------------- canvas reading and the criterion

/** Every node of the deep model on the MLM canvas, with its flow position (React Flow transform) and DOM size. */
async function canvas(page: Page): Promise<Box[]> {
    return page.evaluate(async (a: { rd: string; deep: string; tab: string }) => {
        const w = window as any;
        const idl = w.store.getState().idlookup as Record<string, any>;
        const rd = await import(a.rd);
        const m = rd.readDeepModel(w.store.getState(), a.deep);
        const level = new Map<string, number>();
        for (const e of m.elements.values() as Iterable<any>) {
            if (e.cls !== 'Model') continue;
            level.set(e.id, e.level);
            for (const en of e.ownedEnumerations ?? []) level.set(en, e.level);
        }
        for (const e of m.elements.values() as Iterable<any>) if (e.cls === 'Clabject') level.set(e.id, level.get(e.container) ?? -1);
        const out: any[] = [];
        for (const el of [...document.querySelectorAll(`${a.tab} .react-flow__node`)] as HTMLElement[]) {
            const vid = el.getAttribute('data-id') ?? '';
            const v = idl[vid];
            const eid = v?.className === 'DVertex' ? v.model : null;
            if (!eid || !level.has(eid)) continue;
            const t = /translate\(\s*(-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(el.style.transform);
            if (!t) continue;
            out.push({ vid, eid, name: m.elements.get(eid)?.name ?? idl[eid]?.name ?? eid, isLevel: m.elements.get(eid)?.cls === 'Model', level: level.get(eid),
                x: Number(t[1]), y: Number(t[2]), w: el.offsetWidth, h: el.offsetHeight });
        }
        return out;
    }, { rd: RD, deep: need('deep'), tab: TAB });
}

/** Reads the canvas until at least `min` nodes are there and two reads 600 ms apart agree (at most `timeout` ms). */
async function settledCanvas(page: Page, min: number, timeout = 30000): Promise<Box[]> {
    const end = Date.now() + timeout;
    let prev = await canvas(page);
    for (;;) {
        await page.waitForTimeout(600);
        const cur = await canvas(page);
        if (cur.length >= min && JSON.stringify(cur) === JSON.stringify(prev)) return cur;
        if (Date.now() > end) return cur;
        prev = cur;
    }
}

const ofLevel = (bs: Box[], k: number) => bs.filter((b) => b.level === k);
/** R-22: for k = 1..max, min top of level k > max bottom of level k-1. */
function belowViolations(bs: Box[]): string[] {
    const out: string[] = [];
    const max = Math.max(...bs.map((b) => b.level));
    for (let k = 1; k <= max; k++) {
        const prev = ofLevel(bs, k - 1), cur = ofLevel(bs, k);
        if (!prev.length || !cur.length) continue;
        const bottom = Math.max(...prev.map((b) => b.y + b.h));
        const top = Math.min(...cur.map((b) => b.y));
        if (!(top > bottom)) out.push(`level ${k} top ${top} <= level ${k - 1} bottom ${bottom}`);
    }
    return out;
}
/** R-23: each level node's x equals the smallest x of its level's nodes. */
function firstViolations(bs: Box[]): string[] {
    const out: string[] = [];
    for (const lv of bs.filter((b) => b.isLevel)) {
        const minX = Math.min(...ofLevel(bs, lv.level).map((b) => b.x));
        if (lv.x !== minX) out.push(`${lv.name} x ${lv.x} != min x ${minX} of level ${lv.level}`);
    }
    return out;
}
const overlaps = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
/** Pairs of the given eids whose positions differ by more than KEPT_PX between two reads. */
function moved(before: Box[], after: Box[], skip: string[] = []): string[] {
    const out: string[] = [];
    for (const b of before) {
        if (skip.includes(b.eid)) continue;
        const a = after.find((x) => x.eid === b.eid);
        if (!a) out.push(`${b.name} missing`);
        else if (Math.abs(a.x - b.x) > KEPT_PX || Math.abs(a.y - b.y) > KEPT_PX) out.push(`${b.name} (${b.x},${b.y}) -> (${a.x},${a.y})`);
    }
    return out;
}
const brief = (bs: Box[]) => bs.map((b) => `${b.name}@L${b.level}:${b.x},${b.y} ${b.w}x${b.h}`).join(' ');
const byName = (bs: Box[], n: string) => bs.find((b) => b.name === n);

function controls(): void {
    const B = (name: string, level: number, isLevel: boolean, x: number, y: number, w: number, h: number): Box => ({ vid: name, eid: name, name, isLevel, level, x, y, w, h });
    const good = [B('O2', 2, true, 0, 0, 100, 40), B('a', 2, false, 140, 0, 100, 90), B('O3', 3, true, 0, 200, 100, 40)];
    control('negative control (P12): the R-22 predicate accepts O3\'s row above O2\'s', belowViolations([good[0], good[1], { ...good[2], y: -100 }]).length === 0);
    control('negative control (P12): the R-23 predicate accepts a clabject left of its level node', firstViolations([good[0], { ...good[1], x: -20 }, good[2]]).length === 0);
    control('negative control (P12): the overlap predicate accepts two intersecting boxes', !overlaps({ x: 0, y: 0, w: 100, h: 50 }, { x: 90, y: 40, w: 100, h: 50 }));
    control('negative control (P12): the "kept" predicate accepts a 3 px move', moved([good[1]], [{ ...good[1], x: good[1].x + 3 }]).length === 0);
}

// ---------------------------------------------------------------- canvas gestures (as s6Panel.ts)

async function closeMenus(page: Page): Promise<void> {
    await page.keyboard.press('Escape');
    if (await page.locator('.context-menu').count()) {
        const col = await page.locator(COL).first().boundingBox();
        if (col) await page.mouse.click(col.x + 4, col.y + col.height - 4);
    }
    await waitUntil(page, () => !document.querySelector('.context-menu'), undefined, 3000);
}

async function relayout(page: Page): Promise<boolean> {
    await closeMenus(page);
    const ok = await page.evaluate((tab: string) => {
        const b = document.querySelector(`${tab} button[title="Auto layout"]`) as HTMLButtonElement | null;
        if (!b) return false;
        b.click();
        return true;
    }, TAB);
    if (ok) await page.waitForTimeout(2500);
    return ok;
}

async function hits(page: Page, sel: string, x: number, y: number): Promise<boolean> {
    return page.evaluate((a: { sel: string; x: number; y: number }) => !!document.elementFromPoint(a.x, a.y)?.closest(a.sel), { sel, x, y });
}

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

const nodeSel = (vid: string) => `${TAB} .react-flow__node[data-id="${vid}"]`;

/** A screen point on the node that hits the node and no input, select or textarea, panning first if needed. */
async function grabPoint(page: Page, vid: string): Promise<{ x: number; y: number }> {
    const sel = nodeSel(vid);
    for (let attempt = 0; attempt < 2; attempt++) {
        const b = await page.locator(sel).first().boundingBox();
        if (!b) throw new Error(`setup missing: no node box for ${vid}`);
        const cands = [{ x: b.x + b.width / 2, y: b.y + b.height - 6 }, { x: b.x + 10, y: b.y + b.height / 2 }, { x: b.x + b.width - 10, y: b.y + b.height / 2 }, { x: b.x + 12, y: b.y + 8 }];
        for (const p of cands) {
            const ok = await page.evaluate((a: { sel: string; x: number; y: number }) => {
                const el = document.elementFromPoint(a.x, a.y);
                return !!el?.closest(a.sel) && !el.closest('input, select, textarea, button, .nodrag');
            }, { sel, ...p });
            if (ok) return p;
        }
        await panTo(page, b.x + b.width / 2, b.y + b.height / 2);
    }
    throw new Error(`setup missing: the node ${vid} cannot be grabbed`);
}

async function zoom(page: Page): Promise<number> {
    return page.evaluate((tab: string) => {
        const t = (document.querySelector(`${tab} .react-flow__viewport`) as HTMLElement | null)?.style.transform ?? '';
        const m = /scale\(\s*([\d.]+)\s*\)/.exec(t);
        return m ? Number(m[1]) : 1;
    }, TAB);
}

/** Drags a node by (dx, dy) flow px with real mouse moves. */
async function dragNode(page: Page, vid: string, dx: number, dy: number): Promise<void> {
    if (await page.locator('.context-menu .context-menu__item').count()) await closeMenus(page);
    const p = await grabPoint(page, vid);
    const z = await zoom(page);
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.move(p.x + (dx * z) / 2, p.y + (dy * z) / 2, { steps: 8 });
    await page.mouse.move(p.x + dx * z, p.y + dy * z, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(800);
}

async function pickNode(page: Page, vid: string): Promise<void> {
    if (await page.locator('.context-menu .context-menu__item').count()) await closeMenus(page);
    const p = await grabPoint(page, vid);
    await page.mouse.click(p.x, p.y);
    await page.waitForTimeout(500);
}

// ---------------------------------------------------------------- project, tab and BC1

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
    await hideNotices(page);
    return pid;
}

const hideNotices = (page: Page) => page.addStyleTag({ content: '.notification-widget, .notification-content, .donation-banner { pointer-events: none !important; display: none !important; }' }).catch(() => {});

/** Opens the deep model in the MLM tab (DockManager.open2, as s6Panel.ts reopens it) and waits for its pane. */
async function openDeep(page: Page): Promise<boolean> {
    await page.evaluate(async (a: { dm: string; deep: string }) => {
        const w = window as any;
        const D = w.defaultContext?.DockManager ?? (await import(a.dm)).default;
        await D.open2(w.LPointerTargetable.fromPointer(a.deep));
    }, { dm: DM, deep: need('deep') });
    const up = await waitUntil(page, (sel: string) => document.querySelectorAll(`${sel} .react-flow__pane`).length === 1, TAB);
    await page.waitForTimeout(2500);
    await hideNotices(page);
    return up;
}

/** BC1 as requirements §1.1 (no Customer), through the shell, as s6Panel.ts buildBc1 builds it. Records the toasts
 *  U.alert dispatches (JjodelEvents.TOAST) during the build. */
async function buildBc1(page: Page): Promise<{ failed: string[]; counts: { levels: number; clabjects: number }; toasts: any[]; ms: number }> {
    const built = await page.evaluate(async (a: { ex: string; ed: string; rd: string; reg: string; deep: string }) => {
        const w = window as any;
        const t0 = Date.now();
        const toasts: any[] = [];
        const reg = await import(a.reg);
        const onToast = (e: Event) => toasts.push(JSON.parse(JSON.stringify((e as CustomEvent).detail ?? null)));
        window.addEventListener(reg.JjodelEvents.TOAST, onToast);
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
        window.removeEventListener(reg.JjodelEvents.TOAST, onToast);
        const els = [...dm().elements.values()] as any[];
        return { failed, toasts, ms: Date.now() - t0,
            counts: { levels: els.filter((e) => e.cls === 'Model').length, clabjects: els.filter((e) => e.cls === 'Clabject').length } };
    }, { ex: EX, ed: ED, rd: RD, reg: REG, deep: need('deep') });
    await mlmIdle(page);
    await page.waitForTimeout(1500);
    return built;
}

/** The deep model's vertices (Models, clabjects, enumerations) and the keys of their layout records. */
async function layoutRecords(page: Page): Promise<{ vertices: { name: string; keys: string[] }[]; withRecord: number }> {
    return page.evaluate(async (a: { rd: string; deep: string }) => {
        const w = window as any;
        const idl = w.store.getState().idlookup as Record<string, any>;
        const rd = await import(a.rd);
        const m = rd.readDeepModel(w.store.getState(), a.deep);
        const mine = new Set<string>();
        for (const e of m.elements.values() as Iterable<any>) {
            if (e.cls === 'Model' || e.cls === 'Clabject') mine.add(e.id);
            if (e.cls === 'Model') for (const en of e.ownedEnumerations ?? []) mine.add(en);
        }
        const vertices = Object.values(idl).filter((d: any) => d?.className === 'DVertex' && mine.has(d.model))
            .map((d: any) => ({ name: idl[d.model]?.name ?? d.model, keys: Object.keys(d.layoutByViewpoint ?? {}) }));
        return { vertices, withRecord: vertices.filter((v) => v.keys.length > 0).length };
    }, { rd: RD, deep: need('deep') });
}

// ---------------------------------------------------------------- the run

async function run(page: Page): Promise<void> {
    if (!(await step('S7Y setup: a new MLM project opens in the MLM tab with O0', async () => {
        for (const k of Object.keys(I)) delete I[k];
        const pid = await newMlmProject(page, `S7Y_${Date.now()}`);
        if (!pid) return [false, 'project not created or not opened'];
        I.pid = pid;
        const deep = await page.evaluate(() => {
            const w = window as any;
            const idl = w.store.getState().idlookup;
            const p = idl[w.LProject.getProject().id];
            return (p?.models ?? []).find((m: string) => idl[m]?._state?.mlm?.role === 'deepModel') ?? null;
        });
        if (deep) I.deep = deep;
        return [!!deep, JSON.stringify({ pid, deep })];
    }))) return;

    if (!(await step('S7Y R-32a C7 close the deep model\'s tab, then build BC1 through the shell with no canvas mounted: every operation succeeds without placement, with no page error and no error toast', async () => {
        const closed = await page.evaluate(async (a: { dm: string; deep: string }) => {
            const w = window as any;
            const D = w.defaultContext?.DockManager ?? (await import(a.dm)).default;
            D.closeTab(a.deep);
            await new Promise((r) => setTimeout(r, 1000));
            return document.querySelectorAll('.mlm-tab').length;
        }, { dm: DM, deep: need('deep') });
        if (closed !== 0) throw new Error(`setup missing: the MLM tab is still open (${closed})`);
        const err0 = pageErrors;
        const b = await buildBc1(page);
        const errorToasts = b.toasts.filter((t) => /^e/i.test(String(t?.priority ?? t?.type ?? '')));
        const ok = b.failed.length === 0 && b.counts.levels === 4 && b.counts.clabjects === 8 && pageErrors === err0 && errorToasts.length === 0;
        return [ok, JSON.stringify({ failed: b.failed, counts: b.counts, pageErrors: pageErrors - err0, toasts: b.toasts, ms: b.ms, mlmTabs: await page.locator('.mlm-tab').count() })];
    }))) return;

    await step('S7Y R-25a clear layout record: measure which of the deep model\'s vertices have a layout record, print the case, clear the records in the script (not in the product), and read back none', async () => {
        const before = await layoutRecords(page);
        const kase = before.vertices.length === 0 ? 'no-vertex' : before.withRecord === 0 ? 'vertices-without-record' : 'record-present';
        console.log(`R-25a CASE ${kase}: ${before.vertices.length} vertices, ${before.withRecord} with a layout record: ${JSON.stringify(before.vertices.filter((v) => v.keys.length))}`);
        const cleared = await page.evaluate(async (a: { rd: string; deep: string }) => {
            const w = window as any;
            const j: any = await import('/src/joiner/index.ts');
            const rd = await import(a.rd);
            const idl = () => w.store.getState().idlookup as Record<string, any>;
            const m = rd.readDeepModel(w.store.getState(), a.deep);
            const mine = new Set<string>();
            for (const e of m.elements.values() as Iterable<any>) {
                if (e.cls === 'Model' || e.cls === 'Clabject') mine.add(e.id);
                if (e.cls === 'Model') for (const en of e.ownedEnumerations ?? []) mine.add(en);
            }
            const targets = Object.values(idl()).filter((d: any) => d?.className === 'DVertex' && mine.has(d.model) && Object.keys(d.layoutByViewpoint ?? {}).length > 0).map((d: any) => d.id as string);
            for (const vid of targets) j.SetFieldAction.new(vid, 'layoutByViewpoint', {}, '', false);
            await new Promise((r) => setTimeout(r, 500));
            return targets.length;
        }, { rd: RD, deep: need('deep') });
        const after = await layoutRecords(page);
        return [after.withRecord === 0, JSON.stringify({ case: kase, before: before.withRecord, cleared, after: after.withRecord })];
    });

    if (!(await step('S7Y C7 open the deep model again (DockManager.open2): the MLM tab shows BC1\'s 13 nodes', async () => {
        const up = await openDeep(page);
        const bs = await settledCanvas(page, 13);
        I.opened = up && bs.length === 13 ? '1' : '';
        return [up && BC1_NAMES.every((n) => !!byName(bs, n)) && bs.length === 13, JSON.stringify({ up, n: bs.length, names: bs.map((b) => b.name) })];
    }))) return;

    await step('S7Y R-25 R-22 on BC1\'s first open: for k = 1..3 every level-k node\'s top is below the bottom of every level-(k-1) node', async () => {
        const bs = await canvas(page);
        const v = belowViolations(bs);
        return [bs.length === 13 && v.length === 0, JSON.stringify({ violations: v, nodes: brief(bs) })];
    });

    await step('S7Y R-25 R-23 R-24 on BC1\'s first open: each level node is first in its row; FrameMaterial lies in O0\'s row right of O0', async () => {
        const bs = await canvas(page);
        const f = firstViolations(bs);
        const fm = byName(bs, 'FrameMaterial'), o0 = byName(bs, 'O0');
        const l1Top = Math.min(...ofLevel(bs, 1).map((b) => b.y));
        const fmOk = !!fm && !!o0 && fm.level === 0 && fm.x > o0.x && fm.y + fm.h < l1Top;
        return [bs.length === 13 && f.length === 0 && fmOk, JSON.stringify({ violations: f, FrameMaterial: fm ?? null, O0: o0 ?? null, l1Top })];
    });

    await step('S7Y R-26 Bicycle dragged 500 px down breaks the bands; the toolbar\'s Auto layout puts O0..O3 back in four rows, each strictly below the previous one, each level node first', async () => {
        const bike = byName(await canvas(page), 'Bicycle');
        if (!bike) throw new Error('setup missing: no Bicycle node');
        await dragNode(page, bike.vid, 0, 500);
        const broken = await settledCanvas(page, 13, 8000);
        const brokenV = belowViolations(broken);
        const clicked = await relayout(page);
        const bs = await settledCanvas(page, 13, 15000);
        const v = [...belowViolations(bs), ...firstViolations(bs)];
        const rows = [0, 1, 2, 3].map((k) => ofLevel(bs, k).length);
        return [clicked && brokenV.length > 0 && v.length === 0 && rows.every((n) => n > 0), JSON.stringify({ brokenBefore: brokenV, clicked, violations: v, rows, nodes: brief(bs) })];
    });

    await step('S7Y R-27 Bicycle dragged about 200 px right, save, reload, reopen the deep model: Bicycle is where it was dropped (within 2 px) and no other node moved', async () => {
        const recs = await layoutRecords(page);
        const before = await canvas(page);
        const bike = byName(before, 'Bicycle');
        if (!bike) throw new Error('setup missing: no Bicycle node');
        await dragNode(page, bike.vid, 200, 0);
        const dropped = await settledCanvas(page, 13, 8000);
        const b1 = byName(dropped, 'Bicycle')!;
        const dx = b1.x - bike.x, dy = b1.y - bike.y;
        await page.waitForTimeout(1000);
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
        const up = await openDeep(page);
        const after = await settledCanvas(page, 13);
        const b2 = byName(after, 'Bicycle');
        const keptBike = !!b2 && Math.abs(b2.x - b1.x) <= KEPT_PX && Math.abs(b2.y - b1.y) <= KEPT_PX;
        const others = moved(dropped, after, [b1.eid]);
        const ok = recs.withRecord > 0 && dx >= 150 && dx <= 250 && Math.abs(dy) <= 30 && up && keptBike && others.length === 0;
        return [ok, JSON.stringify({ recordsBefore: recs.withRecord, drag: { dx, dy }, dropped: { x: b1.x, y: b1.y }, reopened: b2 ? { x: b2.x, y: b2.y } : null, othersMoved: others })];
    });

    // R-30, R-31, R-33 and R-32 share one Instantiate: RocketA1XL onto O3, name Frame134123b, the value prompt left empty.
    let before: Box[] = [];
    let made: { id: string; slots: string[] } | null = null;
    let h1 = -1;
    await step('S7Y R-31 (setup of R-30) with Bicycle hand-moved, Instantiate RocketA1XL onto O3 (Frame134123b, value empty) through the Selection section: no other node\'s position changes', async () => {
        await clickPane(page);
        const rocket = byName(await canvas(page), 'RocketA1XL');
        if (!rocket) throw new Error('setup missing: no RocketA1XL node');
        await pickNode(page, rocket.vid);
        await waitUntil(page, (sel: string) => (document.querySelector(`${sel} .mlm-selection__header`)?.textContent ?? '').trim().startsWith('RocketA1XL'), SEL, 5000);
        await page.locator(`${SEL} button.mlm-selection__instantiate`).click({ timeout: 10000 });
        const form = `${SEL} .mlm-instantiate`;
        await page.locator(`${form} select.mlm-instantiate__target`).selectOption({ label: 'O3' }).catch(() => {});
        await page.locator(`${form} input.mlm-instantiate__name`).fill('Frame134123b');
        before = await settledCanvas(page, 13, 5000);
        await page.locator(`${form} button.mlm-instantiate__submit`).click();
        await mlmIdle(page);
        const r = await readUntil(page, (x) => Object.values(x).some((e) => e.cls === 'Clabject' && e.name === 'Frame134123b'), 20000);
        const fb = Object.values(r.els).find((e) => e.cls === 'Clabject' && e.name === 'Frame134123b');
        if (fb) made = { id: fb.id, slots: [...(fb.features ?? [])] };
        const after = await settledCanvas(page, 14, 15000);
        h1 = await historyLength(page);
        const others = moved(before, after);
        return [!!fb && !!byName(after, 'Frame134123b') && before.length === 13 && others.length === 0, JSON.stringify({ created: made, nodes: after.length, othersMoved: others })];
    });

    await step('S7Y R-30 the new node Frame134123b lies in O3\'s row: its top within [min top, max bottom] of O3\'s existing nodes, its x right of the rightmost of them, and it overlaps no node on the canvas', async () => {
        const after = await canvas(page);
        const nb = byName(after, 'Frame134123b');
        if (!nb) throw new Error('setup missing: no node for Frame134123b');
        const row = ofLevel(before, 3);
        const minTop = Math.min(...row.map((b) => b.y)), maxBottom = Math.max(...row.map((b) => b.y + b.h)), right = Math.max(...row.map((b) => b.x + b.w));
        const hit = after.filter((b) => b.eid !== nb.eid && overlaps(nb, b)).map((b) => b.name);
        const ok = row.length === 3 && nb.y >= minTop && nb.y <= maxBottom && nb.x > right && hit.length === 0;
        return [ok, JSON.stringify({ node: nb, row3: { minTop, maxBottom, right, n: row.length }, overlaps: hit })];
    });

    await step('S7Y R-33 (regression, FR-6.5) Frame134123b has one slot (serialNumber, no value) and exactly one WF-12 is reported on it', async () => {
        if (!made) throw new Error('setup missing: Frame134123b');
        const els = await read(page);
        const slots = made.slots.map((s) => els[s]).filter(Boolean);
        const wf12 = (await records(page)).filter((r) => r.rule === 'WF-12' && made!.slots.includes(r.element));
        return [slots.length === 1 && slots[0].name === 'serialNumber' && (slots[0].value ?? null) === null && wf12.length === 1, JSON.stringify({ slots: slots.map((s) => [s.name, s.value ?? null]), wf12: wf12.length })];
    });

    await step('S7Y R-32 R-33 after a pane click, one Ctrl+Z removes Frame134123b with its slot (one undo step: the history shrinks by one) and every other node keeps its position', async () => {
        if (!made) throw new Error('setup missing: Frame134123b');
        const ids = [made.id, ...made.slots];
        await clickPane(page);
        await page.keyboard.press(`${MOD}+z`);
        const gone = await waitUntil(page, (xs: string[]) => xs.every((x) => !(window as any).store.getState().idlookup[x]), ids, 20000);
        await page.waitForTimeout(1000);
        const h2 = await historyLength(page);
        const after = await settledCanvas(page, 13, 8000);
        const others = moved(before, after);
        return [gone && h2 === h1 - 1 && !byName(after, 'Frame134123b') && others.length === 0, JSON.stringify({ gone, hist: `${h1} -> ${h2}`, nodes: after.length, othersMoved: others })];
    });
}

async function main(): Promise<number> {
    controls();
    const { browser, page } = await launch();
    page.on('pageerror', () => { pageErrors++; });
    try {
        await run(page);
    } catch (e) {
        check('s7Layout ran to the end', false, e instanceof Error ? e.stack ?? e.message : String(e));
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
