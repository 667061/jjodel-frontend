/**
 * Pure parts of the MLM tab's host hooks (thesis plan Task 19; design 02-design.md §9.6; requirements
 * 01-requirements.md statements 45, 46, 51, 55-57 at the unit level). The hooks at work in the MLM tab are checked
 * in the browser by scripts/smoke/mlm/s5Instantiate.ts (task19).
 *
 * mlmHostHooks.ts reaches the store, U and the shell, which do not load in node vitest (CLAUDE.md §17). Every
 * runtime import it may have outside the pure MLM core is replaced by a stub module (coordinator answer 7); the
 * functions under test must not call any of them.
 */
import { describe, expect, it, vi } from 'vitest';
import type { ContextMenuItem } from '../../editor-v2/ContextMenu';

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
vi.mock('../../../joiner', () => stubs.make());
vi.mock('../../../redux/store', () => stubs.make());
vi.mock('../../../common/U', () => stubs.make());
vi.mock('../../editor-v2/hooks/createAdapter', () => stubs.make());
vi.mock('../../editor-v2/utils/canvasSelection', () => stubs.make());
vi.mock('../../editor-v2/sync/canvasToJjom', () => stubs.make());
vi.mock('../../editor-v2/ContextMenu', () => stubs.make());
vi.mock('../shell/settle', () => stubs.make());

import { ADD_ATTRIBUTE_ITEM, DELETE_ITEM, EDGE_NOTE, ENUM_DELETE_NOTE, INSTANTIATE_ITEM, deleteDialog, mlmNodeMenu, stayingEdgeIds } from '../mlmHostHooks';

const DEFAULTS: ContextMenuItem[] = [{ label: 'Add child' }, { label: 'Duplicate' }, { label: 'Delete', danger: true }];
const acts = (busy = false) => ({ instantiate: vi.fn(), addAttribute: vi.fn(), del: vi.fn(), busy });
const labels = (xs: ContextMenuItem[]) => xs.map((x) => x.label);

describe('labels (design §9.6; statements 45, 46, 56, 57)', () => {
    it('basic: the three node menu labels, with U+2026 as the ellipsis', () => {
        expect(DELETE_ITEM).toBe('Delete (with instances)…');
        expect(INSTANTIATE_ITEM).toBe('Instantiate…');
        expect(ADD_ATTRIBUTE_ITEM).toBe('Add attribute…');
    });
    it('basic: the edge note is the exact text of statements 56 and 57', () =>
        expect(EDGE_NOTE).toBe("Types, supertypes and level membership can't be removed by deleting an edge."));
    it('basic: the enumeration note of S5-M0 C2', () => expect(ENUM_DELETE_NOTE).toBe('An enumeration is deleted with its level.'));
});

describe('mlmNodeMenu (design §9.6; statements 45-48)', () => {
    it('basic: statement 45: a clabject gets exactly Instantiate…, Add attribute…, Delete (with instances)…; no Add child, no Duplicate', () =>
        expect(labels(mlmNodeMenu('Clabject', DEFAULTS, acts()))).toEqual(['Instantiate…', 'Add attribute…', 'Delete (with instances)…']));

    it('basic: statement 46: a level gets only Delete (with instances)…', () =>
        expect(labels(mlmNodeMenu('Model', DEFAULTS, acts()))).toEqual(['Delete (with instances)…']));

    it('edge: a node of no MLM class gets an empty menu', () => expect(mlmNodeMenu(null, DEFAULTS, acts())).toEqual([]));

    it('basic: statements 47, 48: each item\'s onClick calls its action, and only that one', () => {
        const a = acts();
        const m = mlmNodeMenu('Clabject', DEFAULTS, a);
        m[0].onClick?.();
        expect([a.instantiate.mock.calls.length, a.addAttribute.mock.calls.length, a.del.mock.calls.length]).toEqual([1, 0, 0]);
        m[1].onClick?.();
        expect([a.instantiate.mock.calls.length, a.addAttribute.mock.calls.length, a.del.mock.calls.length]).toEqual([1, 1, 0]);
        m[2].onClick?.();
        expect([a.instantiate.mock.calls.length, a.addAttribute.mock.calls.length, a.del.mock.calls.length]).toEqual([1, 1, 1]);
        const lv = acts();
        mlmNodeMenu('Model', DEFAULTS, lv)[0].onClick?.();
        expect(lv.del).toHaveBeenCalledTimes(1);
    });

    it('edge: while busy, Instantiate… and Add attribute… are disabled; not busy, they are not', () => {
        expect(mlmNodeMenu('Clabject', DEFAULTS, acts(true)).slice(0, 2).map((x) => x.disabled)).toEqual([true, true]);
        expect(mlmNodeMenu('Clabject', DEFAULTS, acts(false)).slice(0, 2).every((x) => !x.disabled)).toBe(true);
    });

    it('edge: the defaults are not changed', () => {
        const d = structuredClone(DEFAULTS);
        mlmNodeMenu('Clabject', d, acts());
        mlmNodeMenu('Model', d, acts());
        expect(d).toEqual(DEFAULTS);
    });
});

describe('deleteDialog (design §9.6; statements 51, 60a; S5-M0 C4 wording, Elias 2026-12-07)', () => {
    it('basic: statement 51: names the clabject asked for, then the two instances in the given order, and their count', () =>
        expect(deleteDialog(['RacingFrame'], ['RocketA1XL', 'Frame134123'])).toEqual({
            title: 'Delete with instances',
            message: "Deleting 'RacingFrame' also deletes 2 instances: RocketA1XL, Frame134123.",
        }));
    it('edge: one instance: singular', () =>
        expect(deleteDialog(['RocketA1XL'], ['Frame134123'])).toEqual({ title: 'Delete with instances', message: "Deleting 'RocketA1XL' also deletes 1 instance: Frame134123." }));
    it('edge: a level in the delete says clabjects (singular and plural); several requested names are all quoted', () => {
        expect(deleteDialog(['O3'], ['Frame134123', 'Bike134123'], true).message).toBe("Deleting 'O3' also deletes 2 clabjects: Frame134123, Bike134123.");
        expect(deleteDialog(['O3', 'X'], ['Frame134123'], true).message).toBe("Deleting 'O3', 'X' also deletes 1 clabject: Frame134123.");
    });
    it('edge: three names keep their order', () =>
        expect(deleteDialog(['R'], ['b', 'a', 'c']).message).toBe("Deleting 'R' also deletes 3 instances: b, a, c."));
});

describe('stayingEdgeIds (design §9.6; statements 55, 56)', () => {
    const idl = {
        e1: { id: 'e1', className: 'DVoidEdge', start: 'v1', end: 'v2' },
        e2: { id: 'e2', className: 'DVoidEdge', start: 'v1', end: 'vGone' },
        e3: { id: 'e3', className: 'DVoidEdge', start: 'vGone', end: 'v2' },
        e5: { id: 'e5', className: 'DVoidEdge', start: 'v2', end: 'v1' },
        v1: { id: 'v1', className: 'DVertex', model: 'A' },
        v2: { id: 'v2', className: 'DVertex', model: 'B' },
    };
    it('basic: an edge stays when its record and both vertex records are there', () => expect(stayingEdgeIds(['e1'], idl)).toEqual(['e1']));
    it('edge: an edge whose record, start vertex or end vertex is gone does not stay; order is kept', () =>
        expect(stayingEdgeIds(['e5', 'e2', 'e3', 'e4', 'e1'], idl)).toEqual(['e5', 'e1']));
    it('edge: no edge ids -> none', () => expect(stayingEdgeIds([], idl)).toEqual([]));
});
