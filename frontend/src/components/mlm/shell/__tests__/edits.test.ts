/**
 * Pure parts of the S5 edits (thesis plan Task 18; design 02-design.md §9.3; requirements 01-requirements.md
 * statements 22b and 35a at the unit level). The store-touching behaviour is checked in the browser by
 * scripts/smoke/mlm/s5Instantiate.ts (task18).
 *
 * edits.ts reaches the store, the joiner barrel and U, which do not load in node vitest (CLAUDE.md §17). Every
 * runtime import it may have outside the pure MLM core is replaced by a stub module (coordinator answer 7); the two
 * pure functions under test must not call any of them. planTopClabject runs on the bc1() fixture (answer 9).
 */
import { describe, expect, it, vi } from 'vitest';
import { bc1, id } from '../../../../model/mlm/__tests__/fixtures/bc1';

/** A module stub: every named export is a vi.fn; never thenable. */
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
vi.mock('../../../../joiner', () => stubs.make());
vi.mock('../../../../redux/store', () => stubs.make());
vi.mock('../../../../common/U', () => stubs.make());
vi.mock('../../../editor-v2/hooks/createAdapter', () => stubs.make());
vi.mock('../../../editor-v2/utils/canvasSelection', () => stubs.make());
vi.mock('../../../editor-v2/sync/canvasToJjom', () => stubs.make());
vi.mock('../settle', () => stubs.make());

import { literalsProblem, planTopClabject } from '../edits';

const m = bc1();

describe('planTopClabject (design §9.3; statements 22, 22b)', () => {
    it('basic: null for a new name on a level', () => expect(planTopClabject(m, { levelId: id('O0'), name: 'Frame' })).toBeNull());

    it('edge: statement 22b: an empty name is refused', () =>
        expect(planTopClabject(m, { levelId: id('O0'), name: '' })).toMatchObject({ ok: false, message: 'A new clabject needs a name (R-INST-2)' }));

    it('edge: statement 22b: a name already used in the level is refused, naming the level', () =>
        expect(planTopClabject(m, { levelId: id('O0'), name: 'Bicycle' })).toMatchObject({ ok: false, message: "'O0' already has an element named 'Bicycle' (R-INST-2)" }));

    it('edge: the same name on another level is not a clash (C10: "a name already used in the level")', () =>
        expect(planTopClabject(m, { levelId: id('O1'), name: 'Bicycle' })).toBeNull());

    it('edge: an id that is no element is not a level', () =>
        expect(planTopClabject(m, { levelId: 'Pointer_S5_nope', name: 'X' })).toMatchObject({ ok: false, message: "'Pointer_S5_nope' is not a level (R-INST-2)" }));

    it('edge: a clabject id is not a level', () => {
        const r = planTopClabject(m, { levelId: id('O0/Bicycle'), name: 'X' });
        expect(r).toMatchObject({ ok: false });
        expect(r?.message).toMatch(/^'.+' is not a level \(R-INST-2\)$/);
    });

    it('edge: it never writes (pure)', () => {
        const before = JSON.stringify([...m.elements]);
        planTopClabject(m, { levelId: id('O0'), name: 'Bicycle' });
        planTopClabject(m, { levelId: id('O0'), name: 'New' });
        expect(JSON.stringify([...m.elements])).toBe(before);
    });
});

describe('literalsProblem (design §9.3; statements 32, 35, 35a)', () => {
    it('basic: null for the BC1 literals and for the four of statement 35', () => {
        expect(literalsProblem('FrameMaterial', ['steel', 'aluminum', 'carbon'])).toBeNull();
        expect(literalsProblem('FrameMaterial', ['steel', 'aluminum', 'carbon', 'titanium'])).toBeNull();
    });

    it('edge: no literal', () => expect(literalsProblem('FrameMaterial', [])).toBe("Enumeration 'FrameMaterial' needs at least one literal (R-FEAT-2)"));

    it('edge: statement 35a: an empty literal', () => expect(literalsProblem('FrameMaterial', ['steel', ''])).toBe("Enumeration 'FrameMaterial' has an empty literal (R-FEAT-2)"));

    it('edge: statement 35a: a duplicate literal, named', () =>
        expect(literalsProblem('FrameMaterial', ['steel', 'carbon', 'steel'])).toBe("Enumeration 'FrameMaterial' has the literal 'steel' twice (R-FEAT-2)"));

    it('edge: statement 35a: a literal made only of spaces is one planAddEnumeration refuses, so it is a problem too', () =>
        expect(literalsProblem('FrameMaterial', ['steel', '  '])).not.toBeNull());
});
