import { describe, it, expect, vi } from 'vitest';
import { applyNodeMenu, hostTakesDelete, hostTakesEdgeDelete, type EditorV2HostHooks } from '../hostHooks';
import type { ContextMenuItem } from '../ContextMenu';

const A: ContextMenuItem = { label: 'Add child' };
const B: ContextMenuItem = { label: 'Delete', danger: true };

describe('applyNodeMenu', () => {
    it('no hooks: defaults pass through', () => expect(applyNodeMenu(undefined, 'n', [A, B])).toEqual([A, B]));
    it('hooks without nodeMenuItems: defaults pass through', () => expect(applyNodeMenu({ hidePalette: true }, 'n', [A, B])).toEqual([A, B]));
    it('menu hook replaces', () => expect(applyNodeMenu({ nodeMenuItems: (_, d) => [d[1]] }, 'n', [A, B])).toEqual([B]));
    it('menu hook receives the node id and the defaults', () => {
        const seen: Array<[string, ContextMenuItem[]]> = [];
        const hooks: EditorV2HostHooks = { nodeMenuItems: (id, d) => { seen.push([id, d]); return []; } };
        expect(applyNodeMenu(hooks, 'node-7', [A, B])).toEqual([]);
        expect(seen).toEqual([['node-7', [A, B]]]);
    });
});

describe('hostTakesDelete', () => {
    it('delete: no hook -> false; hook decides', () => {
        expect(hostTakesDelete(undefined, ['n'])).toBe(false);
        expect(hostTakesDelete({ onDeleteRequest: () => true }, ['n'])).toBe(true);
        expect(hostTakesDelete({ onDeleteRequest: () => true }, [])).toBe(false);
    });
    it('hooks without onDeleteRequest -> false', () => expect(hostTakesDelete({ hidePalette: true }, ['n'])).toBe(false));
    it('hook answering false -> false', () => expect(hostTakesDelete({ onDeleteRequest: () => false }, ['n'])).toBe(false));
    it('hook receives the node ids; not asked for no ids', () => {
        const asked: Array<readonly string[]> = [];
        const hooks: EditorV2HostHooks = { onDeleteRequest: (ids) => { asked.push(ids); return true; } };
        hostTakesDelete(hooks, ['a', 'b']);
        hostTakesDelete(hooks, []);
        expect(asked).toEqual([['a', 'b']]);
    });
});

// S5 Task 19a (requirements statement 41; design 02-design.md §9.4).
describe('hostTakesDelete with edge ids (S5)', () => {
    it('basic: the hook receives the node ids and the edge ids', () => {
        const asked: Array<[readonly string[], readonly string[]]> = [];
        const hooks: EditorV2HostHooks = { onDeleteRequest: (ids, edgeIds) => { asked.push([ids, edgeIds]); return true; } };
        expect(hostTakesDelete(hooks, ['n1'], ['e1', 'e2'])).toBe(true);
        expect(asked).toEqual([[['n1'], ['e1', 'e2']]]);
    });
    it('edge: edgeIds defaults to []', () => {
        const asked: Array<readonly string[]> = [];
        const hooks: EditorV2HostHooks = { onDeleteRequest: (_ids, edgeIds) => { asked.push(edgeIds); return true; } };
        hostTakesDelete(hooks, ['n1']);
        expect(asked).toEqual([[]]);
    });
    it('edge: no node id -> false and the hook is not asked, even with edge ids', () => {
        const hook = vi.fn(() => true);
        expect(hostTakesDelete({ onDeleteRequest: hook }, [], ['e1'])).toBe(false);
        expect(hook).not.toHaveBeenCalled();
    });
    it('edge: it never asks onEdgeDeleteRequest', () => {
        const edgeHook = vi.fn(() => true);
        hostTakesDelete({ onDeleteRequest: () => false, onEdgeDeleteRequest: edgeHook }, ['n1'], ['e1']);
        expect(edgeHook).not.toHaveBeenCalled();
    });
});

describe('hostTakesEdgeDelete (S5)', () => {
    it('basic: no hooks, or hooks without onEdgeDeleteRequest -> false', () => {
        expect(hostTakesEdgeDelete(undefined, ['e1'])).toBe(false);
        expect(hostTakesEdgeDelete({ hidePalette: true, onDeleteRequest: () => true }, ['e1'])).toBe(false);
    });
    it('basic: the hook decides and receives the edge ids', () => {
        const asked: Array<readonly string[]> = [];
        expect(hostTakesEdgeDelete({ onEdgeDeleteRequest: (ids) => { asked.push(ids); return true; } }, ['e1', 'e2'])).toBe(true);
        expect(hostTakesEdgeDelete({ onEdgeDeleteRequest: () => false }, ['e1'])).toBe(false);
        expect(asked).toEqual([['e1', 'e2']]);
    });
    it('edge: no edge id -> false and the hook is not asked', () => {
        const hook = vi.fn(() => true);
        expect(hostTakesEdgeDelete({ onEdgeDeleteRequest: hook }, [])).toBe(false);
        expect(hook).not.toHaveBeenCalled();
    });
    it('edge: it never asks onDeleteRequest', () => {
        const nodeHook = vi.fn(() => true);
        expect(hostTakesEdgeDelete({ onDeleteRequest: nodeHook, onEdgeDeleteRequest: () => true }, ['e1'])).toBe(true);
        expect(nodeHook).not.toHaveBeenCalled();
    });
});
