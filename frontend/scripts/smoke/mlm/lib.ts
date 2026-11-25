/**
 * lib.ts -- shared E2E helpers for the MLM scripts in this folder (thesis plan Task 12, architecture §8.2).
 *
 * Library-driven Playwright, run against a dev server that is already running:
 *   PROBE_URL=http://localhost:3072 MLM_BROWSER=msedge \
 *     node --disable-warning=ExperimentalWarning --experimental-strip-types scripts/smoke/mlm/<file>.ts
 * The browser is the installed one named by MLM_BROWSER (default 'msedge'); nothing is downloaded.
 */

import { chromium, type Browser, type Page } from '@playwright/test';
import { seed } from '../states.ts';

export const PROBE_URL = (process.env.PROBE_URL || 'http://localhost:3072').replace(/\/$/, '');
if (new URL(PROBE_URL).port === '3001') throw new Error(`PROBE_URL ${PROBE_URL}: never 3001, the scripts create projects`);

/**
 * Launches the browser and opens one page, seeded before the first script of the page runs:
 * offline mode and the offline user (states.ts `seed`), every welcome-modal key including
 * `jjodel_welcome_3_1_1_seen`, which 3.1.2 reads (src/components/WelcomeModal/WelcomeModal.tsx:6;
 * T2.1 §2), and the `__name` shim of README-probes.md. The page is left on PROBE_URL.
 */
export async function launch(): Promise<{ browser: Browser; page: Page }> {
    const browser = await chromium.launch({
        channel: process.env.MLM_BROWSER ?? 'msedge',
        headless: !process.env.HEADED,
    });
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await seed(ctx, false);
    await ctx.addInitScript(() => {
        (globalThis as any).__name = (f: unknown) => f;
        localStorage.setItem('jjodel_welcome_3_1_1_seen', '1');
    });
    const page = await ctx.newPage();
    page.on('pageerror', (e: Error) => console.log(`PAGEERROR ${e.message}`));
    await page.goto(`${PROBE_URL}/#/allProjects`, { waitUntil: 'domcontentloaded', timeout: 300000 });
    return { browser, page };
}

/**
 * Clicks the visible canvas pane of the active tab at (50, 50). EditorV2 records undo entries only
 * after a real pointer or key gesture on its panel; a click elsewhere (the properties overlay in the
 * bottom-right corner) does not count (T2.2 §7.2). Throws when no visible pane is found.
 */
export async function clickPane(page: Page): Promise<void> {
    const pane = page.locator('.dock-tabpane-active .react-flow__pane').first();
    if (!(await pane.isVisible())) throw new Error('clickPane: no visible canvas pane in the active tab');
    await pane.click({ position: { x: 50, y: 50 } });
}

/**
 * Canonical dump of one model: one line per DObject of the model, sorted by containment path.
 * Each line holds the path, the class name, the name, the father kind, every slot as
 * `name=values` with pointers resolved to paths, and `_state` with sorted keys.
 * Ids are left out (they differ between runs); pointers appear only as paths.
 * Read from the store (`window.store.getState().idlookup`, the `windoww.store` global).
 */
export async function dumpModel(page: Page, modelId: string): Promise<string> {
    const lines = await page.evaluate((mid: string) => {
        const idl = (window as any).store.getState().idlookup as Record<string, any>;
        const canon = (v: unknown): unknown => {
            if (Array.isArray(v)) return v.map(canon);
            if (v && typeof v === 'object') {
                const out: Record<string, unknown> = {};
                for (const k of Object.keys(v as object).sort()) out[k] = canon((v as any)[k]);
                return out;
            }
            return v;
        };
        const slotName = (valueId: string): string => idl[idl[valueId]?.instanceof]?.name ?? '?';
        const memo: Record<string, string> = {};
        // Path of a record: the model is its name; an object is <container path>/<name or <Class>[i]>;
        // an object inside a slot is <owner path>/<slot name>/<...>. Other records: <className>:<name>.
        const pathOf = (id: string, depth = 0): string => {
            if (memo[id]) return memo[id];
            const d = idl[id];
            if (!d) return 'MISSING';
            if (depth > 50) return 'CYCLE';
            let p: string;
            if (d.className === 'DModel') p = String(d.name);
            else if (d.className === 'DEnumLiteral') p = `${idl[d.father]?.name ?? '?'}.${d.name}`;
            else if (d.className === 'DObject') {
                const f = idl[d.father];
                const siblings: string[] = f?.className === 'DValue' ? (f.values ?? []) : (f?.objects ?? []);
                const own = d.name ? String(d.name) : `<${idl[d.instanceof]?.name ?? '?'}>[${siblings.indexOf(id)}]`;
                if (f?.className === 'DValue') p = `${pathOf(f.father, depth + 1)}/${slotName(f.id)}/${own}`;
                else p = `${pathOf(d.father, depth + 1)}/${own}`;
            } else p = `${d.className}:${d.name ?? '?'}`;
            memo[id] = p;
            return p;
        };
        const objs = Object.values(idl).filter((d: any) => {
            if (d?.className !== 'DObject') return false;
            for (let cur = d, i = 0; cur && i < 60; cur = idl[cur.father], i++) if (cur.id === mid) return true;
            return false;
        });
        const out = objs.map((o: any) => {
            const slots = (o.features ?? []).map((vid: string) => {
                const v = idl[vid];
                const vals = (v?.values ?? []).map((x: unknown) => (typeof x === 'string' && idl[x] ? pathOf(x) : x));
                return `${slotName(vid)}=${JSON.stringify(vals)}`;
            }).sort();
            return `${pathOf(o.id)} | class=${idl[o.instanceof]?.name} | name=${JSON.stringify(o.name ?? null)}`
                + ` | father=${idl[o.father]?.className} | ${slots.join(' ')} | _state=${JSON.stringify(canon(o._state ?? {}))}`;
        });
        return out.sort();
    }, modelId);
    return lines.join('\n');
}

let passCount = 0;
let failCount = 0;

/** Prints `PASS|FAIL <label> <detail>` and counts the result. */
export function check(label: string, ok: boolean, detail?: string): void {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` ${detail}` : ''}`);
    if (ok) passCount++;
    else failCount++;
}

/** Prints `SUMMARY pass=<n> fail=<n>` and returns an exit code: 0 when nothing failed, otherwise 1. */
export function summary(): number {
    console.log(`SUMMARY pass=${passCount} fail=${failCount}`);
    return failCount === 0 ? 0 : 1;
}
