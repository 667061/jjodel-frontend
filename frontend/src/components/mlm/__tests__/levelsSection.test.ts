/**
 * Pure parts of the Levels section (thesis plan Task 20; architecture §6.2): how the three potency inputs become a
 * stored potency (also used by the Selection section, Task 21), and how the literal list of "+ enumeration" is read.
 * The section itself is checked in the browser by scripts/smoke/mlm/s6Panel.ts.
 *
 * LevelsSection.tsx imports the shell (executor, edits), which reaches the store; the store (joiner) and the modules
 * that do not load in node vitest are replaced by stub modules, as in shell/__tests__/edits.test.ts.
 */
import { describe, expect, it, vi } from 'vitest';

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
vi.mock('../../../common/U', () => stubs.make());
vi.mock('../../editor-v2/hooks/createAdapter', () => stubs.make());
vi.mock('../../editor-v2/sync/canvasToJjom', () => stubs.make());
vi.mock('../shell/settle', () => stubs.make());

import { literalsFromText, potencyFromInputs } from '../sections/LevelsSection';

describe('potencyFromInputs (the three potency inputs -> a stored potency)', () => {
    it('basic: three ints', () => expect(potencyFromInputs('1', '1', '2')).toEqual({ ok: true, pot: { start: 1, end: 1, depth: 2 } }));
    it('edge: spaces around a number are ignored', () => expect(potencyFromInputs(' 2 ', '1', '1')).toEqual({ ok: true, pot: { start: 2, end: 1, depth: 1 } }));
    it('edge: three empty inputs clear the potency', () => expect(potencyFromInputs('', '', '')).toEqual({ ok: true, pot: { start: null, end: null, depth: null } }));
    it('edge: a partly filled potency is stored as given (WF-9 reports it; NFR-2)', () =>
        expect(potencyFromInputs('1', '', '')).toEqual({ ok: true, pot: { start: 1, end: null, depth: null } }));
    it('edge: a negative int is stored as given (WF-9 reports it)', () => expect(potencyFromInputs('-1', '1', '1')).toEqual({ ok: true, pot: { start: -1, end: 1, depth: 1 } }));
    it('edge: text that is no whole number is refused, naming the input', () => {
        expect(potencyFromInputs('a', '1', '1')).toEqual({ ok: false, message: "start: 'a' is not a whole number" });
        expect(potencyFromInputs('1', '1', '1.5')).toEqual({ ok: false, message: "depth: '1.5' is not a whole number" });
    });
});

describe('literalsFromText ("+ enumeration": literals separated by commas)', () => {
    it('basic: "red, green" -> [red, green]', () => expect(literalsFromText('red, green')).toEqual(['red', 'green']));
    it('edge: an empty field -> no literal (the planner refuses it)', () => expect(literalsFromText('  ')).toEqual([]));
    it('edge: an empty entry stays, so the planner can name it ("has an empty literal")', () => expect(literalsFromText('a,,b')).toEqual(['a', '', 'b']));
    it('edge: a duplicate stays, so the planner can name it', () => expect(literalsFromText('a, a')).toEqual(['a', 'a']));
});
