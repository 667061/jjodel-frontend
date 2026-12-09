/**
 * Pure parts of the Problems section (thesis plan Task 22; architecture §6.2, §6.4; FR-8.4, FR-8.7): the summary line,
 * the grouping by severity, the evaluated-rules footer, and which node and field a record selects. The section itself
 * (the live check, the clicks) is checked in the browser by scripts/smoke/mlm/s6Panel.ts.
 *
 * ProblemsSection.tsx imports useMlmCheck, which reads the store; the store (joiner) does not load in node vitest
 * (CLAUDE.md §17), so it is replaced by a stub module, as in shell/__tests__/edits.test.ts.
 */
import { describe, expect, it, vi } from 'vitest';
import { bc1, id, mutate } from '../../../model/mlm/__tests__/fixtures/bc1';
import { runChecker } from '../../../model/mlm/checker/runChecker';

const stubs = vi.hoisted(() => ({
    make: (): Record<string, unknown> => new Proxy({} as Record<string | symbol, unknown>, {
        get(t, k) {
            if (typeof k === 'symbol' || k === 'then' || k === '__esModule') return undefined;
            if (!(k in t)) t[k] = vi.fn();
            return t[k];
        },
        has: () => true,
    }) as Record<string, unknown>,
}));
vi.mock('../../../joiner', () => stubs.make());
vi.mock('../../../redux/store', () => stubs.make());

import { evaluatedText, groupBySeverity, problemsSummary, recordTarget } from '../sections/ProblemsSection';

const m = bc1();
const report = runChecker(m);
const rocket = id('O2/RocketA1XL');

describe('problemsSummary (FR-8.7: "0 errors, 4 warnings" on BC1)', () => {
    it('basic: BC1 as given -> "0 errors, 4 warnings"', () => expect(problemsSummary(report)).toBe('0 errors, 4 warnings'));

    it('edge: one of each is singular', () => {
        const r = { ...report, records: [{ ...report.records[0], severity: 'error' as const }, report.records[1]] };
        expect(problemsSummary(r)).toBe('1 error, 1 warning');
    });

    it('edge: no report yet -> "not checked yet"', () => expect(problemsSummary(null)).toBe('not checked yet'));
});

describe('groupBySeverity (architecture §6.2: records grouped by severity)', () => {
    it('basic: BC1 -> one warnings group with the four WF-12 records, in the checker\'s order', () => {
        const g = groupBySeverity(report.records);
        expect(g.map((x) => x.severity)).toEqual(['warning']);
        expect(g[0].records).toEqual(report.records);
    });

    it('edge: errors come first; empty groups are left out', () => {
        const bad = runChecker(mutate(m, (els) => els.set(rocket, { ...els.get(rocket), pot: { start: 1, end: 1, depth: 2 } })));
        const g = groupBySeverity(bad.records);
        expect(g.map((x) => x.severity)).toEqual(['error', 'warning']);
        expect(g[0].records.every((r) => r.severity === 'error')).toBe(true);
        expect(g[0].records.some((r) => r.rule === 'WF-10' && r.element === rocket)).toBe(true);
    });
});

describe('evaluatedText (FR-8.4: the footer lists the evaluated rule ids)', () => {
    it('basic: increment 1 -> WF-1 ... WF-18', () =>
        expect(evaluatedText(report)).toBe(`Evaluated: ${Array.from({ length: 18 }, (_, i) => `WF-${i + 1}`).join(', ')}`));
});

describe('recordTarget (FR-8.7: a record on a field selects its owner and opens the field)', () => {
    const rec = (element: string) => ({ ...report.records[0], element });

    it('basic: a record on RocketA1XL.material -> node RocketA1XL, field material', () =>
        expect(recordTarget(m, rec(id('O2/RocketA1XL/material')))).toEqual({ elementId: rocket, fieldId: id('O2/RocketA1XL/material') }));

    it('edge: a record on a clabject -> that clabject, no field', () =>
        expect(recordTarget(m, rec(rocket))).toEqual({ elementId: rocket, fieldId: null }));

    it('edge: a record on a level -> that level, no field', () => expect(recordTarget(m, rec(id('O2')))).toEqual({ elementId: id('O2'), fieldId: null }));

    it('edge: a record on an element no longer in the model -> its id, no field', () =>
        expect(recordTarget(m, rec('Pointer_S6_gone'))).toEqual({ elementId: 'Pointer_S6_gone', fieldId: null }));
});
