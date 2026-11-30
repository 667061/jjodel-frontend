/**
 * s3Project.ts -- the MLM project kind (thesis plan Tasks 15 and 16, slice S3), in the browser.
 *
 * Task 15: `createMlmProject({ name: 'Bicycle', ... })` called in the page on the dashboard. It builds the MLM language
 * and the deep model in the dashboard store, saves, and opens the project (Elias, C15.2 (ii)). Then:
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
import { URL, WAIT_MS, check, control, launch, summary } from './lib.ts';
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
    // The first open builds the project (pendingBuild). Before the builder is imported at startup (Task 16), the
    // build is started here by hand; buildPendingProject does nothing when the listener already runs it.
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

async function main(): Promise<number> {
    for (const part of [task15, q153]) {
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
