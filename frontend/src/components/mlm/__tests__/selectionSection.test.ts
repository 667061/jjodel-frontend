/**
 * Pure part of the Selection section's level inspector (slice S7, Task 22a; FR-1.2, Elias's choice C2;
 * thesis/runs/S7-M2/01-requirements.md R-11, R-12; design 02-design.md §3.1 `levelHeader`): the header of the level
 * inspector uses the clabject form, `O0` for the untyped top level and `O1 : O0` below it. The rendered inspector
 * (potency editor, no clabject controls) is checked in the browser by scripts/smoke/mlm/s7Levels.ts.
 *
 * SelectionSection.tsx imports React, the shell (executor, edits) and the store; the store (joiner) and the modules
 * that do not load in node vitest are replaced by stub modules, as in levelsSection.test.ts and mlmHostHooks.test.ts.
 * levelHeader takes the deep model as an argument and must not call the stubs.
 */
import { describe, expect, it, vi } from 'vitest';
import { bc1, id, mutate } from '../../../model/mlm/__tests__/fixtures/bc1';
import type { DeepLevel } from '../../../model/mlm/types';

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
vi.mock('../../editor-v2/utils/canvasSelection', () => stubs.make());
vi.mock('../../editor-v2/sync/canvasToJjom', () => stubs.make());
vi.mock('../../editor-v2/ContextMenu', () => stubs.make());
vi.mock('../shell/settle', () => stubs.make());

import { levelHeader } from '../sections/SelectionSection';

const m = bc1();
const level = (mm: typeof m, x: string) => mm.elements.get(id(x)) as DeepLevel;

describe('levelHeader (R-11, R-12; C2: the clabject form `name : type`)', () => {
    it('basic: R-11 the untyped top level O0 -> "O0"', () => expect(levelHeader(m, level(m, 'O0'))).toBe('O0'));

    it('basic: R-12 O1 typed by O0 -> "O1 : O0"', () => expect(levelHeader(m, level(m, 'O1'))).toBe('O1 : O0'));

    it('basic: R-12 the lowest level O3 typed by O2 -> "O3 : O2"', () => expect(levelHeader(m, level(m, 'O3'))).toBe('O3 : O2'));

    it('edge: R-12 the type is shown by its name, not its id (O0 renamed Top: O1 -> "O1 : Top")', () => {
        const r = mutate(m, (els) => els.set('O0', { ...els.get('O0'), name: 'Top' }));
        expect(levelHeader(r, level(r, 'O1'))).toBe('O1 : Top');
    });

    it('edge: R-11 the level is shown by its name, not its id (O2 renamed Models -> "Models : O1")', () => {
        const r = mutate(m, (els) => els.set('O2', { ...els.get('O2'), name: 'Models' }));
        expect(levelHeader(r, level(r, 'O2'))).toBe('Models : O1');
    });

    it('edge: R-11 only the top level of a one-level model (bc1 onlyTop) -> "O0"', () => {
        const top = bc1({ onlyTop: true });
        expect(levelHeader(top, level(top, 'O0'))).toBe('O0');
    });

    it('edge: it never writes (pure)', () => {
        const before = JSON.stringify([...m.elements]);
        levelHeader(m, level(m, 'O1'));
        expect(JSON.stringify([...m.elements])).toBe(before);
    });
});
