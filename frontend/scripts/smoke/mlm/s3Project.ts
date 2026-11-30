/**
 * s3Project.ts -- the MLM project kind (thesis plan Tasks 15 and 16, slice S3), in the browser.
 *
 * Task 15: `createMlmProject({ name: 'Bicycle', ... })` called in the page on the dashboard. It records the pendingBuild
 * marker and opens the project; the first open builds the MLM language and the deep model (Elias, C15.2-C15.4). Then:
 *   - one metamodel whose classes equal LANGUAGE_CLASSES, marker role `language`;
 *   - one deep model `Bicycle` typed by it, marker role `deepModel`;
 *   - FR-1.1: exactly one root object O0 of class Model, level 0, no types, potency slots empty;
 *   - one DPackage `mlmTypes` in the deep model; the viewpoint `MLM` is active;
 *   - Q15.1: a second MLM project "Bicycle" gets Jjodel's renamed project name, its deep model is still "Bicycle",
 *     and it holds one language metamodel and one deep model;
 *   - Q15.3: a build that fails halfway shows an error toast and keeps the half-built project in the list.
 *
 * Expected on the branch head: only PASS lines, `SUMMARY pass=<n> fail=0 controls_ok=1 controls_broken=0`, exit 0.
 *
 *   PROBE_URL=http://localhost:3077 MLM_BROWSER=msedge \
 *     node --disable-warning=ExperimentalWarning --experimental-strip-types scripts/smoke/mlm/s3Project.ts
 */

import type { Page } from '@playwright/test';
import { URL, WAIT_MS, check, control, createProject, launch, openProject, summary } from './lib.ts';
import { LANGUAGE_CLASSES } from '../../../src/model/mlm/languageSpec.ts';

const BUILDER = '/src/components/mlm/shell/languageBuilder.ts';
const FORM = { name: 'Bicycle', description: '', type: 'private' };

interface Inspection {
    project: { id: string; name: string } | null;
    metamodels: Array<{ name: string; marker: unknown; classes: string[] }>;
    models: Array<{ id: string; name: string; marker: unknown; instanceofName: string | null; packages: string[]; roots: Array<{ cls: string | null; slots: Record<string, unknown[]> }> }>;
    activeViewpoint: string | null;
    rootViewpoint: string | null;
}

async function dashboard(page: Page): Promise<void> {
    await page.goto(`${URL}/#/allProjects`, { waitUntil: 'domcontentloaded', timeout: 300000 });
    await page.locator('button', { hasText: 'New Project' }).first().waitFor({ state: 'visible', timeout: 300000 });
    await page.waitForTimeout(1000);
}

/** Calls createMlmProject on the dashboard. It opens the new project with a page reload, which ends the evaluate;
 *  then waits until the project of the URL is the loaded one. Returns its id, or null when no project opened. */
async function createMlm(page: Page, form: typeof FORM, manualBuild = true): Promise<string | null> {
    await page.evaluate(async (a: [string, typeof FORM]) => {
        const m = await import(a[0]);
        await m.createMlmProject(a[1]);
    }, [BUILDER, form] as [string, typeof FORM]).catch((e: unknown) => {
        // A navigation ends the evaluate ("Execution context was destroyed"): expected. Anything else is printed.
        const msg = e instanceof Error ? e.message : String(e);
        if (!/context was destroyed|navigation/i.test(msg)) console.log(`INFO createMlmProject rejected: ${msg.slice(0, 400)}`);
    });
    const opened = await page.waitForFunction(() => /project\?id=/.test(location.hash), undefined, { timeout: WAIT_MS }).then(() => true, () => false);
    if (!opened) return null;
    const pid = await page.evaluate(() => new URLSearchParams(location.hash.split('?')[1] ?? '').get('id'));
    if (!pid) return null;
    await page.waitForFunction((id: string) => (window as any).LProject?.getProject?.()?.id === id, pid, { timeout: WAIT_MS });
    await page.addStyleTag({ content: '.notification-widget, .notification-content, .donation-banner { pointer-events: none !important; display: none !important; }' }).catch(() => {});
    // The first open builds the project (pendingBuild), started by the listener of languageBuilder.ts. The call here
    // also covers a tree where that module is not imported at startup; buildPendingProject does nothing when the
    // listener already runs it. The Task 16 checks (uiCreate) rely on the listener alone.
    if (manualBuild) await page.evaluate(async (b: string) => { const m = await import(b); await m.buildPendingProject(); }, BUILDER).catch(() => undefined);
    await page.waitForFunction((id: string) => {
        const idl = (window as any).store.getState().idlookup;
        const pending = localStorage.getItem('jjodel.mlm.pendingBuild.' + id) !== null;
        const built = (idl[id]?.models ?? []).some((m: string) => idl[m]?._state?.mlm?.role === 'deepModel');
        return !pending && (built || document.querySelector('.jj-toast--error'));
    }, pid, { timeout: WAIT_MS }).catch(() => undefined);
    await page.waitForTimeout(3000);
    return pid;
}

/** The loaded project read from raw records. */
async function inspect(page: Page): Promise<Inspection> {
    return page.evaluate(() => {
        const w = window as any;
        const st = w.store.getState();
        const idl = st.idlookup;
        const p = w.LProject?.getProject?.();
        const pr = p ? idl[p.id] : null;
        const name = (id: unknown) => (typeof id === 'string' ? idl[id]?.name ?? null : null);
        const marker = (d: any) => d?._state?.mlm ?? null;
        const metamodels = (pr?.metamodels ?? []).map((id: string) => idl[id]).filter(Boolean).map((d: any) => ({
            name: d.name, marker: marker(d),
            classes: (d.packages ?? []).flatMap((pk: string) => idl[pk]?.classes ?? []).map((c: string) => idl[c]?.name).sort(),
        }));
        const models = (pr?.models ?? []).map((id: string) => idl[id]).filter(Boolean).map((d: any) => ({
            id: d.id, name: d.name, marker: marker(d), instanceofName: name(d.instanceof),
            packages: Object.values(idl).filter((x: any) => x?.className === 'DPackage' && x.father === d.id).map((x: any) => x.name),
            roots: (d.objects ?? []).map((o: string) => idl[o]).filter((o: any) => o && idl[o.father]?.className === 'DModel').map((o: any) => ({
                cls: name(o.instanceof),
                slots: Object.fromEntries((o.features ?? []).map((v: string) => [name(idl[v]?.instanceof), idl[v]?.values ?? []])),
            })),
        }));
        return { project: p ? { id: p.id, name: p.name } : null, metamodels, models, activeViewpoint: name(pr?.activeViewpoint), rootViewpoint: name(st.viewpoint) };
    });
}

const LANG = 'mlm-deLara2017';
const isMarker = (m: unknown, role: string) => !!m && (m as any).language === LANG && (m as any).version === 1 && (m as any).role === role;
const empty = (v: unknown[] | undefined) => Array.isArray(v) && v.length === 0;

/** FR-1.1 predicate on the deep model's roots: exactly one, a Model named O0 with level 0, no types, no potency. */
function o0Ok(roots: Inspection['models'][number]['roots']): boolean {
    if (roots.length !== 1) return false;
    const r = roots[0];
    const level = r.slots.level ?? [];
    return r.cls === 'Model' && (r.slots.name ?? [])[0] === 'O0' && level.length === 1 && Number(level[0]) === 0
        && empty(r.slots.types) && empty(r.slots.start) && empty(r.slots.end) && empty(r.slots.depth);
}

async function step(label: string, body: () => Promise<[boolean, string]>): Promise<void> {
    try {
        const [ok, detail] = await body();
        check(label, ok, detail);
    } catch (e) {
        check(label, false, e instanceof Error ? e.message : String(e));
    }
}

async function task15(page: Page): Promise<void> {
    await dashboard(page);
    const pid = await createMlm(page, FORM);
    const s = pid ? await inspect(page) : null;
    const mm = s?.metamodels ?? [];
    const deep = (s?.models ?? []).filter((m) => m.name === 'Bicycle');
    await step('T15 one metamodel, classes equal LANGUAGE_CLASSES, marker role language', async () => {
        const want = LANGUAGE_CLASSES.map((c) => c.name).sort();
        return [mm.length === 1 && JSON.stringify(mm[0].classes) === JSON.stringify(want) && isMarker(mm[0].marker, 'language'), JSON.stringify({ pid, mm })];
    });
    await step('T15 one deep model Bicycle typed by the language, marker role deepModel', async () =>
        [(s?.models.length ?? 0) === 1 && deep.length === 1 && deep[0].instanceofName === mm[0]?.name && isMarker(deep[0].marker, 'deepModel'), JSON.stringify(s?.models.map((m) => ({ ...m, roots: m.roots.length })))]);
    await step('FR-1.1 exactly one root O0: Model, level 0, no types, no potency', async () => [!!deep[0] && o0Ok(deep[0].roots), JSON.stringify(deep[0]?.roots)]);
    // Negative control (P12): the FR-1.1 predicate must reject an O0 that has a potency.
    control('negative control (P12): FR-1.1 predicate accepts an O0 with potency 1-1-3',
        o0Ok([{ cls: 'Model', slots: { name: ['O0'], level: [0], types: [], start: [1], end: [1], depth: [3] } }]));
    await step('T15 one DPackage mlmTypes in the deep model', async () => [!!deep[0] && JSON.stringify(deep[0].packages) === '["mlmTypes"]', JSON.stringify(deep[0]?.packages)]);
    await step('T15 viewpoint MLM active', async () => [s?.activeViewpoint === 'MLM' && s?.rootViewpoint === 'MLM', JSON.stringify({ active: s?.activeViewpoint, root: s?.rootViewpoint })]);

    // Q15.1: a second MLM project "Bicycle".
    await dashboard(page);
    const pid2 = await createMlm(page, FORM);
    const s2 = pid2 ? await inspect(page) : null;
    await step('Q15.1 second MLM project Bicycle: project renamed, deep model still Bicycle, one language and one deep model', async () => {
        const ok = !!pid2 && pid2 !== pid && !!s2?.project && s2.project.name !== 'Bicycle' && s2.metamodels.length === 1
            && s2.models.length === 1 && s2.models[0].name === 'Bicycle' && isMarker(s2.models[0].marker, 'deepModel');
        return [ok, JSON.stringify({ pid, pid2, project: s2?.project, mms: s2?.metamodels.map((m) => m.name), models: s2?.models.map((m) => m.name) })];
    });
}

async function q153(page: Page): Promise<void> {
    // The build breaks halfway: Selectors.getPrimitiveType throws when the language builder calls it (the first
    // attribute, after the classes exist). Installed before the app's scripts run, in this browser context only.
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
    await dashboard(page);
    const name = `Broken_${Date.now()}`;
    const pid = await createMlm(page, { ...FORM, name });
    await step('Q15.3 a build that fails halfway shows an error and keeps the half-built project', async () => {
        const toast = await page.locator('.jj-toast--error').allTextContents();
        const kept = await page.evaluate((n: string) => (JSON.parse(localStorage.getItem('projects') || '[]') as Array<{ name?: string }>).some((p) => p.name === n), name);
        const s = await inspect(page);
        const halfBuilt = s.metamodels.length === 1 && s.models.length === 0;
        return [!!pid && toast.length >= 1 && /could not be built/.test(toast.join(' ')) && kept && halfBuilt,
            JSON.stringify({ pid, toast, kept, metamodels: s.metamodels.map((m) => `${m.name}:${m.classes.length}`), models: s.models.length })];
    });
}

// ---- Task 16 -------------------------------------------------------------------------------------------------------

/** Set once `.mlm-tab` was seen in this run: the positive control of the absence checks below (CLAUDE.md §5). */
let mlmTabSeen = false;
const consoleWarnings: string[] = [];
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const TABS = () => [...document.querySelectorAll('.dock-tab .tab-title[data-type]')].map((e) => ({ type: (e as HTMLElement).dataset.type ?? '', text: (e.textContent ?? '').trim() }));

/** New Project through the dashboard dialog; `mlm` picks Language "multi-level (MLM)". Returns the id of the project
 *  that opened, or null (two-level projects do not open by themselves). */
async function uiCreate(page: Page, name: string, opts: { mlm: boolean; type?: string }): Promise<string | null> {
    await dashboard(page);
    await page.locator('button', { hasText: 'New Project' }).first().click();
    await page.locator('#project-name').waitFor({ state: 'visible', timeout: WAIT_MS });
    await page.locator('#project-name').fill(name);
    if (opts.mlm) await page.locator('label', { hasText: 'multi-level (MLM)' }).first().click({ timeout: 5000 });
    if (opts.type) await page.locator('label', { hasText: opts.type }).first().click({ timeout: 5000 });
    await page.locator('button', { hasText: /^Create/ }).last().click();
    if (!opts.mlm) return null;
    await page.waitForFunction(() => /project\?id=/.test(location.hash), undefined, { timeout: WAIT_MS });
    const pid = await page.evaluate(() => new URLSearchParams(location.hash.split('?')[1] ?? '').get('id'));
    await page.waitForFunction((id: string) => (window as any).LProject?.getProject?.()?.id === id, pid, { timeout: WAIT_MS });
    await page.addStyleTag({ content: '.notification-widget, .notification-content, .donation-banner { pointer-events: none !important; display: none !important; }' }).catch(() => {});
    await page.locator('.dock-tabpane-active .mlm-tab').first().waitFor({ state: 'visible', timeout: WAIT_MS }).catch(() => undefined);
    await page.waitForTimeout(2500);
    return pid;
}

async function task16(page: Page): Promise<void> {
    page.on('console', (m) => { if (m.type() === 'warning') consoleWarnings.push(m.text()); });
    const pid = await uiCreate(page, 'Bicycle', { mlm: true }).catch((e: unknown) => { console.log(`INFO uiCreate: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`); return null; });
    const s = pid ? await inspect(page) : null;
    const deep = (s?.models ?? []).find((m) => m.name === 'Bicycle');
    const T = '.dock-tabpane-active .mlm-tab';
    const tabCount = await page.locator(T).count();
    if (tabCount === 1) mlmTabSeen = true;

    await step('FR-1.1 New Project, multi-level (MLM), "Bicycle": the MLM tab opens with the canvas, the MLM column and O0', async () => {
        const c = { tab: tabCount, canvas: await page.locator(`${T} .react-flow`).count(), column: await page.locator(`${T} .mlm-column`).count(),
            o0Node: await page.locator(`${T} .react-flow__node`, { hasText: 'O0' }).count() };
        return [c.tab === 1 && c.canvas === 1 && c.column === 1 && c.o0Node >= 1 && !!deep && o0Ok(deep.roots), JSON.stringify({ pid, ...c, roots: deep?.roots })];
    });
    await step('Q15.2/Q16.3 one editor tab: Bicycle, model-tab title with conformance indicator', async () => {
        const tabs = await page.evaluate(TABS);
        // The indicator renders nothing for a conformant model (ConformanceIndicator.tsx:39), so its absence here is not checked.
        return [tabCount === 1 && tabs.length === 1 && tabs[0].type === 'model' && tabs[0].text.startsWith('Bicycle'), JSON.stringify(tabs)];
    });
    await step('FR-11.1 no palette of linguistic metaclasses in the MLM tab', async () =>
        [tabCount === 1 && (await page.locator(`${T} .editor-v2-palette`).count()) === 0, `palettes=${await page.locator(`${T} .editor-v2-palette`).count()}`]);
    await step('§6.3 no Duplicate in the MLM toolbar; Ctrl/Cmd+C then V on O0 adds no node', async () => {
        const dup = await page.locator(`${T} button[title="Duplicate selected"]`).count();
        const objs = () => page.evaluate((id: string) => (window as any).store.getState().idlookup[id]?.objects?.length ?? -1, deep?.id ?? '');
        const nodes = () => page.locator(`${T} .react-flow__node`).count();
        const before = { objs: await objs(), nodes: await nodes() };
        const box = await page.locator(`${T} .react-flow__node`, { hasText: 'O0' }).first().boundingBox();
        if (!box) throw new Error('no O0 node');
        await page.mouse.click(box.x + box.width / 2, box.y + box.height - 6);
        await page.waitForTimeout(400);
        // Proof that the keys acted on a selection (CLAUDE.md §5: an absence needs proof that the search ran).
        const selected = await page.locator(`${T} .react-flow__node.selected`).count();
        await page.keyboard.press(`${MOD}+c`);
        await page.waitForTimeout(400);
        await page.keyboard.press(`${MOD}+v`);
        await page.waitForTimeout(2000);
        const after = { objs: await objs(), nodes: await nodes() };
        return [tabCount === 1 && dup === 0 && selected === 1 && before.objs === 1 && after.objs === 1 && after.nodes === before.nodes, JSON.stringify({ dup, selected, before, after })];
    });
    await step('FR-11 MLM column: Levels, Selection, Problems, expanded (Q16.1) and collapsible', async () => {
        const read = () => page.evaluate((t: string) => [...document.querySelectorAll(`${t} .mlm-column .mlm-column__heading`)]
            .map((h) => ({ text: (h.textContent ?? '').trim(), expanded: h.getAttribute('aria-expanded') })), T);
        const first = await read();
        const heading = page.locator(`${T} .mlm-column .mlm-column__heading`).first();
        await heading.click({ timeout: 5000 });
        const collapsed = (await read())[0]?.expanded;
        await heading.click({ timeout: 5000 });
        const reopened = (await read())[0]?.expanded;
        const ok = JSON.stringify(first.map((h) => h.text)) === '["Levels","Selection","Problems"]' && first.every((h) => h.expanded === 'true')
            && collapsed === 'false' && reopened === 'true';
        return [ok, JSON.stringify({ first, collapsed, reopened })];
    });
    await step('C16.1 the column is left of the canvas and its three headings are not covered', async () => {
        const r = await page.evaluate((t: string) => {
            const col = document.querySelector(`${t} .mlm-column`)?.getBoundingClientRect();
            const flow = document.querySelector(`${t} .react-flow`)?.getBoundingClientRect();
            const heads = [...document.querySelectorAll(`${t} .mlm-column .mlm-column__heading`)].map((h) => {
                const b = h.getBoundingClientRect();
                const top = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
                return { text: (h.textContent ?? '').trim(), onTop: !!top && h.contains(top) };
            });
            return { left: !!col && !!flow && col.right <= flow.left + 1, heads };
        }, T);
        return [tabCount === 1 && r.left && r.heads.length === 3 && r.heads.every((h) => h.onTop), JSON.stringify(r)];
    });
    await step('open2 on the MLM language metamodel opens nothing and logs a warning', async () => {
        const langId = await page.evaluate(() => {
            const w = window as any; const idl = w.store.getState().idlookup;
            return (idl[w.LProject.getProject().id]?.metamodels ?? []).find((m: string) => idl[m]?._state?.mlm?.role === 'language') ?? null;
        });
        if (!langId) throw new Error('no language metamodel');
        const before = await page.evaluate(TABS);
        const warned = consoleWarnings.length;
        await page.evaluate((id: string) => { const w = window as any; void w.DockManager.open2(w.LPointerTargetable.fromPointer(id)); }, langId);
        await page.waitForTimeout(2000);
        const after = await page.evaluate(TABS);
        const warnings = consoleWarnings.slice(warned).filter((t) => /MLM language/.test(t));
        return [after.length === before.length && !after.some((t) => t.type === 'metamodel') && warnings.length >= 1, JSON.stringify({ before, after, warnings })];
    });
    await step('R.1 openBeside: the deep model opens beside in the MLM tab; the MLM language metamodel is refused', async () => {
        const ids = await page.evaluate(() => {
            const w = window as any; const idl = w.store.getState().idlookup; const pr = idl[w.LProject.getProject().id];
            return { deep: (pr?.models ?? []).find((m: string) => idl[m]?._state?.mlm?.role === 'deepModel') ?? null,
                lang: (pr?.metamodels ?? []).find((m: string) => idl[m]?._state?.mlm?.role === 'language') ?? null };
        });
        if (!ids.deep || !ids.lang) throw new Error('no deep model or language');
        await page.evaluate((id: string) => (window as any).DockManager.closeTab(id), ids.deep);
        await page.waitForTimeout(800);
        const closed = await page.locator('.mlm-tab').count();
        const deepOk = await page.evaluate((id: string) => (window as any).DockManager.openBeside('project_summary', id, 0.6), ids.deep);
        await page.locator('.mlm-tab').first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => undefined);
        await page.waitForTimeout(1500);
        const mlmTabs = await page.locator('.mlm-tab').count();
        const langOk = await page.evaluate((id: string) => (window as any).DockManager.openBeside('project_summary', id, 0.6), ids.lang);
        await page.waitForTimeout(1500);
        const tabs = await page.evaluate(TABS);
        return [closed === 0 && deepOk === true && mlmTabs === 1 && langOk === false && !tabs.some((t) => t.type === 'metamodel'),
            JSON.stringify({ closed, deepOk, mlmTabs, langOk, tabs })];
    });
}

/** A two-level project (as Task 12's smoke): metamodel persons_mm { Person }, model persons opened in its tab. */
async function twoLevel(page: Page): Promise<void> {
    const pid = await createProject(page, `S3_TWO_${Date.now()}`);
    if (!pid) throw new Error('two-level project not created');
    await openProject(page, pid);
    await page.evaluate(async () => { const w = window as any; const nb = await import('/src/pages/components/Navbar.tsx'); nb.createM2(w.LProject.getProject(), 'persons_mm'); });
    await page.waitForFunction(() => (window as any).LProject.getProject().metamodels.find((m: any) => m.name === 'persons_mm')?.packages?.length === 1, undefined, { timeout: WAIT_MS });
    await page.waitForTimeout(1500);
    await page.evaluate(() => { (window as any).LProject.getProject().metamodels.find((m: any) => m.name === 'persons_mm').packages[0].addClass('Person'); });
    await page.waitForTimeout(1500);
    await page.evaluate(async () => { const w = window as any; const nb = await import('/src/pages/components/Navbar.tsx'); const p = w.LProject.getProject(); nb.createM1(p, p.metamodels.find((m: any) => m.name === 'persons_mm'), true, 'persons'); });
    await page.waitForFunction(() => (window as any).LProject.getProject().models.some((m: any) => m.name === 'persons'), undefined, { timeout: WAIT_MS });
    const ids = await page.evaluate(() => { const p = (window as any).LProject.getProject(); return { model: p.models.find((m: any) => m.name === 'persons').id as string, mm: p.metamodels.find((m: any) => m.name === 'persons_mm').id as string }; });
    const A = '.dock-tabpane-active';
    await page.locator(`${A} .editor-v2`).first().waitFor({ state: 'visible', timeout: WAIT_MS }).catch(() => undefined);
    await page.waitForTimeout(2000);
    const view = async () => ({ editor: await page.locator(`${A} .editor-v2`).count(), mlmTab: await page.locator('.mlm-tab').count(),
        column: await page.locator('.mlm-column').count(), palette: await page.locator(`${A} .editor-v2-palette`).count() });
    await step('FR-11.2 a two-level project opens in the ordinary model tab, no MLM tab or column (positive control: the MLM tab was seen)', async () => {
        const v = await view();
        return [mlmTabSeen && v.editor === 1 && v.mlmTab === 0 && v.column === 0 && v.palette >= 1, JSON.stringify({ mlmTabSeen, ...v })];
    });
    // Positive control for the §6.3 absence check of the MLM tab: in the ordinary tab, Duplicate is shown and
    // Ctrl/Cmd+C then V on a selected node adds a canvas node. The control is broken when either does not hold.
    {
        const made = await page.evaluate(async (mid: string) => {
            const mod = await import('/src/components/editor-v2/hooks/createAdapter.ts');
            return mod.createInstance(mid, 'Person', null, null, { name: 'alice' }) as { ok: boolean };
        }, ids.model);
        await page.locator(`${A} .react-flow__node`, { hasText: 'alice' }).first().waitFor({ state: 'visible', timeout: WAIT_MS }).catch(() => undefined);
        await page.waitForTimeout(1500);
        // Paste adds canvas nodes (EditorV2.tsx:3019, setNodes), so the canvas node count is what it changes.
        const objs = () => page.locator(`${A} .react-flow__node`).count();
        const dup = await page.locator(`${A} button[title="Duplicate selected"]`).count();
        const before = await objs();
        const box = await page.locator(`${A} .react-flow__node`, { hasText: 'alice' }).first().boundingBox();
        if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height - 6);
        await page.waitForTimeout(400);
        const selected = await page.locator(`${A} .react-flow__node.selected`).count();
        await page.keyboard.press(`${MOD}+c`);
        await page.waitForTimeout(400);
        await page.keyboard.press(`${MOD}+v`);
        await page.waitForTimeout(2500);
        const after = await objs();
        control('positive control: in the ordinary tab, Duplicate is missing or Ctrl/Cmd+C then V adds no node',
            !(made.ok && dup === 1 && selected === 1 && after === before + 1), JSON.stringify({ made: made.ok, dup, selected, before, after }));
    }
    await page.evaluate((mm: string) => { (window as any).LPointerTargetable.fromPointer(mm).name = 'MLM language'; }, ids.mm);
    await page.waitForFunction((mm: string) => (window as any).store.getState().idlookup[mm]?.name === 'MLM language', ids.mm, { timeout: WAIT_MS }).catch(() => undefined);
    await page.evaluate((m: string) => { const w = window as any; w.DockManager.closeTab(m); }, ids.model);
    await page.waitForTimeout(800);
    await page.evaluate((m: string) => { const w = window as any; void w.DockManager.open2(w.LPointerTargetable.fromPointer(m)); }, ids.model);
    await page.locator(`${A} .editor-v2`).first().waitFor({ state: 'visible', timeout: WAIT_MS }).catch(() => undefined);
    await page.waitForTimeout(2000);
    await step('Review Focus 5: its metamodel renamed "MLM language", the model still opens in the ordinary tab (positive control: the MLM tab was seen)', async () => {
        const v = await view();
        const name = await page.evaluate((mm: string) => (window as any).store.getState().idlookup[mm]?.name, ids.mm);
        return [mlmTabSeen && name === 'MLM language' && v.editor === 1 && v.mlmTab === 0 && v.column === 0, JSON.stringify({ mlmTabSeen, name, ...v })];
    });
}

async function q162(page: Page): Promise<void> {
    const name = `BicycleCollab_${Date.now()}`;
    const pid = await uiCreate(page, name, { mlm: true, type: 'Collaborative' }).catch((e: unknown) => { console.log(`INFO uiCreate: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`); return null; });
    await step('Q16.2 MLM with project type Collaborative: a collaborative MLM project, opened in the MLM tab', async () => {
        const type = await page.evaluate((n: string) => (JSON.parse(localStorage.getItem('projects') || '[]') as Array<{ name?: string; type?: string }>).find((p) => p.name === n)?.type ?? null, name);
        const tab = await page.locator('.dock-tabpane-active .mlm-tab').count();
        return [!!pid && type === 'collaborative' && tab === 1, JSON.stringify({ pid, type, tab })];
    });
}

async function main(): Promise<number> {
    for (const part of [task15, q153, task16, twoLevel, q162]) {
        const { browser, page } = await launch();
        try {
            await part(page);
        } catch (e) {
            check(`${part.name} ran to the end`, false, e instanceof Error ? e.stack ?? e.message : String(e));
        } finally {
            await browser.close();
        }
    }
    return summary();
}

main().then((code) => { process.exitCode = code; }, (err: unknown) => {
    console.log(`ERROR ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
    summary();
    process.exitCode = 1;
});
