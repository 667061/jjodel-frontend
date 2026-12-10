/**
 * Pure parts of useMlmSelection (thesis plan Task 20; architecture §6.2, the selection channel #157): which clabject
 * and field the column shows, from the element ids of CANVAS_SELECTION_CHANGED and from a field chosen in the column.
 * The hook itself (React state, the window listener) is checked in the browser by scripts/smoke/mlm/s6Panel.ts.
 *
 * Slice S7 (Task 22a, FR-1.2, Elias's choice C1; thesis/runs/S7-M2/01-requirements.md R-01 to R-04, R-06 to R-08):
 * a level (Model) is now an MLM element that the canvas selection selects, and levelFromCanvas says which level the
 * canvas selection makes current. Two expectations of S6 are reversed by R-01 and R-03 (listed in 03-tests.md §3).
 *
 * useMlmSelection.ts imports React, the store and the events registry; the store (joiner) does not load in node
 * vitest (CLAUDE.md §17), so it is replaced by a stub module, as in shell/__tests__/edits.test.ts. The functions under
 * test take the deep model as an argument and must not call the stub.
 */
import { describe, expect, it, vi } from 'vitest';
import { bc1, id } from '../../../model/mlm/__tests__/fixtures/bc1';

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

import { levelFromCanvas, levelRowClick, selectionFromCanvas, selectionOfField } from '../useMlmSelection';

const m = bc1();
const NONE = { clabjectId: null, fieldId: null };
const rocket = id('O2/RocketA1XL');
const weight = id('O2/RocketA1XL/weight');

describe('selectionFromCanvas (architecture §6.2: a clabject is selected when its element id comes with CANVAS_SELECTION_CHANGED)', () => {
    it('basic: one clabject selected on the canvas -> that clabject, no field', () =>
        expect(selectionFromCanvas(m, NONE, [rocket])).toEqual({ clabjectId: rocket, fieldId: null }));

    it('basic: R-01 (FR-1.2, C1) a level (Model) node selected on the canvas -> that level is the selection', () =>
        expect(selectionFromCanvas(m, NONE, [id('O2')])).toEqual({ clabjectId: id('O2'), fieldId: null }));

    it('basic: R-01 the untyped top level O0 is selectable too', () =>
        expect(selectionFromCanvas(m, NONE, [id('O0')])).toEqual({ clabjectId: id('O0'), fieldId: null }));

    it('basic: R-02 (regression) a clabject node -> that clabject, as at the base, also when a level was selected before', () =>
        expect(selectionFromCanvas(m, { clabjectId: id('O2'), fieldId: null }, [rocket])).toEqual({ clabjectId: rocket, fieldId: null }));

    it('edge: R-03 a level and a clabject -> the level, the first MLM element in the order of elementIds', () =>
        expect(selectionFromCanvas(m, NONE, [id('O2'), rocket, id('O2/ChallengerA2XL')])).toEqual({ clabjectId: id('O2'), fieldId: null }));

    it('edge: R-03 a clabject and then a level -> the clabject (order, not class, decides)', () =>
        expect(selectionFromCanvas(m, NONE, [rocket, id('O2')])).toEqual({ clabjectId: rocket, fieldId: null }));

    it('edge: R-03 an id not in the deep model before a level is skipped: the level is the first MLM element', () =>
        expect(selectionFromCanvas(m, NONE, ['Pointer_S7_nope', id('O1'), rocket])).toEqual({ clabjectId: id('O1'), fieldId: null }));

    it('edge: R-04 an empty selection clears both', () =>
        expect(selectionFromCanvas(m, { clabjectId: rocket, fieldId: weight }, [])).toEqual(NONE));

    it('edge: R-04 an empty selection after a level was selected clears it', () =>
        expect(selectionFromCanvas(m, { clabjectId: id('O0'), fieldId: null }, [])).toEqual(NONE));

    it('edge: an id not in the deep model (another model, a deleted element) is ignored', () =>
        expect(selectionFromCanvas(m, NONE, ['Pointer_S6_nope'])).toEqual(NONE));

    it('edge: the chosen field stays when its owner is (still) the selected clabject (FR-8.7: owner selected after the field was chosen)', () =>
        expect(selectionFromCanvas(m, { clabjectId: rocket, fieldId: weight }, [rocket])).toEqual({ clabjectId: rocket, fieldId: weight }));

    it('edge: the chosen field is dropped when another clabject is selected', () =>
        expect(selectionFromCanvas(m, { clabjectId: rocket, fieldId: weight }, [id('O2/ChallengerA2XL')])).toEqual({ clabjectId: id('O2/ChallengerA2XL'), fieldId: null }));

    it('edge: R-01 the chosen field is dropped when a level is selected', () =>
        expect(selectionFromCanvas(m, { clabjectId: rocket, fieldId: weight }, [id('O2')])).toEqual({ clabjectId: id('O2'), fieldId: null }));
});

describe('levelFromCanvas (FR-1.2, C1: the level a canvas selection makes current; null = leave the current level)', () => {
    it('basic: R-06 a level node selected -> that level', () => expect(levelFromCanvas(m, [id('O0')])).toBe(id('O0')));

    it('basic: R-06 a lower level node selected -> that level', () => expect(levelFromCanvas(m, [id('O3')])).toBe(id('O3')));

    it('basic: R-07 a clabject selected -> null (the current level stays, also when the clabject is on another level)', () =>
        expect(levelFromCanvas(m, [rocket])).toBeNull());

    it('edge: R-07 an untyped clabject on O0 selected -> null, not O0 (selecting a clabject never moves the current level)', () =>
        expect(levelFromCanvas(m, [id('O0/Bicycle')])).toBeNull());

    it('edge: R-08 an empty selection (pane click) -> null (the current level stays)', () => expect(levelFromCanvas(m, [])).toBeNull());

    it('edge: R-03 multi-selection, level first -> that level', () => expect(levelFromCanvas(m, [id('O1'), rocket])).toBe(id('O1')));

    it('edge: R-03 multi-selection, clabject first -> null (the first MLM element is a clabject)', () =>
        expect(levelFromCanvas(m, [rocket, id('O1')])).toBeNull());

    it('edge: R-03 two levels -> the first in order', () => expect(levelFromCanvas(m, [id('O3'), id('O1')])).toBe(id('O3')));

    it('edge: an id not in the deep model is skipped; only unknown ids -> null', () => {
        expect(levelFromCanvas(m, ['Pointer_S7_nope', id('O2')])).toBe(id('O2'));
        expect(levelFromCanvas(m, ['Pointer_S7_nope'])).toBeNull();
    });
});

describe('selectionOfField (a field chosen in the column selects its owner)', () => {
    it('basic: an attribute -> its owner and the attribute', () =>
        expect(selectionOfField(m, weight)).toEqual({ clabjectId: rocket, fieldId: weight }));

    it('edge: a clabject id is no field -> null', () => expect(selectionOfField(m, rocket)).toBeNull());

    it('edge: a level id is no field -> null', () => expect(selectionOfField(m, id('O2'))).toBeNull());

    it('edge: an unknown id -> null', () => expect(selectionOfField(m, 'Pointer_S6_nope')).toBeNull());
});

/** C13 (02-design.md §3.1 amendment; 05-test-recheck.md): a row click always makes the level current, and selects it on
 *  the canvas only when it has a vertex. `vertexId` is the caller's vertexOf(levelId); the ids are opaque here. */
describe('levelRowClick (FR-1.2, C1, C13: what a click on a level row in the Levels section does)', () => {
    const vO1 = 'Pointer_S7_vertex_of_O1';

    it('basic: R-05 a level with a vertex -> it becomes current and is selected on the canvas', () =>
        expect(levelRowClick(id('O1'), vO1)).toEqual({ current: id('O1'), selectOnCanvas: true }));

    it('basic: R-09 a level with no vertex -> it becomes current, and nothing is selected on the canvas', () =>
        expect(levelRowClick(id('O1'), null)).toEqual({ current: id('O1'), selectOnCanvas: false }));

    it('edge: R-05 current is the level, never its vertex id; selectOnCanvas is the boolean true, not the vertex id', () => {
        const a = levelRowClick(id('O0'), vO1);
        expect(a.current).toBe(id('O0'));
        expect(a.current).not.toBe(vO1);
        expect(a.selectOnCanvas).toBe(true);
    });

    it('edge: R-09 with no vertex the current level is still the level (not null), and selectOnCanvas is the boolean false', () => {
        const a = levelRowClick(id('O3'), null);
        expect(a.current).toBe(id('O3'));
        expect(a.selectOnCanvas).toBe(false);
    });

    it('edge: the decision depends on this call only: the same level with a vertex, then without, then with again', () => {
        expect(levelRowClick(id('O2'), vO1).selectOnCanvas).toBe(true);
        expect(levelRowClick(id('O2'), null).selectOnCanvas).toBe(false);
        expect(levelRowClick(id('O2'), vO1).selectOnCanvas).toBe(true);
    });

    it('scale: all four BC1 levels and 1000 generated level ids, alternating vertex and no vertex -> current is always the level, selectOnCanvas exactly when a vertex is given', () => {
        const levels = [id('O0'), id('O1'), id('O2'), id('O3'), ...Array.from({ length: 1000 }, (_, i) => `Pointer_S7_level_${i}`)];
        const wrong = levels.flatMap((l, i) => {
            const v = i % 2 === 0 ? `Pointer_S7_vertex_${i}` : null;
            const a = levelRowClick(l, v);
            return a.current === l && a.selectOnCanvas === (v !== null) ? [] : [{ l, v, a }];
        });
        expect(wrong).toEqual([]);
    });
});
