/**
 * s3Project.ts -- slice S3 E2E (thesis plan Tasks 15 and 16): the MLM project kind.
 *
 * Task 15: a new project is opened, and buildMlmLanguage(project, 'Bicycle') is called in the page through the Vite
 * dev server's source URL (the build runs on the first open: Task 15 probe, Elias's choice C3). Checks on the open
 * project: buildMlmLanguage completes; one metamodel whose classes are LANGUAGE_CLASSES,
 * marked `language`; one deep model `Bicycle`, marked `deepModel`, typed by it; exactly one root object O0 of class
 * Model with level 0, no types and no potency (FR-1.1); one DPackage `mlmTypes`; the viewpoint `MLM` active, with
 * one view per MLM_VIEWS entry.
 * A negative control (P12) runs the FR-1.1 predicate on an O0 with level 1 and must reject it.
 *
 * Task 16: dashboard -> New Project -> language "multi-level (MLM)", name "Bicycle" -> the page enters the project, the
 * language is built on that first open (the localStorage flag of createMlmProject, cleared once the built project was
 * saved), and the deep model opens in the MLM tab (.mlm-tab with the canvas and the MLM column left of it, sections
 * Levels, Selection, Problems), with O0 (FR-1.1); no palette (FR-11.1, tab part); no Duplicate button, and copy then
 * paste on a node proven selected adds no node (§6.3); open2 on the MLM language metamodel opens nothing and warns;
 * openBeside opens the deep model in the MLM tab and refuses the language metamodel (run S3-M3, R.1); a first build
 * that fails shows an error toast and keeps the flag, so the next open retries; an MLM project of type Collaborative
 * opens in the MLM tab (run S3-M3, Q16.2); a two-level project opens in the ordinary tab with no MLM tab or column
 * (FR-11.2), also after its metamodel is renamed "MLM language" (Review Focus 5). Controls (P12): a negative control
 * runs the "ordinary tab" predicate on an MLM tab; a positive control shows that in the ordinary tab Duplicate is
 * there and copy then paste adds a node, so the MLM tab's absence check has signal.
 *
 * Expected on the branch head: only PASS lines, `CONTROL ok ...`, `SUMMARY pass=<n> fail=0 controls_ok=<n> controls_broken=0`.
 *
 *   PROBE_URL=http://localhost:3075 MLM_BROWSER=msedge \
 *     node --disable-warning=ExperimentalWarning --experimental-strip-types scripts/smoke/mlm/s3Project.ts
 */
import type { Page } from '@playwright/test';
import { URL, WAIT_MS, check, control, createProject, launch, openProject, summary } from './lib.ts';

const NAME = 'Bicycle';
const LB = '/src/components/mlm/shell/languageBuilder.ts';

/** What the checks read from the loaded project. */
interface Built {
    pid: string; loadedId: string | null;
    metamodels: { id: string; name: string; classes: string[]; marker: unknown }[];
    models: { id: string; name: string; instanceofMm: string | null; marker: unknown; packages: string[] }[];
    roots: { cls: string | null; level: number | null; types: string[]; pot: { start: number | null; end: number | null; depth: number | null }; name: string }[];
    activeVp: { name: string; views: string[] } | null;
    expectedClasses: string[]; expectedViews: string[];
}

/** Waits for a page condition; false instead of a throw. */
async function waitUntil(page: Page, fn: (arg: any) => boolean, arg: unknown, timeout = WAIT_MS): Promise<boolean> {
    return page.waitForFunction(fn, arg, { timeout }).then(() => true, () => false);
}

/** Opens the dashboard of a fresh page. */
async function dashboard(page: Page): Promise<void> {
    await page.goto(`${URL}/#/allProjects`, { waitUntil: 'domcontentloaded', timeout: 300000 });
    await page.locator('button', { hasText: 'New Project' }).first().waitFor({ state: 'visible', timeout: 300000 });
    await page.waitForTimeout(1500);
}

/** Waits until the project with this id is loaded on the project page. */
async function waitProjectLoaded(page: Page, pid: string): Promise<boolean> {
    const ok = await waitUntil(page, (id: string) => (window as any).LProject?.getProject?.()?.id === id && !!(window as any).store, pid);
    await page.waitForTimeout(3000);
    return ok;
}

/** Reads what the checks need from the store. */
async function readBuilt(page: Page, pid: string): Promise<Built> {
    return page.evaluate(async (a: string[]) => {
        const [pid, lb] = a;
        const w = window as any;
        const spec = await import('/src/model/mlm/languageSpec.ts');
        const vps = await import('/src/model/mlm/viewpointSpec.ts');
        const reader = await import('/src/components/mlm/shell/deepModelReader.ts');
        void lb;
        const idl = w.store.getState().idlookup;
        const p = idl[pid];
        const classesOf = (mm: any): string[] => (mm.packages ?? []).flatMap((pk: string) => (idl[pk]?.classes ?? []).map((c: string) => idl[c]?.name));
        const metamodels = (p?.metamodels ?? []).map((id: string) => idl[id]).filter(Boolean)
            .map((m: any) => ({ id: m.id, name: m.name, classes: classesOf(m).sort(), marker: m._state?.mlm ?? null }));
        const models = (p?.models ?? []).map((id: string) => idl[id]).filter(Boolean)
            .map((m: any) => ({ id: m.id, name: m.name, instanceofMm: (Array.isArray(m.instanceof) ? m.instanceof[0] : m.instanceof) ?? null,
                marker: m._state?.mlm ?? null, packages: (m.packages ?? []).map((pk: string) => idl[pk]?.name) }));
        const deep = models.find((m: any) => m.marker?.role === 'deepModel');
        let roots: any[] = [];
        if (deep) {
            const dm = reader.readDeepModel(w.store.getState(), deep.id);
            roots = (idl[deep.id].objects ?? []).map((oid: string) => {
                const e = dm.elements.get(oid);
                return { cls: e?.cls ?? null, level: e && e.cls === 'Model' ? e.level : null, types: e ? [...e.types] : [], pot: e ? e.pot : { start: null, end: null, depth: null }, name: e?.name ?? idl[oid]?.name };
            });
        }
        const vpId = p?.activeViewpoint;
        const vp = vpId ? idl[vpId] : null;
        const views = vp ? Object.values(idl).filter((d: any) => d?.className === 'DViewElement' && d.viewpoint === vp.id && d.id !== vp.id)
            .map((d: any) => `${(d.ir?.metaclasses ?? []).join('|')}:${d.ir?.kind}`).sort() : [];
        return {
            pid, loadedId: w.LProject.getProject()?.id ?? null, metamodels, models, roots,
            activeVp: vp ? { name: vp.name, views } : null,
            expectedClasses: spec.LANGUAGE_CLASSES.map((c: any) => c.name).sort(),
            expectedViews: vps.MLM_VIEWS.map((v: any) => `${(v.ir.metaclasses ?? []).join('|')}:${v.ir.kind}`).sort(),
        };
    }, [pid, LB]);
}

/** FR-1.1: exactly one root, a Model with stored level 0, no types, no potency. */
function fr11(b: Built): boolean {
    return b.roots.length === 1 && b.roots[0].cls === 'Model' && b.roots[0].level === 0 && b.roots[0].types.length === 0
        && b.roots[0].pot.start === null && b.roots[0].pot.end === null && b.roots[0].pot.depth === null;
}

/** Task 15: buildMlmLanguage in the page, on the open project (the build runs on the first open: probe, choice C3). */
async function buildInOpenProject(page: Page): Promise<{ pid: string | null; res: string }> {
    const pid = await createProject(page, `S3_T15_${Date.now()}`);
    if (!pid) return { pid: null, res: 'project not created' };
    await openProject(page, pid);
    const res = await page.evaluate(async (a: string[]) => {
        const w = window as any;
        const m = await import(a[0]);
        const r = await m.buildMlmLanguage(w.LProject.getProject(), a[1]);
        return JSON.stringify(r);
    }, [LB, NAME]).catch((e: unknown) => `ERR ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`);
    return { pid, res };
}

async function task15(page: Page): Promise<void> {
    const { pid, res } = await buildInOpenProject(page);
    const loaded = !!pid && !res.startsWith('ERR') && await waitProjectLoaded(page, pid);
    check('T15 buildMlmLanguage completes in the open project', loaded, `pid=${pid} ${res}`);
    if (!pid || !loaded) return;
    const b = await readBuilt(page, pid);
    const mm = b.metamodels.filter((m) => JSON.stringify(m.classes) === JSON.stringify(b.expectedClasses));
    check('T15 one metamodel whose classes are LANGUAGE_CLASSES, marked language',
        b.metamodels.length === 1 && mm.length === 1 && (mm[0].marker as any)?.role === 'language' && (mm[0].marker as any)?.language === 'mlm-deLara2017',
        JSON.stringify(b.metamodels));
    const deep = b.models.filter((m) => m.name === NAME);
    check(`T15 one deep model ${NAME}, marked deepModel, typed by the language`,
        b.models.length === 1 && deep.length === 1 && (deep[0].marker as any)?.role === 'deepModel' && deep[0].instanceofMm === mm[0]?.id,
        JSON.stringify(b.models));
    check('T15 FR-1.1 exactly one root O0: class Model, level 0, no types, no potency', fr11(b) && b.roots[0].name === 'O0', JSON.stringify(b.roots));
    check('T15 one DPackage mlmTypes in the deep model', deep.length === 1 && deep[0].packages.filter((n) => n === 'mlmTypes').length === 1,
        JSON.stringify(deep[0]?.packages));
    check('T15 viewpoint MLM active, one view per MLM_VIEWS entry', b.activeVp?.name === 'MLM'
        && JSON.stringify(b.activeVp.views) === JSON.stringify(b.expectedViews), JSON.stringify({ vp: b.activeVp, expected: b.expectedViews }));
    // Negative control (P12): the FR-1.1 predicate must reject an O0 with level 1.
    control('negative control (P12): FR-1.1 accepts an O0 with level 1', fr11({ ...b, roots: b.roots.map((r) => ({ ...r, level: 1 })) }));
}

// ---------------------------------------------------------------- Task 16

const TAB = '.dock-tabpane-active .mlm-tab';
const DM = '/src/components/abstract/DockManager.tsx';
/** The localStorage key of the build-on-open flag (languageBuilder.ts MLM_OPEN_ON_LOAD_KEY). */
const FLAG = 'jjodel.mlm.openOnLoad';
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
/** Set once the MLM tab was seen in this run: the positive control of the FR-11.2 absence checks (run S3-M3). */
let mlmTabSeen = false;

/** New Project through the dashboard dialog. The name field is addressed by id: once a project exists, the
 *  dashboard's search box is the first text input (lib.ts `createProject` fills the first one; probe 3 of Task 15).
 *  `mlm` picks the "multi-level (MLM)" language. Returns false when a step of the dialog is missing. */
async function newProjectThroughDialog(page: Page, name: string, mlm: boolean): Promise<boolean> {
    await dashboard(page);
    await page.locator('button', { hasText: 'New Project' }).first().click();
    const field = page.locator('#project-name');
    if (!(await field.waitFor({ state: 'visible', timeout: 10000 }).then(() => true, () => false))) return false;
    await field.fill(name);
    if (mlm) {
        const choice = page.locator('.dialog-content label', { hasText: 'multi-level (MLM)' }).first();
        if (!(await choice.waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false))) {
            await page.keyboard.press('Escape');
            return false;
        }
        await choice.click();
    }
    await page.locator('.dialog-content button', { hasText: /^\s*Create/ }).last().click();
    return true;
}

/** What the active tab shows. */
async function activeTab(page: Page): Promise<{ mlmTab: number; canvas: number; column: number; headings: string[]; palette: number; duplicate: number; editor: number; title: string }> {
    return page.evaluate((tab: string) => {
        const t = document.querySelector(tab);
        const pane = document.querySelector('.dock-tabpane-active');
        return {
            mlmTab: document.querySelectorAll(tab).length,
            canvas: t ? t.querySelectorAll('.react-flow').length : 0,
            column: document.querySelectorAll('.dock-tabpane-active .mlm-column').length,
            headings: t ? [...t.querySelectorAll('.mlm-column summary')].map((e) => (e.textContent || '').trim()) : [],
            palette: t ? t.querySelectorAll('.editor-v2-palette').length : 0,
            duplicate: t ? t.querySelectorAll('button[title="Duplicate selected"]').length : 0,
            editor: pane ? pane.querySelectorAll('.editor-v2').length : 0,
            title: (document.querySelector('.dock-tab-active') as HTMLElement | null)?.textContent?.trim() ?? '',
        };
    }, TAB);
}

/** The MLM project of FR-1.1, through the dialog; returns its id once the MLM tab is up, or null. */
async function task16Mlm(page: Page): Promise<string | null> {
    const ok = await newProjectThroughDialog(page, NAME, true);
    const pid = ok && await waitUntil(page, () => /#\/project\?id=/.test(location.hash), undefined, 30000)
        ? await page.evaluate(() => new URLSearchParams(location.hash.split('?')[1] ?? '').get('id')) : null;
    const loaded = !!pid && await waitProjectLoaded(page, pid);
    const tabUp = loaded && await waitUntil(page, (sel: string) => document.querySelectorAll(`${sel} .react-flow`).length === 1, TAB, WAIT_MS);
    await page.waitForTimeout(2000);
    const t = await activeTab(page);
    const b = pid && loaded ? await readBuilt(page, pid) : null;
    check('T16 FR-1.1 New Project "multi-level (MLM)" named Bicycle opens the MLM tab with the canvas and the MLM column, and the deep model has O0',
        !!b && tabUp && t.mlmTab === 1 && t.canvas === 1 && t.column === 1 && fr11(b) && b.roots[0].name === 'O0' && b.models.length === 1 && b.models[0].name === NAME,
        JSON.stringify({ dialog: ok, pid, loaded, tabUp, tab: t, roots: b?.roots, models: b?.models.map((m) => m.name) }));
    check('T16 the MLM column has the sections Levels, Selection and Problems', JSON.stringify(t.headings) === JSON.stringify(['Levels', 'Selection', 'Problems']),
        JSON.stringify(t.headings));
    // The headings must be seen, not only be in the DOM: Jjodel's floating right panel covered a column on the right (choice C4).
    const seen = await page.evaluate((tab: string) => {
        const col = document.querySelector(`${tab} .mlm-column`);
        const flow = document.querySelector(`${tab} .react-flow`);
        if (!col) return { left: false, heads: [] };
        const left = !!flow && col.getBoundingClientRect().right <= flow.getBoundingClientRect().left + 1;
        return { left, heads: [...col.querySelectorAll('summary')].map((s) => {
            const b = s.getBoundingClientRect();
            const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
            return { text: (s.textContent || '').trim(), visible: !!top && col.contains(top), coveredBy: top && !col.contains(top) ? String((top as HTMLElement).className).slice(0, 60) : null };
        }) };
    }, TAB);
    check('T16 the MLM column is left of the canvas and its section headings are visible, not under another panel',
        seen.left && seen.heads.length === 3 && seen.heads.every((h) => h.visible), JSON.stringify(seen));
    const flagLeft = await page.evaluate((k: string) => localStorage.getItem(k), FLAG);
    check('T16 the build-on-open flag is cleared once the built project was saved', tabUp && flagLeft === null, JSON.stringify({ flagLeft }));
    check('T16 FR-11.1 (tab part) no palette of linguistic metaclasses in the MLM tab', t.mlmTab === 1 && t.palette === 0, JSON.stringify(t));
    check('T16 Duplicate off: no Duplicate button in the MLM tab toolbar', t.mlmTab === 1 && t.canvas === 1 && t.duplicate === 0, JSON.stringify(t));
    // Copy and paste on a selected node adds no node and no object.
    const counts = () => page.evaluate((a: string[]) => {
        const idl = (window as any).store.getState().idlookup;
        const m = Object.values(idl).find((d: any) => d?.className === 'DModel' && d.name === a[1] && d.isMetamodel === false) as any;
        return { nodes: document.querySelectorAll(`${a[0]} .react-flow__node`).length, objects: Object.values(idl).filter((d: any) => d?.className === 'DObject' && m && (() => {
            for (let cur: any = d, n = 0; cur && n < 50; cur = idl[cur.father], n++) if (cur.id === m.id) return true;
            return false;
        })()).length };
    }, [TAB, NAME]);
    let copyOk = false; let detail = '';
    try {
        const before = await counts();
        const node = page.locator(`${TAB} .react-flow__node`).first();
        const box = await node.boundingBox({ timeout: 5000 });
        if (!box) throw new Error('no node on the MLM canvas');
        await page.mouse.click(box.x + box.width / 2, box.y + box.height - 6);
        await page.waitForTimeout(400);
        // Proof that the keys act on a selection (CLAUDE.md §5: an absence needs proof that the search ran; run S3-M3).
        const selected = await page.locator(`${TAB} .react-flow__node.selected`).count();
        await page.keyboard.press(`${MOD}+c`);
        await page.waitForTimeout(400);
        await page.keyboard.press(`${MOD}+v`);
        await page.waitForTimeout(2500);
        const after = await counts();
        copyOk = t.mlmTab === 1 && selected === 1 && before.nodes >= 1 && after.nodes === before.nodes && after.objects === before.objects;
        detail = JSON.stringify({ selected, before, after });
    } catch (e) { detail = e instanceof Error ? e.message.split('\n')[0] : String(e); }
    check('T16 Duplicate off: Ctrl/Cmd+C then Ctrl/Cmd+V on a node proven selected adds no node', copyOk, detail);
    if (t.mlmTab === 1) mlmTabSeen = true;
    return pid;
}

/** Run S3-M3, R.1: DockManager.openBeside, the second route that opens a model tab, opens the deep model in the MLM
 *  tab and refuses the MLM language metamodel, as open2 does. */
async function task16Beside(page: Page): Promise<void> {
    const r = await page.evaluate(async (dm: string) => {
        const w = window as any;
        const idl = w.store.getState().idlookup;
        const pr = idl[w.LProject.getProject().id];
        const deep = (pr?.models ?? []).find((m: string) => idl[m]?._state?.mlm?.role === 'deepModel');
        const lang = (pr?.metamodels ?? []).find((m: string) => idl[m]?._state?.mlm?.role === 'language');
        if (!deep || !lang) return { ok: false, why: 'no deep model or language' };
        const D = w.defaultContext?.DockManager ?? (await import(dm)).default;
        if (!D.dock) return { ok: false, why: 'DockManager without a dock' };
        const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));
        const tabs = () => [...document.querySelectorAll('.dock-tab .tab-title[data-type]')].map((e) => (e as HTMLElement).dataset.type ?? '');
        D.closeTab(deep);
        await sleep(800);
        const closed = document.querySelectorAll('.mlm-tab').length;
        const deepOk = D.openBeside('project_summary', deep, 0.6);
        for (let i = 0; i < 150 && document.querySelectorAll('.mlm-tab').length === 0; i++) await sleep(100);
        await sleep(1500);
        const mlmTabs = document.querySelectorAll('.mlm-tab').length;
        const langOk = D.openBeside('project_summary', lang, 0.6);
        await sleep(1500);
        return { ok: true, closed, deepOk, mlmTabs, langOk, tabs: tabs() };
    }, DM).catch((e: unknown) => ({ ok: false, why: String(e) }));
    const x = r as any;
    check('T16 R.1 openBeside: the deep model opens beside in the MLM tab; the MLM language metamodel is refused',
        x.ok && x.closed === 0 && x.deepOk === true && x.mlmTabs === 1 && x.langOk === false && !x.tabs.includes('metamodel'), JSON.stringify(r));
}

/** A first-open build that fails halfway (the first primitive type lookup of the builder throws, in this browser
 *  context only; injection from run S3-M3, Q15.3) shows an error toast and keeps the flag, so the next open retries. */
async function task16BuildFails(page: Page): Promise<void> {
    await page.context().addInitScript(() => {
        let v: any;
        Object.defineProperty(window, 'Selectors', {
            configurable: true,
            get: () => v,
            set: (x: any) => {
                v = x;
                const orig = x.getPrimitiveType;
                x.getPrimitiveType = function (...a: unknown[]) {
                    if (/languageBuilder/.test(new Error().stack ?? '')) throw new Error('test: primitive types unavailable');
                    return orig.apply(this, a);
                };
            },
        });
    });
    const name = `S3_FAIL_${Date.now()}`;
    const ok = await newProjectThroughDialog(page, name, true);
    // The id is read from the URL, not with an evaluate: the page reloads right after the hash changes.
    const pid = ok && await waitUntil(page, () => /#\/project\?id=/.test(location.hash), undefined, 30000)
        ? new URLSearchParams(page.url().split('#')[1]?.split('?')[1] ?? '').get('id') : null;
    const loaded = !!pid && await waitProjectLoaded(page, pid);
    const toasted = loaded && await waitUntil(page, () => /could not be built/.test(document.querySelector('.jj-toast--error')?.textContent ?? ''), undefined, WAIT_MS);
    const toast = await page.locator('.jj-toast--error').allTextContents();
    const flag = await page.evaluate((k: string) => localStorage.getItem(k), FLAG);
    const kept = !!pid && !!flag && (JSON.parse(flag) as { projectId?: string }).projectId === pid;
    const mlmTab = await page.locator('.mlm-tab').count();
    check('T16 a first build that fails shows an error toast, opens no MLM tab, and keeps the flag for a retry',
        toasted && kept && mlmTab === 0, JSON.stringify({ dialog: ok, pid, loaded, toast, flag, mlmTab }));
}

/** Run S3-M3, Q16.2: an MLM project of project type Collaborative is created collaborative and opens in the MLM tab. */
async function task16Collaborative(page: Page): Promise<void> {
    const name = `S3_COLLAB_${Date.now()}`;
    await dashboard(page);
    await page.locator('button', { hasText: 'New Project' }).first().click();
    const field = page.locator('#project-name');
    const ok = await field.waitFor({ state: 'visible', timeout: 10000 }).then(() => true, () => false);
    if (ok) {
        await field.fill(name);
        await page.locator('.dialog-content label', { hasText: 'multi-level (MLM)' }).first().click({ timeout: 5000 });
        await page.locator('.dialog-content label', { hasText: 'Collaborative' }).first().click({ timeout: 5000 });
        await page.locator('.dialog-content button', { hasText: /^\s*Create/ }).last().click();
    }
    const pid = ok && await waitUntil(page, () => /#\/project\?id=/.test(location.hash), undefined, 30000)
        ? await page.evaluate(() => new URLSearchParams(location.hash.split('?')[1] ?? '').get('id')) : null;
    const loaded = !!pid && await waitProjectLoaded(page, pid);
    const tabUp = loaded && await waitUntil(page, (sel: string) => document.querySelectorAll(`${sel} .react-flow__node`).length >= 1, TAB, WAIT_MS);
    const type = await page.evaluate((n: string) => (JSON.parse(localStorage.getItem('projects') || '[]') as Array<{ name?: string; type?: string }>).find((p) => p.name === n)?.type ?? null, name);
    check('T16 Q16.2 an MLM project of type Collaborative is collaborative and opens in the MLM tab',
        tabUp && type === 'collaborative', JSON.stringify({ dialog: ok, pid, loaded, tabUp, type }));
}

/** Review finding 1: a second MLM project with a name that is already taken (Jjodel renames the project, e.g.
 *  "Bicycle2") is still created as an MLM project, and its deep model opens in the MLM tab. */
async function task16SameName(page: Page): Promise<void> {
    const ok = await newProjectThroughDialog(page, NAME, true);
    const pid = ok && await waitUntil(page, () => /#\/project\?id=/.test(location.hash), undefined, 30000)
        ? await page.evaluate(() => new URLSearchParams(location.hash.split('?')[1] ?? '').get('id')) : null;
    const loaded = !!pid && await waitProjectLoaded(page, pid);
    const tabUp = loaded && await waitUntil(page, (sel: string) => document.querySelectorAll(`${sel} .react-flow__node`).length >= 1, TAB, WAIT_MS);
    const b = pid && loaded ? await readBuilt(page, pid) : null;
    const name = pid ? await page.evaluate((id: string) => (window as any).store.getState().idlookup[id]?.name, pid) : null;
    check('T16 review 1: a second MLM project named Bicycle (name taken) is created as MLM and opens in the MLM tab',
        !!b && tabUp && fr11(b) && b.models.length === 1 && (b.models[0].marker as any)?.role === 'deepModel',
        JSON.stringify({ dialog: ok, pid, projectName: name, loaded, tabUp, models: b?.models.map((m) => m.name) }));
}

/** Review finding 2: a first-open build that is interrupted (the page reloads mid-build) is retried on the next open. */
async function task16Interrupted(page: Page): Promise<void> {
    const name = `S3_RETRY_${Date.now()}`;
    const ok = await newProjectThroughDialog(page, name, true);
    const pid = ok && await waitUntil(page, () => /#\/project\?id=/.test(location.hash), undefined, 30000)
        ? await page.evaluate(() => new URLSearchParams(location.hash.split('?')[1] ?? '').get('id')) : null;
    // Mid-build: the language metamodel exists, the deep model does not yet.
    const mid = !!pid && await waitUntil(page, () => {
        const idl = (window as any).store?.getState?.().idlookup ?? {};
        const ms = Object.values(idl) as any[];
        return ms.some((d) => d?.className === 'DModel' && d.name === 'MLM language') && !ms.some((d) => d?.className === 'DModel' && d.isMetamodel === false);
    }, undefined, WAIT_MS);
    if (mid) await page.reload({ waitUntil: 'domcontentloaded', timeout: 300000 });
    const loaded = !!pid && await waitProjectLoaded(page, pid);
    const tabUp = loaded && await waitUntil(page, (sel: string) => document.querySelectorAll(`${sel} .react-flow__node`).length >= 1, TAB, WAIT_MS);
    const b = pid && loaded ? await readBuilt(page, pid) : null;
    check('T16 review 2: a first-open build interrupted by a reload is retried, and the deep model opens in the MLM tab',
        mid && !!b && tabUp && fr11(b) && b.metamodels.length === 1 && b.models.length === 1,
        JSON.stringify({ dialog: ok, pid, reloadedMidBuild: mid, loaded, tabUp, metamodels: b?.metamodels.map((m) => m.name), models: b?.models.map((m) => m.name) }));
}

/** open2 on the MLM language metamodel opens nothing and logs a warning. */
async function task16Language(page: Page, warnings: string[]): Promise<void> {
    const r = await page.evaluate(async (dm: string) => {
        const w = window as any;
        const idl = w.store.getState().idlookup;
        const mm = (w.LProject.getProject().metamodels ?? []).find((m: any) => idl[m.id]?._state?.mlm?.role === 'language');
        if (!mm) return { ok: false, why: 'no language metamodel' };
        const tabs = () => [...document.querySelectorAll('.dock-tab')].map((e) => (e.textContent || '').trim());
        const before = tabs();
        // The app's own DockManager (registered by @RuntimeAccessible): after a hot update the bare module URL is a second
        // instance whose dock is null, where open2 can never open anything.
        const D = w.defaultContext?.DockManager ?? (await import(dm)).default;
        if (!D.dock) return { ok: false, why: 'DockManager without a dock' };
        await D.open2(mm);
        await new Promise((res) => setTimeout(res, 1500));
        return { ok: true, before, after: tabs(), mm: mm.id };
    }, DM).catch((e: unknown) => ({ ok: false, why: String(e) }));
    const warned = warnings.some((x) => /open2/.test(x) && /MLM language/.test(x));
    check('T16 open2 on the MLM language metamodel opens nothing and logs a warning',
        (r as any).ok && JSON.stringify((r as any).before) === JSON.stringify((r as any).after) && warned, JSON.stringify({ r, warnings: warnings.filter((x) => /open2/.test(x)) }));
}

/** A two-level project (Task 12's shape: a metamodel with a class, a model of it), opened in its tab; returns ids. */
async function twoLevel(page: Page): Promise<{ pid: string; modelId: string; mmId: string } | null> {
    const name = `S3_TWO_${Date.now()}`;
    if (!(await newProjectThroughDialog(page, name, false))) return null;
    const stored = await waitUntil(page, (n: string) => (JSON.parse(localStorage.getItem('projects') || '[]') as any[]).some((p) => p.name === n), name, 30000);
    if (!stored) return null;
    const pid = await page.evaluate((n: string) => (JSON.parse(localStorage.getItem('projects') || '[]') as any[]).filter((p) => p.name === n).pop()?.id as string, name);
    await openProject(page, pid);
    const ids = await page.evaluate(async () => {
        const w = window as any;
        const nb = await import('/src/pages/components/Navbar.tsx');
        const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
        const until = async (f: () => any) => { for (let i = 0; i < 600; i++) { const v = f(); if (v) return v; await sleep(50); } return null; };
        nb.createM2(w.LProject.getProject(), 's3_mm');
        const mm = await until(() => w.LProject.getProject().metamodels.find((m: any) => m.name === 's3_mm' && m.packages.length === 1));
        if (!mm) return null;
        await sleep(1000);
        mm.packages[0].addClass('Thing');
        await until(() => mm.packages[0].classes.some((c: any) => c.name === 'Thing'));
        nb.createM1(w.LProject.getProject(), w.LProject.getProject().metamodels.find((m: any) => m.name === 's3_mm'), true, 's3_m');
        const m = await until(() => w.LProject.getProject().models.find((x: any) => x.name === 's3_m'));
        return m ? { modelId: m.id as string, mmId: mm.id as string } : null;
    });
    return ids ? { pid, ...ids } : null;
}

/** FR-11.2 and Review Focus 5. */
async function task16TwoLevel(page: Page): Promise<void> {
    const tl = await twoLevel(page);
    if (!tl) { check('T16 FR-11.2 a two-level project opens in the ordinary model tab, with no MLM tab or column', false, 'two-level project not built'); return; }
    await waitUntil(page, () => document.querySelectorAll('.dock-tabpane-active .editor-v2').length === 1, undefined, 30000);
    await page.waitForTimeout(1500);
    const t = await activeTab(page);
    const ordinary = (x: typeof t) => x.editor === 1 && x.mlmTab === 0 && x.column === 0 && /s3_m/.test(x.title);
    check('T16 FR-11.2 a two-level project opens in the ordinary model tab, with no MLM tab or column (the MLM tab was seen earlier in this run)',
        mlmTabSeen && ordinary(t), JSON.stringify({ mlmTabSeen, ...t }));
    // Negative control (P12): the predicate must reject the state of an MLM tab.
    control('negative control (P12): "ordinary tab" accepts a tab with .mlm-tab and an MLM column', ordinary({ ...t, mlmTab: 1, column: 1 }));
    // Positive control for the §6.3 absence check of the MLM tab (run S3-M3): in the ordinary tab, Duplicate is shown
    // and Ctrl/Cmd+C then V on a selected node adds a canvas node. The control is broken when either does not hold.
    {
        const A = '.dock-tabpane-active';
        const made = await page.evaluate(async (a: string[]) => {
            const mod = await import(a[1]);
            return mod.createInstance(a[0], 'Thing', null, null, { name: 'alice' }) as { ok: boolean };
        }, [tl.modelId, '/src/components/editor-v2/hooks/createAdapter.ts']).catch(() => ({ ok: false }));
        await page.locator(`${A} .react-flow__node`, { hasText: 'alice' }).first().waitFor({ state: 'visible', timeout: WAIT_MS }).catch(() => undefined);
        await page.waitForTimeout(1500);
        const nodes = () => page.locator(`${A} .react-flow__node`).count();
        const dup = await page.locator(`${A} button[title="Duplicate selected"]`).count();
        const before = await nodes();
        const box = await page.locator(`${A} .react-flow__node`, { hasText: 'alice' }).first().boundingBox().catch(() => null);
        if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height - 6);
        await page.waitForTimeout(400);
        const selected = await page.locator(`${A} .react-flow__node.selected`).count();
        await page.keyboard.press(`${MOD}+c`);
        await page.waitForTimeout(400);
        await page.keyboard.press(`${MOD}+v`);
        await page.waitForTimeout(2500);
        const after = await nodes();
        control('positive control: in the ordinary tab, Duplicate is missing or Ctrl/Cmd+C then V adds no node',
            !(made.ok && dup === 1 && selected === 1 && after === before + 1), JSON.stringify({ made: made.ok, dup, selected, before, after }));
    }
    // Review Focus 5: rename the two-level metamodel "MLM language", close and reopen the model.
    const reopened = await page.evaluate(async (a: string[]) => {
        const w = window as any;
        const [mmId, modelId, dm] = a;
        w.LPointerTargetable.fromPointer(mmId).name = 'MLM language';
        await new Promise((r) => setTimeout(r, 800));
        const D = w.defaultContext?.DockManager ?? (await import(dm)).default;
        if (!D.dock) return 'ERR DockManager without a dock';
        D.closeTab(modelId);
        await new Promise((r) => setTimeout(r, 800));
        await D.open2(w.LPointerTargetable.fromPointer(modelId));
        return w.store.getState().idlookup[mmId]?.name as string;
    }, [tl.mmId, tl.modelId, DM]).catch((e: unknown) => `ERR ${String(e)}`);
    await waitUntil(page, () => document.querySelectorAll('.dock-tabpane-active .editor-v2').length === 1, undefined, 30000);
    await page.waitForTimeout(1500);
    const t2 = await activeTab(page);
    check('T16 Review Focus 5 a two-level metamodel renamed "MLM language" still opens its model in the ordinary tab (the MLM tab was seen earlier in this run)',
        mlmTabSeen && reopened === 'MLM language' && ordinary(t2), JSON.stringify({ mlmTabSeen, reopened, tab: t2 }));
}

async function main(): Promise<number> {
    const { browser, page } = await launch();
    const warnings: string[] = [];
    page.on('console', (m) => { if (m.type() === 'warning') warnings.push(m.text().slice(0, 300)); });
    try {
        await task15(page);
        const pid = await task16Mlm(page);
        if (pid) {
            await task16Language(page, warnings);
            await task16Beside(page);
        } else {
            check('T16 open2 on the MLM language metamodel opens nothing and logs a warning', false, 'no MLM project');
            check('T16 R.1 openBeside: the deep model opens beside in the MLM tab; the MLM language metamodel is refused', false, 'no MLM project');
        }
        await task16SameName(page);
        await task16Interrupted(page);
        await task16Collaborative(page);
        await task16TwoLevel(page);
    } catch (e) {
        check('s3Project ran to the end', false, e instanceof Error ? e.stack ?? e.message : String(e));
    } finally {
        await browser.close();
    }
    // The failure injection patches Selectors for its whole browser context, so it runs in a context of its own.
    const second = await launch();
    try {
        await task16BuildFails(second.page);
    } catch (e) {
        check('s3Project build-failure part ran to the end', false, e instanceof Error ? e.stack ?? e.message : String(e));
    } finally {
        await second.browser.close();
    }
    return summary();
}

main().then((code) => { process.exitCode = code; }, (err: unknown) => {
    console.log(`ERROR ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
    summary();
    process.exitCode = 1;
});
