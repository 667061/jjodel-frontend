/**
 * twoLevelSmoke.ts -- NFR-3.1 two-level regression smoke (thesis plan Task 12).
 *
 * New offline project -> metamodel `Person { name: EString, age: EInt }` through the L-API
 * (createM2, addClass, addAttribute) -> model with one Person, age = 42, through createInstance
 * -> ProjectsApi.save -> reload -> reopen -> the canonical dump must equal the dump before the save.
 * A negative control (P12) expects age = 43 and must print FAIL.
 *
 * Expected output on a healthy tree: `SUMMARY pass=1 fail=1` (the one FAIL is the negative control).
 * The exit code is 0 exactly in that case. The dump is printed between DUMP-BEGIN and DUMP-END.
 *
 *   PROBE_URL=http://localhost:3072 MLM_BROWSER=msedge \
 *     node --disable-warning=ExperimentalWarning --experimental-strip-types scripts/smoke/mlm/twoLevelSmoke.ts
 */

import type { Page } from '@playwright/test';
import { PROBE_URL, check, clickPane, dumpModel, launch, summary } from './lib.ts';

const WAIT_MS = 60000;

async function createProject(page: Page, name: string): Promise<string> {
    await page.goto(`${PROBE_URL}/#/allProjects`, { waitUntil: 'domcontentloaded', timeout: 300000 });
    const newProject = page.locator('button', { hasText: 'New Project' }).first();
    await newProject.waitFor({ state: 'visible', timeout: 300000 });
    await newProject.click();
    await page.waitForTimeout(1200);
    await page.locator('input[type="text"]').first().fill(name);
    await page.locator('button', { hasText: /^Create/ }).last().click();
    await page.waitForFunction((n: string) => {
        const arr = JSON.parse(localStorage.getItem('projects') || '[]') as Array<{ name?: string }>;
        return arr.some((p) => p.name === n);
    }, name, { timeout: WAIT_MS });
    return page.evaluate((n: string) => {
        const arr = JSON.parse(localStorage.getItem('projects') || '[]') as Array<{ id: string; name?: string }>;
        return arr.filter((p) => p.name === n).pop()!.id;
    }, name);
}

async function openProject(page: Page, pid: string): Promise<void> {
    await page.goto(`${PROBE_URL}/#/project?id=${pid}`, { waitUntil: 'domcontentloaded', timeout: 300000 });
    await page.waitForFunction((id: string) => (window as any).LProject?.getProject?.()?.id === id, pid, { timeout: WAIT_MS });
    await page.waitForTimeout(3000);
}

/** Builds the metamodel and the model; returns the model id. */
async function buildTwoLevel(page: Page): Promise<string> {
    await page.evaluate(async () => {
        const w = window as any;
        const navbar = '/src/pages/components/Navbar.tsx';
        const nb = await import(navbar);
        nb.createM2(w.LProject.getProject(), 'smoke_mm');
    });
    await page.waitForFunction(() => (window as any).LProject.getProject().metamodels[0]?.packages?.length === 1, undefined, { timeout: WAIT_MS });
    await page.waitForTimeout(1500);
    await page.evaluate(() => { (window as any).LProject.getProject().metamodels[0].packages[0].addClass('Person'); });
    await page.waitForFunction(() => (window as any).LProject.getProject().metamodels[0].packages[0].classes
        .some((c: any) => c.name === 'Person'), undefined, { timeout: WAIT_MS });
    for (const [attr, type] of [['name', 'EString'], ['age', 'EInt']]) {
        await page.evaluate(async (a: string[]) => {
            const w = window as any;
            const sel = '/src/redux/selectors/selectors.ts';
            const mod = await import(sel);
            const S = mod.default ?? mod.Selectors;
            const typeId = w.LPointerTargetable.from(S.getPrimitiveType(a[1])).id;
            const pkg = w.LProject.getProject().metamodels[0].packages[0];
            pkg.classes.find((c: any) => c.name === 'Person').addAttribute(a[0], typeId);
        }, [attr, type]);
        await page.waitForFunction((n: string) => (window as any).LProject.getProject().metamodels[0].packages[0].classes
            .find((c: any) => c.name === 'Person').attributes.some((x: any) => x.name === n), attr, { timeout: WAIT_MS });
    }
    await page.waitForFunction(() => {
        const pkg = (window as any).LProject.getProject().metamodels[0].packages[0];
        const person = pkg.classes.find((c: any) => c.name === 'Person');
        return !!person && person.attributes.map((a: any) => a.name).sort().join(',') === 'age,name';
    }, undefined, { timeout: WAIT_MS });
    await page.evaluate(async () => {
        const w = window as any;
        const navbar = '/src/pages/components/Navbar.tsx';
        const nb = await import(navbar);
        const p = w.LProject.getProject();
        nb.createM1(p, p.metamodels[0], true, 'smoke_model');
    });
    await page.waitForFunction(() => (window as any).LProject.getProject().models.length === 1, undefined, { timeout: WAIT_MS });
    const modelId = await page.evaluate(() => (window as any).LProject.getProject().models[0].id as string);
    // The model's editor tab mounts its canvas; a click on the pane, as a user would, before the edit.
    await page.locator('.dock-tabpane-active .react-flow__pane').first().waitFor({ state: 'visible', timeout: WAIT_MS });
    await page.waitForTimeout(2000);
    await clickPane(page);
    const created = await page.evaluate(async (mid: string) => {
        const ca = '/src/components/editor-v2/hooks/createAdapter.ts';
        const mod = await import(ca);
        return mod.createInstance(mid, 'Person', null, null, { name: 'Alice', age: 42 }) as { ok: boolean; reason?: string };
    }, modelId);
    if (!created.ok) throw new Error(`createInstance failed: ${created.reason}`);
    await page.waitForFunction((mid: string) => {
        const idl = (window as any).store.getState().idlookup;
        const m = idl[mid];
        if (!m || (m.objects ?? []).length !== 1) return false;
        const o = idl[m.objects[0]];
        const vals = (o?.features ?? []).map((v: string) => idl[v]?.values ?? []);
        return vals.length === 2 && vals.every((v: unknown[]) => v.length === 1);
    }, modelId, { timeout: WAIT_MS });
    await page.waitForTimeout(1500);
    return modelId;
}

async function save(page: Page): Promise<void> {
    await page.evaluate(async () => {
        const w = window as any;
        const api = '/src/api/persistance/projects.ts';
        const mod = await import(api);
        await mod.ProjectsApi.save(w.LProject.getProject(), { silent: true });
    });
    await page.waitForTimeout(1500);
}

async function reloadAndReopen(page: Page, pid: string): Promise<void> {
    await page.goto(`${PROBE_URL}/#/allProjects`, { waitUntil: 'domcontentloaded', timeout: 300000 });
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 300000 });
    await page.locator('button', { hasText: 'New Project' }).first().waitFor({ state: 'visible', timeout: 300000 });
    await openProject(page, pid);
}

async function main(): Promise<number> {
    const { browser, page } = await launch();
    let mainOk = false;
    let negativeOk = true;
    try {
        const pid = await createProject(page, `NFR31_${Date.now()}`);
        await openProject(page, pid);
        const modelId = await buildTwoLevel(page);
        const before = await dumpModel(page, modelId);
        await save(page);
        await reloadAndReopen(page, pid);
        const after = await dumpModel(page, modelId);

        console.log('DUMP-BEGIN');
        console.log(after);
        console.log('DUMP-END');

        const lines = before.split('\n');
        const wellFormed = lines.length === 1 && lines[0].includes('class=Person') && /\bage=\[("?)42\1\]/.test(lines[0]);
        mainOk = wellFormed && after === before;
        check('NFR-3.1 dump after save, reload and reopen equals the dump before the save', mainOk,
            mainOk ? `(${lines.length} object)` : `wellFormed=${wellFormed}\nBEFORE:\n${before}\nAFTER:\n${after}`);

        // Negative control (P12): the same comparison against a dump that expects age = 43.
        const expected43 = before.replace(/\bage=\[("?)42\1\]/, (_m, q: string) => `age=[${q}43${q}]`);
        if (expected43 === before) throw new Error('negative control could not be built: no age=42 in the dump');
        negativeOk = after === expected43;
        check('negative control (P12): dump after reload has age = 43', negativeOk, negativeOk ? '' : '(expected FAIL)');
    } finally {
        await browser.close();
    }
    summary();
    return mainOk && !negativeOk ? 0 : 1;
}

main().then((code) => { process.exitCode = code; }, (err: unknown) => {
    console.log(`ERROR ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
    summary();
    process.exitCode = 1;
});
