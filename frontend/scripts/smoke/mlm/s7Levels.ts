/**
 * s7Levels.ts -- slice S7 E2E, Task 22a (FR-1.2): select a level and edit its potency.
 * Requirements: thesis/runs/S7-M2/01-requirements.md R-05 to R-21 (the E2E parts), R-38, R-39; test plan
 * thesis/runs/S7-M2/03-tests.md. Design 02-design.md §3.1.
 *
 * Part A runs on a new MLM project (O0 only, no type, no potency; FR-1.1), opened through the dashboard dialog as
 * s6Panel.ts opens it: the FR-1.2 sequence (row click, level inspector, potency (1, 1, 3), one Undo), the partial and
 * free potencies of O0, then O1 ("+ level", through the UI) and Bicycle (createTopClabject, setup) for the selection
 * rules of C1 (row click and canvas selection of a level, clabject selection, pane click, a level with no vertex) and
 * C9 (selecting a level closes an open form).
 * Part B runs on a second MLM project with BC1 (requirements §1.1, 8 clabjects, no Customer) built through the shell, as
 * s6Panel.ts buildBc1 builds it (setup, not under test): R-38, R-12 on BC1, R-18 (O0 to (1, 1, 4) and one Undo),
 * R-20/R-21 (the bound on O1: the outcome found is printed as `R-20 OUTCOME a|b`) and the R-39 regression.
 * Every check drives the column and the canvas with real clicks and typing, and reads the result from the column's DOM,
 * the canvas DOM, the window events (registry.ts SELECT_NODE, CANVAS_SELECTION_CHANGED) and the store
 * (deepModelReader.readDeepModel; statehistory for the undo history). Undo is armed with lib.ts clickPane (a real gesture).
 * Negative controls (P12): the "one SELECT_NODE" predicate must reject two events; the "no clabject controls"
 * predicate must reject an inspector with an Instantiate button; the BC1 level-list predicate must reject O1 before O0;
 * the R-20 outcome classifier must reject a refusal shown together with a stored raise; and, live in Part A's R-08 step,
 * the empty-pane criterion must reject a point on O1's node (07-test-recheck-r08.md).
 *
 * Expected on the branch head once S7 is in: only PASS lines, five `CONTROL ok ...` lines and
 * `SUMMARY pass=22 fail=0 controls_ok=5 controls_broken=0`, exit 0. S7_ONLY=A,B runs only those parts (without Part A,
 * the R-08 control does not run: controls_ok=4).
 *
 *   PROBE_URL=http://localhost:3077 MLM_BROWSER=msedge \
 *     node --disable-warning=ExperimentalWarning --experimental-strip-types scripts/smoke/mlm/s7Levels.ts
 */
import type { Page } from '@playwright/test';
import { URL, WAIT_MS, check, clickPane, control, launch, summary } from './lib.ts';

const EX = '/src/components/mlm/shell/executor.ts';
const ED = '/src/components/mlm/shell/edits.ts';
const RD = '/src/components/mlm/shell/deepModelReader.ts';
const REG = '/src/events/registry.ts';
const TAB = '.dock-tabpane-active .mlm-tab';
const COL = '.dock-tabpane-active .mlm-column';
const LEVELS = `${COL} [data-section="Levels"]`;
const SEL = `${COL} [data-section="Selection"]`;
const PROB = `${COL} [data-section="Problems"]`;
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

type Pot = { start: number | null; end: number | null; depth: number | null };
type El = { id: string; cls: string; name: string; pot: Pot; types: string[]; container: string | null; level?: number; elements?: string[]; features?: string[] };
type Els = Record<string, El>;

const I: Record<string, string> = {};
const need = (k: string): string => { if (!I[k]) throw new Error(`setup missing: ${k}`); return I[k]; };
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const potIs = (p: Pot | undefined, s: number | null, e: number | null, d: number | null) => !!p && p.start === s && p.end === e && p.depth === d;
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

const levelNamed = (els: Els, name: string) => Object.values(els).find((e) => e.cls === 'Model' && e.name === name);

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

// ---------------------------------------------------------------- column helpers

async function levelRows(page: Page): Promise<{ name: string; text: string }[]> {
    return page.evaluate((sel: string) => [...document.querySelectorAll(`${sel} .mlm-levels__level`)]
        .map((e) => ({ name: e.getAttribute('data-name') ?? '', text: (e.textContent ?? '').replace(/\s+/g, ' ').trim() })), LEVELS);
}
const rowText = async (page: Page, name: string) => (await levelRows(page)).find((r) => r.name === name)?.text ?? null;

async function pickLevel(page: Page, name: string): Promise<void> {
    await page.locator(`${LEVELS} .mlm-levels__level[data-name="${name}"]`).first().click({ timeout: 10000 });
    await page.waitForTimeout(300);
}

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

/** The Levels section's current level as the user sees it: the palette heading "Create on <level>" when a palette is
 *  shown; otherwise "O0" when "+ untyped clabject" is offered (it is offered on O0 only, R-TYP-5); otherwise null.
 *  (No document names a current-level marker on the row; 03-tests.md §6 Q-1.) */
async function currentLevel(page: Page): Promise<string | null> {
    const p = await palette(page);
    const m = p ? /^Create on (.+)$/.exec(p.heading) : null;
    if (m) return m[1];
    const untyped = page.locator(`${LEVELS} button.mlm-levels__add-untyped`);
    if ((await untyped.count()) && (await untyped.first().isVisible())) return 'O0';
    return null;
}

/** The Selection section as the user sees it, with the clabject-only controls counted. */
async function inspector(page: Page): Promise<{ header: string; pot: string[]; potText: string; refusal: string; potInputs: number; instantiate: number; addAttribute: number; fields: number; checkboxes: number; abstractLike: number; forms: { instantiate: number; addAttribute: number } }> {
    return page.evaluate((sel: string) => {
        const root = document.querySelector(sel);
        const t = (e: Element | null | undefined) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
        const n = (q: string) => root?.querySelectorAll(q).length ?? 0;
        return {
            header: t(root?.querySelector('.mlm-selection__header')),
            pot: [...(root?.querySelectorAll('.mlm-selection__potency input[data-part]') ?? [])].map((e) => (e as HTMLInputElement).value),
            potText: t(root?.querySelector('.mlm-selection__potency .mlm-potency__text')),
            refusal: t(root?.querySelector('.mlm-selection__potency .mlm-potency__refusal')),
            potInputs: n('.mlm-selection__potency input[data-part]'),
            instantiate: n('button.mlm-selection__instantiate'),
            addAttribute: n('button.mlm-selection__add-attribute'),
            fields: n('.mlm-field'),
            checkboxes: n('input[type="checkbox"]'),
            abstractLike: n('[class*="abstract"]'),
            forms: { instantiate: n('.mlm-instantiate'), addAttribute: n('.mlm-add-attribute') },
        };
    }, SEL);
}
type Insp = Awaited<ReturnType<typeof inspector>>;
/** R-13: the level inspector shows the potency editor and none of the clabject controls. */
const levelInspectorOnly = (v: Insp) => v.potInputs === 3 && v.instantiate === 0 && v.addAttribute === 0 && v.fields === 0 && v.checkboxes === 0 && v.abstractLike === 0;

async function typePotency(page: Page, s: string, e: string, d: string): Promise<void> {
    const base = `${SEL} .mlm-selection__potency`;
    await page.locator(`${base} input[data-part="start"]`).fill(s);
    await page.locator(`${base} input[data-part="end"]`).fill(e);
    await page.locator(`${base} input[data-part="depth"]`).fill(d);
    await page.locator(`${base} input[data-part="depth"]`).press('Enter');
    await page.waitForTimeout(600);
}

async function problemRecords(page: Page): Promise<{ rule: string; element: string }[]> {
    return page.evaluate((sel: string) => [...document.querySelectorAll(`${sel} .mlm-problems__record`)]
        .map((e) => ({ rule: e.getAttribute('data-rule') ?? '', element: e.getAttribute('data-element') ?? '' })), PROB);
}

// ---------------------------------------------------------------- canvas helpers (as s6Panel.ts)

async function vertexOf(page: Page, elementId: string): Promise<string | null> {
    return page.evaluate((e: string) => {
        const idl = (window as any).store.getState().idlookup as Record<string, any>;
        return (Object.values(idl).find((d: any) => d?.className === 'DVertex' && d.model === e) as any)?.id ?? null;
    }, elementId);
}

async function nodeOf(page: Page, elementId: string): Promise<string> {
    const vid = await page.evaluate((a: string[]) => {
        const idl = (window as any).store.getState().idlookup as Record<string, any>;
        const ids = [...document.querySelectorAll(`${a[0]} .react-flow__node`)].map((e) => e.getAttribute('data-id') ?? '');
        return ids.find((x) => idl[x]?.className === 'DVertex' && idl[x].model === a[1]) ?? null;
    }, [TAB, elementId]);
    return `${TAB} .react-flow__node[data-id="${vid ?? 'no-node-for-' + elementId}"]`;
}

async function selectedNodeIds(page: Page): Promise<string[]> {
    return page.evaluate((tab: string) => [...document.querySelectorAll(`${tab} .react-flow__node.selected`)].map((e) => e.getAttribute('data-id') ?? ''), TAB);
}

type PaneProbe = {
    point: { x: number; y: number } | null; empty: boolean; under: string;
    fixed: { x: number; y: number; under: string } | null; viewport: string;
    nodes: { name: string; x: number; y: number; w: number; h: number }[];
};

/** R-08 (07-test-recheck-r08.md): the empty-pane criterion, in one place. A viewport point is empty when
 *  document.elementFromPoint is the active tab's .react-flow__pane element itself, at the point and 8 px to each side
 *  of it: a node, an edge, an edge label, the minimap, the controls or an overlay is not empty. With `at` it judges that
 *  point (`empty`, `under`); without, `point` is the first empty point of a 20 px grid over the visible pane, or null.
 *  It also reports what lies under lib.ts clickPane's fixed point (pane + (50, 50)), the viewport transform and the
 *  nodes' flow boxes, so that the step's detail shows the setup it ran on. */
async function paneProbe(page: Page, at?: { x: number; y: number }): Promise<PaneProbe> {
    return page.evaluate((a: { tab: string; at: { x: number; y: number } | null }) => {
        const idl = (window as any).store?.getState?.().idlookup ?? {};
        const pane = document.querySelector(`${a.tab} .react-flow__pane`) as HTMLElement | null;
        const nameOf = (vid: string): string => idl[idl[vid]?.model]?.name ?? vid;
        const under = (u: number, v: number): string => {
            const el = document.elementFromPoint(u, v);
            if (!el) return 'nothing';
            if (el === pane) return 'pane';
            const n = el.closest('.react-flow__node');
            if (n) return `node ${nameOf(n.getAttribute('data-id') ?? '')}`;
            const e = el.closest('.react-flow__edge');
            if (e) return `edge ${e.getAttribute('data-id') ?? ''}`;
            if (el.closest('.react-flow__edgelabel-renderer')) return 'edge label';
            return `${el.tagName.toLowerCase()}.${(typeof el.className === 'string' ? el.className : '').trim().split(/\s+/).slice(0, 2).join('.')}`;
        };
        const empty = (u: number, v: number): boolean => !!pane && [[0, 0], [8, 0], [-8, 0], [0, 8], [0, -8]].every(([du, dv]) => document.elementFromPoint(u + du, v + dv) === pane);
        const vp = (document.querySelector(`${a.tab} .react-flow__viewport`) as HTMLElement | null)?.style.transform ?? '';
        const nodes = [...document.querySelectorAll(`${a.tab} .react-flow__node`)].map((el) => {
            const h = el as HTMLElement;
            const m = /translate\(\s*(-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(h.style.transform) ?? [];
            return { name: nameOf(h.getAttribute('data-id') ?? ''), x: Math.round(Number(m[1])), y: Math.round(Number(m[2])), w: h.offsetWidth, h: h.offsetHeight };
        });
        const r = pane?.getBoundingClientRect() ?? null;
        const fixed = r ? { x: Math.round(r.left + 50), y: Math.round(r.top + 50), under: under(r.left + 50, r.top + 50) } : null;
        if (a.at) return { point: a.at, empty: empty(a.at.x, a.at.y), under: under(a.at.x, a.at.y), fixed, viewport: vp, nodes };
        let point: { x: number; y: number } | null = null;
        if (r) {
            for (let v = Math.round(r.top + 20); v < r.bottom - 20 && !point; v += 20) {
                for (let u = Math.round(r.left + 20); u < r.right - 20; u += 20) {
                    if (empty(u, v)) { point = { x: u, y: v }; break; }
                }
            }
        }
        return { point, empty: !!point, under: point ? under(point.x, point.y) : 'no empty point', fixed, viewport: vp, nodes };
    }, { tab: TAB, at: at ?? null });
}

/** Waits (at most 3 s) until the canvas viewport transform is the same in two reads 300 ms apart: a row click
 *  (SELECT_NODE) can move the view, and R-08 measures its pane point after that move. */
async function viewportSettled(page: Page): Promise<void> {
    const vp = () => page.evaluate((tab: string) => (document.querySelector(`${tab} .react-flow__viewport`) as HTMLElement | null)?.style.transform ?? '', TAB);
    let last = await vp();
    for (let i = 0; i < 10; i++) {
        await page.waitForTimeout(300);
        const now = await vp();
        if (now === last) return;
        last = now;
    }
}

async function closeMenus(page: Page): Promise<void> {
    await page.keyboard.press('Escape');
    if (await page.locator('.context-menu').count()) {
        const col = await page.locator(COL).first().boundingBox();
        if (col) await page.mouse.click(col.x + 4, col.y + col.height - 4);
    }
    await waitUntil(page, () => !document.querySelector('.context-menu'), undefined, 3000);
}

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

/** Selects a node with a real click near its bottom edge (away from the name editor). */
async function pickNode(page: Page, id: string): Promise<void> {
    if (await page.locator('.context-menu .context-menu__item').count()) await closeMenus(page);
    const pt = await nodePoint(page, id, (b) => ({ x: b.x + b.width / 2, y: b.y + b.height - 6 }));
    await page.mouse.click(pt.x, pt.y);
    await page.waitForTimeout(500);
}

/** Records the details of SELECT_NODE and CANVAS_SELECTION_CHANGED from now on (names from events/registry.ts). */
async function recordEvents(page: Page): Promise<void> {
    await page.evaluate(async (reg: string) => {
        const w = window as any;
        const r = await import(reg);
        const E = r.JjodelEvents;
        w.__s7ev = { select: [], canvas: [] };
        if (!w.__s7evOn) {
            w.__s7evOn = true;
            window.addEventListener(E.SELECT_NODE, (e: Event) => w.__s7ev.select.push(JSON.parse(JSON.stringify((e as CustomEvent).detail ?? null))));
            window.addEventListener(E.CANVAS_SELECTION_CHANGED, (e: Event) => w.__s7ev.canvas.push(JSON.parse(JSON.stringify((e as CustomEvent).detail ?? null))));
        }
    }, REG);
}
async function events(page: Page): Promise<{ select: unknown[]; canvas: { modelId?: string; nodeIds?: string[]; elementIds?: string[] }[] }> {
    return page.evaluate(() => (window as any).__s7ev ?? { select: [], canvas: [] });
}
/** R-05: exactly one SELECT_NODE, and it names the vertex. */
const oneSelectNodeFor = (select: unknown[], vid: string) => select.length === 1 && JSON.stringify(select[0]).includes(vid);

// ---------------------------------------------------------------- projects and BC1 (as s6Panel.ts)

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
    return [!!I.O0, JSON.stringify({ pid, deep, O0: I.O0 ?? null, pot: o0?.pot ?? null })];
}

/** BC1 as requirements §1.1 (no Customer), built through the shell as s6Panel.ts buildBc1 builds it. */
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
        const names = ['O0', 'O1', 'O2', 'O3', 'Bicycle', 'Component', 'RacingBike', 'RacingFrame', 'ChallengerA2XL', 'RocketA1XL', 'Bike134123', 'Frame134123'];
        const ids: Record<string, string | null> = Object.fromEntries(names.map((n) => [n, find(n)]));
        const els = [...dm().elements.values()] as any[];
        return { failed, ids, counts: { levels: els.filter((e) => e.cls === 'Model').length, clabjects: els.filter((e) => e.cls === 'Clabject').length } };
    }, { ex: EX, ed: ED, rd: RD, deep: need('deep') });
    Object.assign(I, Object.fromEntries(Object.entries(built.ids).filter(([, v]) => !!v)));
    await mlmIdle(page);
    await page.waitForTimeout(1500);
    const ok = built.failed.length === 0 && built.counts.levels === 4 && built.counts.clabjects === 8;
    return [ok, JSON.stringify({ failed: built.failed, counts: built.counts })];
}

// ---------------------------------------------------------------- predicates (with their controls)

/** R-38: the level rows read exactly O0..O3 with BC1's potencies, in this order. */
const bc1Levels = (rows: { name: string; text: string }[]) => eq(rows.map((r) => r.text), ['O0 1-1-3', 'O1 1-1-2', 'O2 1-1-1', 'O3 1-1-0']);
const R20_TEXT = "'O1' has potency 1-1-3, more than its type 'O0' allows";
/** R-20: (a) refused with WF-10's text and nothing stored; (b) stored and no refusal; anything else is no clean outcome. */
function r20Outcome(refusal: string, pot: Pot | undefined): 'a' | 'b' | null {
    if (refusal.includes(R20_TEXT) && potIs(pot, 1, 1, 2)) return 'a';
    if (refusal === '' && potIs(pot, 1, 1, 3)) return 'b';
    return null;
}

function controls(): void {
    control('negative control (P12): the R-05 "one SELECT_NODE for the vertex" predicate accepts two events', oneSelectNodeFor([{ id: 'vX' }, { id: 'vX' }], 'vX'));
    control('negative control (P12): the R-13 "level inspector only" predicate accepts an inspector with an Instantiate button',
        levelInspectorOnly({ header: 'O0', pot: ['', '', ''], potText: '', refusal: '', potInputs: 3, instantiate: 1, addAttribute: 0, fields: 0, checkboxes: 0, abstractLike: 0, forms: { instantiate: 0, addAttribute: 0 } }));
    control('negative control (P12): the R-38 level-list predicate accepts O1 before O0',
        bc1Levels([{ name: 'O1', text: 'O1 1-1-2' }, { name: 'O0', text: 'O0 1-1-3' }, { name: 'O2', text: 'O2 1-1-1' }, { name: 'O3', text: 'O3 1-1-0' }]));
    control('negative control (P12): the R-20 outcome classifier accepts a refusal shown together with a stored (1, 1, 3)',
        r20Outcome(`${R20_TEXT} (1-1-2).`, { start: 1, end: 1, depth: 3 }) !== null);
}

// ---------------------------------------------------------------- Part A: a new MLM project

async function partA(page: Page): Promise<void> {
    if (!(await step('S7L A setup: a new MLM project opens in the MLM tab with O0 (no type, no potency)', async () => {
        const [ok, d] = await openProjectWithDeep(page, `S7L_A_${Date.now()}`);
        const o0 = ok ? (await read(page))[need('O0')] : undefined;
        return [ok && potIs(o0?.pot, null, null, null) && (o0?.types ?? ['x']).length === 0, d];
    }))) return;

    await step('S7L R-05 click O0\'s row: exactly one SELECT_NODE with O0\'s vertex id, the canvas selects O0\'s node (CANVAS_SELECTION_CHANGED names O0), the Selection section shows O0\'s level inspector, O0 is the current level', async () => {
        const vid = await vertexOf(page, need('O0'));
        if (!vid) throw new Error('setup missing: O0 has no vertex');
        await recordEvents(page);
        await pickLevel(page, 'O0');
        const canvasOk = await waitUntil(page, (a: { tab: string; vid: string }) => [...document.querySelectorAll(`${a.tab} .react-flow__node.selected`)].map((e) => e.getAttribute('data-id')).join(',') === a.vid, { tab: TAB, vid }, 5000);
        await page.waitForTimeout(500);
        const ev = await events(page);
        const lastCanvas = ev.canvas[ev.canvas.length - 1];
        const v = await inspector(page);
        const cur = await currentLevel(page);
        const ok = oneSelectNodeFor(ev.select, vid) && canvasOk && (lastCanvas?.elementIds ?? [])[0] === need('O0') && v.header === 'O0' && v.potInputs === 3 && cur === 'O0';
        return [ok, JSON.stringify({ vid, select: ev.select, lastCanvas, selected: await selectedNodeIds(page), header: v.header, potInputs: v.potInputs, current: cur })];
    });

    await step('S7L R-11 R-13 the level inspector of O0: header "O0", the potency editor (three inputs and its text), and no abstract flag, no "Instantiate…", no field rows, no "+ attribute"', async () => {
        const v = await inspector(page);
        const textShown = await page.locator(`${SEL} .mlm-selection__potency .mlm-potency__text`).count();
        return [v.header === 'O0' && levelInspectorOnly(v) && textShown === 1, JSON.stringify({ ...v, textShown })];
    });

    await step('S7L R-14 R-16 after a pane click, O0\'s row again, potency 1 1 3: stored (1, 1, 3); inputs 1 1 3 and text 1-1-3; O0\'s row reads "O0 1-1-3"; the Problems section has no record; the undo history grows by exactly one', async () => {
        await clickPane(page);
        await pickLevel(page, 'O0');
        const h0 = await historyLength(page);
        await typePotency(page, '1', '1', '3');
        const { els, ok } = await readUntil(page, (x) => potIs(x[need('O0')]?.pot, 1, 1, 3), 10000);
        await page.waitForTimeout(1500); // the live check (FR-11) and the 300 ms commit settle
        const v = await inspector(page);
        const row = await rowText(page, 'O0');
        const recs = await problemRecords(page);
        const h1 = await historyLength(page);
        I.h1 = String(h1);
        const good = ok && eq(v.pot, ['1', '1', '3']) && v.potText === '1-1-3' && row === 'O0 1-1-3' && recs.length === 0 && h1 === h0 + 1;
        return [good, JSON.stringify({ pot: els[need('O0')]?.pot, inputs: v.pot, text: v.potText, refusal: v.refusal, row, records: recs, hist: `${h0} -> ${h1}` })];
    });

    await step('S7L R-15 after a pane click, one Ctrl+Z: O0 has no potency again; its row and (after selecting O0 again) the inspector show none; the history shrinks by one', async () => {
        await clickPane(page);
        await page.keyboard.press(`${MOD}+z`);
        const { els, ok } = await readUntil(page, (x) => potIs(x[need('O0')]?.pot, null, null, null), 10000);
        await page.waitForTimeout(800);
        const row = await rowText(page, 'O0');
        await pickLevel(page, 'O0');
        const v = await inspector(page);
        const h2 = await historyLength(page);
        const good = ok && row !== null && !/\d+-\d+-\d+/.test(row) && row.startsWith('O0') && eq(v.pot, ['', '', '']) && !/\d+-\d+-\d+/.test(v.potText) && h2 === Number(need('h1')) - 1;
        return [good, JSON.stringify({ pot: els[need('O0')]?.pot, row, inputs: v.pot, text: v.potText, hist: `${need('h1')} -> ${h2}` })];
    });

    await step('S7L R-17 a partial potency 1 - - on O0 is stored, not refused, and WF-9 reports it on O0; clearing all three stores none and the WF-9 record goes', async () => {
        await pickLevel(page, 'O0');
        await typePotency(page, '1', '', '');
        const part = await readUntil(page, (x) => potIs(x[need('O0')]?.pot, 1, null, null), 10000);
        const wf9 = await waitUntil(page, (a: { sel: string; o0: string }) => !!document.querySelector(`${a.sel} .mlm-problems__record[data-rule="WF-9"][data-element="${a.o0}"]`), { sel: PROB, o0: need('O0') }, 8000);
        const refusal = (await inspector(page)).refusal;
        await typePotency(page, '', '', '');
        const cleared = await readUntil(page, (x) => potIs(x[need('O0')]?.pot, null, null, null), 10000);
        const gone = await waitUntil(page, (a: { sel: string; o0: string }) => !document.querySelector(`${a.sel} .mlm-problems__record[data-rule="WF-9"][data-element="${a.o0}"]`), { sel: PROB, o0: need('O0') }, 8000);
        return [part.ok && wf9 && refusal === '' && cleared.ok && gone, JSON.stringify({ partial: part.els[need('O0')]?.pot, wf9, refusal, cleared: cleared.els[need('O0')]?.pot, gone })];
    });

    await step('S7L R-19 O0 (untyped) is never refused: 9 9 9 is stored with no refusal; then 1 1 3 is stored', async () => {
        await pickLevel(page, 'O0');
        await typePotency(page, '9', '9', '9');
        const nine = await readUntil(page, (x) => potIs(x[need('O0')]?.pot, 9, 9, 9), 10000);
        const refusal = (await inspector(page)).refusal;
        await typePotency(page, '1', '1', '3');
        const back = await readUntil(page, (x) => potIs(x[need('O0')]?.pot, 1, 1, 3), 10000);
        return [nine.ok && refusal === '' && back.ok, JSON.stringify({ nine: nine.els[need('O0')]?.pot, refusal, back: back.els[need('O0')]?.pot })];
    });

    if (!(await step('S7L A setup 2: with O0 selected, "+ level" adds O1; Bicycle (1, 1, 2) on O0 (createTopClabject); Auto layout', async () => {
        await pickLevel(page, 'O0');
        await page.locator(`${LEVELS} button.mlm-levels__add-level`).first().click({ timeout: 10000 });
        await mlmIdle(page);
        const o1 = await readUntil(page, (x) => !!levelNamed(x, 'O1'));
        const l1 = levelNamed(o1.els, 'O1');
        if (l1) I.O1 = l1.id;
        const r = await page.evaluate(async (a: { ed: string; deep: string; o0: string }) => {
            const ed = await import(a.ed);
            return ed.createTopClabject(a.deep, { levelId: a.o0, name: 'Bicycle', pot: { start: 1, end: 1, depth: 2 } });
        }, { ed: ED, deep: need('deep'), o0: need('O0') });
        await mlmIdle(page);
        const b = await readUntil(page, (x) => Object.values(x).some((e) => e.cls === 'Clabject' && e.name === 'Bicycle'));
        const bike = Object.values(b.els).find((e) => e.cls === 'Clabject' && e.name === 'Bicycle');
        if (bike) I.Bicycle = bike.id;
        await page.waitForTimeout(1500);
        await relayout(page);
        return [!!l1 && !!bike && r?.ok === true, JSON.stringify({ O1: l1?.id ?? null, Bicycle: bike?.id ?? null, r })];
    }))) return;

    await step('S7L R-12 click O1\'s row: the level inspector\'s header reads "O1 : O0"', async () => {
        await pickLevel(page, 'O1');
        const v = await inspector(page);
        return [v.header === 'O1 : O0' && levelInspectorOnly(v), JSON.stringify(v)];
    });

    await step('S7L R-06 with O1 current, select O0\'s node on the canvas: the Selection section shows O0\'s level inspector and O0 becomes the current level', async () => {
        await pickLevel(page, 'O1');
        const before = await currentLevel(page);
        await pickNode(page, need('O0'));
        const shown = await waitUntil(page, (sel: string) => (document.querySelector(`${sel} .mlm-selection__header`)?.textContent ?? '').trim() === 'O0', SEL, 5000);
        const v = await inspector(page);
        const after = await currentLevel(page);
        return [before === 'O1' && shown && levelInspectorOnly(v) && after === 'O0', JSON.stringify({ before, header: v.header, after })];
    });

    await step('S7L R-10 a level made current by the canvas (O1\'s node) or by its row (O0) is the level "+ level" and the palette refer to: palette "Create on O1" offering Bicycle and no "+ untyped clabject"; then O0 offers "+ untyped clabject"', async () => {
        await pickNode(page, need('O1'));
        await page.waitForTimeout(300);
        const p1 = await palette(page);
        const untyped1 = (await page.locator(`${LEVELS} button.mlm-levels__add-untyped`).count()) > 0 && await page.locator(`${LEVELS} button.mlm-levels__add-untyped`).first().isVisible();
        await pickLevel(page, 'O0');
        const untyped0 = (await page.locator(`${LEVELS} button.mlm-levels__add-untyped`).count()) > 0 && await page.locator(`${LEVELS} button.mlm-levels__add-untyped`).first().isVisible();
        const p0 = await palette(page);
        const ok = !!p1 && p1.heading === 'Create on O1' && eq(p1.names, ['Bicycle']) && !untyped1 && untyped0 && (p0 === null || p0.heading === 'Create on O0');
        return [ok, JSON.stringify({ p1, untyped1, untyped0, p0 })];
    });

    await step('S7L R-07 with O1 current (row), select the clabject Bicycle (on O0) on the canvas: the Selection section shows Bicycle and the current level stays O1', async () => {
        await pickLevel(page, 'O1');
        await pickNode(page, need('Bicycle'));
        const shown = await waitUntil(page, (sel: string) => (document.querySelector(`${sel} .mlm-selection__header`)?.textContent ?? '').trim().startsWith('Bicycle'), SEL, 5000);
        const v = await inspector(page);
        const cur = await currentLevel(page);
        return [shown && cur === 'O1', JSON.stringify({ header: v.header, current: cur })];
    });

    await step('S7L R-13a an open Instantiate form closes when O0\'s row is clicked, and an open "+ attribute" form closes when O1\'s node is selected; neither is open again when Bicycle is selected again', async () => {
        await pickNode(page, need('Bicycle'));
        await page.locator(`${SEL} button.mlm-selection__instantiate`).click({ timeout: 10000 });
        const instOpen = await waitUntil(page, (sel: string) => !!document.querySelector(`${sel} .mlm-instantiate`), SEL, 5000);
        await pickLevel(page, 'O0');
        const a = await inspector(page);
        await pickNode(page, need('Bicycle'));
        const instAgain = (await inspector(page)).forms.instantiate;
        await page.locator(`${SEL} button.mlm-selection__add-attribute`).click({ timeout: 10000 });
        const addOpen = await waitUntil(page, (sel: string) => !!document.querySelector(`${sel} .mlm-add-attribute`), SEL, 5000);
        await pickNode(page, need('O1'));
        const b = await inspector(page);
        await pickNode(page, need('Bicycle'));
        const addAgain = (await inspector(page)).forms.addAttribute;
        const ok = instOpen && a.header === 'O0' && a.forms.instantiate === 0 && instAgain === 0 && addOpen && b.header === 'O1 : O0' && b.forms.addAttribute === 0 && addAgain === 0;
        return [ok, JSON.stringify({ instOpen, afterRow: { header: a.header, forms: a.forms }, instAgain, addOpen, afterNode: { header: b.header, forms: b.forms }, addAgain })];
    });

    // R-08 re-check (thesis/runs/S7-M2/07-test-recheck-r08.md; Elias's choices C14, C15): the click goes to a measured
    // empty pane point, not to lib.ts clickPane's fixed pane + (50, 50), which the band layout puts on a node.
    await step('S7L R-08 with O1 selected (row), a click on the empty canvas pane (a measured point where elementFromPoint is the pane itself): the selection is empty and the current level stays O1', async () => {
        await pickLevel(page, 'O1');
        await viewportSettled(page);
        const before = await inspector(page);
        const found = await paneProbe(page);
        // P12 control, live: the same criterion must reject a point on O1's node (here the centre of its box).
        const o1 = await page.locator(await nodeOf(page, need('O1'))).first().boundingBox();
        const onNode = o1 ? await paneProbe(page, { x: Math.round(o1.x + o1.width / 2), y: Math.round(o1.y + o1.height / 2) }) : null;
        control('negative control (P12): the R-08 empty-pane criterion accepts a point on O1\'s node', !onNode || onNode.empty || !onNode.under.startsWith('node '),
            JSON.stringify({ under: onNode?.under ?? 'no node box for O1' }));
        if (!found.point) throw new Error(`setup missing: no empty pane point ${JSON.stringify({ fixed: found.fixed, viewport: found.viewport, nodes: found.nodes })}`);
        const at = await paneProbe(page, found.point);
        if (!at.empty) throw new Error(`setup missing: the pane point ${JSON.stringify(found.point)} is no longer empty (${at.under})`);
        await page.mouse.click(found.point.x, found.point.y);
        await page.waitForTimeout(500);
        const v = await inspector(page);
        const cur = await currentLevel(page);
        return [before.header === 'O1 : O0' && v.header === '' && v.potInputs === 0 && cur === 'O1', JSON.stringify({ before: before.header, after: v.header, potInputs: v.potInputs, current: cur, selected: await selectedNodeIds(page), click: { ...found.point, under: at.under }, clickPaneFixedPoint: found.fixed, viewport: found.viewport, nodes: found.nodes })];
    });

    // R-09 (a level with no vertex) has no E2E step: Elias's choice C13 (2026-12-10; 02-design.md §3.1 amendment,
    // thesis/runs/S7-M2/05-test-recheck.md). No user path reaches a level without a vertex: with the MLM tab open, a
    // level's deleted vertex is drawn again within 1.5 s. The row-click decision is the pure levelRowClick, covered on
    // both branches by src/components/mlm/__tests__/useMlmSelection.test.ts ("levelRowClick").
}

// ---------------------------------------------------------------- Part B: BC1

async function partB(page: Page): Promise<void> {
    if (!(await step('S7L B setup: a new MLM project with BC1 (requirements §1.1, no Customer) built through the shell; Auto layout', async () => {
        const [ok, d] = await openProjectWithDeep(page, `S7L_B_${Date.now()}`);
        if (!ok) return [false, d];
        const r = await buildBc1(page);
        await relayout(page);
        return r;
    }))) return;

    await step('S7L R-38 BC1: the Levels section lists O0 1-1-3, O1 1-1-2, O2 1-1-1, O3 1-1-0; O0\'s row shows a potency inspector; no palette of linguistic metaclasses in the MLM tab', async () => {
        await waitUntil(page, (sel: string) => document.querySelectorAll(`${sel} .mlm-levels__level`).length === 4, LEVELS, 20000);
        const rows = await levelRows(page);
        await pickLevel(page, 'O0');
        const v = await inspector(page);
        const linguistic = await page.locator(`${TAB} .editor-v2-palette`).count();
        return [bc1Levels(rows) && v.potInputs === 3 && eq(v.pot, ['1', '1', '3']) && linguistic === 0, JSON.stringify({ rows, pot: v.pot, linguistic })];
    });

    await step('S7L R-12 BC1: O3\'s row -> the level inspector\'s header reads "O3 : O2"; O0\'s reads "O0"', async () => {
        await pickLevel(page, 'O3');
        const h3 = (await inspector(page)).header;
        await pickLevel(page, 'O0');
        const h0 = (await inspector(page)).header;
        return [h3 === 'O3 : O2' && h0 === 'O0', JSON.stringify({ h3, h0 })];
    });

    await step('S7L R-18 BC1: after a pane click, O0 set to 1 1 4: stored (1, 1, 4), inputs 1 1 4, text 1-1-4, row "O0 1-1-4"; one undo entry', async () => {
        await clickPane(page);
        await pickLevel(page, 'O0');
        const h0 = await historyLength(page);
        await typePotency(page, '1', '1', '4');
        const { els, ok } = await readUntil(page, (x) => potIs(x[need('O0')]?.pot, 1, 1, 4), 10000);
        await page.waitForTimeout(1000);
        const v = await inspector(page);
        const row = await rowText(page, 'O0');
        const h1 = await historyLength(page);
        I.h1 = String(h1);
        return [ok && eq(v.pot, ['1', '1', '4']) && v.potText === '1-1-4' && row === 'O0 1-1-4' && h1 === h0 + 1, JSON.stringify({ pot: els[need('O0')]?.pot, inputs: v.pot, text: v.potText, row, hist: `${h0} -> ${h1}` })];
    });

    await step('S7L R-18 BC1: after a pane click, one Ctrl+Z restores (1, 1, 3) and the row reads "O0 1-1-3" again', async () => {
        await clickPane(page);
        await page.keyboard.press(`${MOD}+z`);
        const { els, ok } = await readUntil(page, (x) => potIs(x[need('O0')]?.pot, 1, 1, 3), 10000);
        await page.waitForTimeout(800);
        const row = await rowText(page, 'O0');
        const h2 = await historyLength(page);
        return [ok && row === 'O0 1-1-3' && h2 === Number(need('h1')) - 1, JSON.stringify({ pot: els[need('O0')]?.pot, row, hist: `${need('h1')} -> ${h2}` })];
    });

    let outcome: 'a' | 'b' | null = null;
    await step('S7L R-20 BC1: O1 (1, 1, 2) under O0 (1, 1, 3) raised to 1 1 3 -> one clean outcome: (a) refused with WF-10\'s text, nothing stored, or (b) stored (printed as R-20 OUTCOME)', async () => {
        await pickLevel(page, 'O1');
        await typePotency(page, '1', '1', '3');
        await waitUntil(page, (a: { sel: string; want: string }) => (document.querySelector(`${a.sel} .mlm-selection__potency .mlm-potency__refusal`)?.textContent ?? '').includes(a.want), { sel: SEL, want: R20_TEXT }, 5000);
        await page.waitForTimeout(1000);
        const v = await inspector(page);
        const pot = (await read(page))[need('O1')]?.pot;
        outcome = r20Outcome(v.refusal, pot);
        console.log(`R-20 OUTCOME ${outcome ?? 'none'}: ${outcome === 'a' ? `refused: ${v.refusal}` : outcome === 'b' ? 'stored (1, 1, 3)' : `refusal "${v.refusal}", stored ${JSON.stringify(pot)}`}`);
        const inputsOk = outcome === 'a' ? eq(v.pot, ['1', '1', '2']) : true;
        return [outcome !== null && inputsOk, JSON.stringify({ outcome, refusal: v.refusal, pot, inputs: v.pot })];
    });

    await step('S7L R-21 BC1: after outcome (a), O1 lowered to 1 1 1 is stored and raised back to 1 1 2 is stored; after outcome (b), not applicable, and 1 1 2 is stored back', async () => {
        await pickLevel(page, 'O1');
        if (outcome === 'a') {
            await typePotency(page, '1', '1', '1');
            const low = await readUntil(page, (x) => potIs(x[need('O1')]?.pot, 1, 1, 1), 10000);
            await typePotency(page, '1', '1', '2');
            const back = await readUntil(page, (x) => potIs(x[need('O1')]?.pot, 1, 1, 2), 10000);
            return [low.ok && back.ok, JSON.stringify({ outcome, low: low.els[need('O1')]?.pot, back: back.els[need('O1')]?.pot })];
        }
        await typePotency(page, '1', '1', '2');
        const back = await readUntil(page, (x) => potIs(x[need('O1')]?.pot, 1, 1, 2), 10000);
        return [outcome === 'b' && back.ok, JSON.stringify({ outcome, note: 'R-21 not applicable (outcome b or none)', back: back.els[need('O1')]?.pot })];
    });

    await step('S7L R-39 BC1 regression (FR-5.4): RocketA1XL potency 1 1 2 is refused with WF-10\'s text and stays (1, 1, 1); 1 1 0 is stored; then 1 1 1 is stored', async () => {
        await pickNode(page, need('RocketA1XL'));
        await waitUntil(page, (sel: string) => (document.querySelector(`${sel} .mlm-selection__header`)?.textContent ?? '').trim().startsWith('RocketA1XL'), SEL, 5000);
        const rocket = need('RocketA1XL');
        await typePotency(page, '1', '1', '2');
        const want = "'RocketA1XL' has potency 1-1-2, more than its type 'RacingFrame' allows (1-1-1).";
        const shown = await waitUntil(page, (a: { sel: string; want: string }) => (document.querySelector(`${a.sel} .mlm-selection__potency .mlm-potency__refusal`)?.textContent ?? '').includes(a.want), { sel: SEL, want }, 5000);
        await page.waitForTimeout(800);
        const kept = (await read(page))[rocket]?.pot;
        await typePotency(page, '1', '1', '0');
        const low = await readUntil(page, (x) => potIs(x[rocket]?.pot, 1, 1, 0), 10000);
        await typePotency(page, '1', '1', '1');
        const back = await readUntil(page, (x) => potIs(x[rocket]?.pot, 1, 1, 1), 10000);
        return [shown && potIs(kept, 1, 1, 1) && low.ok && back.ok, JSON.stringify({ shown, kept, low: low.els[rocket]?.pot, back: back.els[rocket]?.pot })];
    });
}

// ---------------------------------------------------------------- main

async function main(): Promise<number> {
    const only = process.env.S7_ONLY ? process.env.S7_ONLY.split(',').map((x) => x.trim()) : null;
    const parts: [string, (p: Page) => Promise<void>][] = [['A', partA], ['B', partB]];
    controls();
    const { browser, page } = await launch();
    page.on('pageerror', () => { pageErrors++; });
    try {
        for (const [name, run] of parts) {
            if (only && !only.includes(name)) continue;
            try {
                await run(page);
            } catch (e) {
                check(`s7Levels ran to the end (${name} part)`, false, e instanceof Error ? e.stack ?? e.message : String(e));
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
