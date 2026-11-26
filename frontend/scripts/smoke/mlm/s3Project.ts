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
        const deep = models.find((m: any) => m.name === 'Bicycle');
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

async function main(): Promise<number> {
    const { browser, page } = await launch();
    try {
        await task15(page);
    } catch (e) {
        check('s3Project ran to the end', false, e instanceof Error ? e.stack ?? e.message : String(e));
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
