/**
 * Pure parts of useMlmSelection (thesis plan Task 20; architecture §6.2, the selection channel #157): which clabject
 * and field the column shows, from the element ids of CANVAS_SELECTION_CHANGED and from a field chosen in the column.
 * The hook itself (React state, the window listener) is checked in the browser by scripts/smoke/mlm/s6Panel.ts.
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

import { selectionFromCanvas, selectionOfField } from '../useMlmSelection';

const m = bc1();
const NONE = { clabjectId: null, fieldId: null };
const rocket = id('O2/RocketA1XL');
const weight = id('O2/RocketA1XL/weight');

describe('selectionFromCanvas (architecture §6.2: a clabject is selected when its element id comes with CANVAS_SELECTION_CHANGED)', () => {
    it('basic: one clabject selected on the canvas -> that clabject, no field', () =>
        expect(selectionFromCanvas(m, NONE, [rocket])).toEqual({ clabjectId: rocket, fieldId: null }));

    it('edge: a level (Model) is not a clabject -> nothing', () =>
        expect(selectionFromCanvas(m, NONE, [id('O2')])).toEqual(NONE));

    it('edge: a level and a clabject -> the clabject (the first clabject in selection order)', () =>
        expect(selectionFromCanvas(m, NONE, [id('O2'), rocket, id('O2/ChallengerA2XL')])).toEqual({ clabjectId: rocket, fieldId: null }));

    it('edge: an empty selection clears both', () =>
        expect(selectionFromCanvas(m, { clabjectId: rocket, fieldId: weight }, [])).toEqual(NONE));

    it('edge: an id not in the deep model (another model, a deleted element) is ignored', () =>
        expect(selectionFromCanvas(m, NONE, ['Pointer_S6_nope'])).toEqual(NONE));

    it('edge: the chosen field stays when its owner is (still) the selected clabject (FR-8.7: owner selected after the field was chosen)', () =>
        expect(selectionFromCanvas(m, { clabjectId: rocket, fieldId: weight }, [rocket])).toEqual({ clabjectId: rocket, fieldId: weight }));

    it('edge: the chosen field is dropped when another clabject is selected', () =>
        expect(selectionFromCanvas(m, { clabjectId: rocket, fieldId: weight }, [id('O2/ChallengerA2XL')])).toEqual({ clabjectId: id('O2/ChallengerA2XL'), fieldId: null }));
});

describe('selectionOfField (a field chosen in the column selects its owner)', () => {
    it('basic: an attribute -> its owner and the attribute', () =>
        expect(selectionOfField(m, weight)).toEqual({ clabjectId: rocket, fieldId: weight }));

    it('edge: a clabject id is no field -> null', () => expect(selectionOfField(m, rocket)).toBeNull());

    it('edge: an unknown id -> null', () => expect(selectionOfField(m, 'Pointer_S6_nope')).toBeNull());
});
