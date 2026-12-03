import { describe, it, expect } from 'vitest';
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
    // S5 (architecture §6.3 as amended 2026-11-26): the host owns the whole selection.
    it('passes the node ids AND the selected edge ids to the hook (mutant: edge ids dropped)', () => {
        const asked: Array<[readonly string[], readonly string[]]> = [];
        const hooks: EditorV2HostHooks = { onDeleteRequest: (n, e) => { asked.push([n, e]); return true; } };
        expect(hostTakesDelete(hooks, ['n1'], ['e1', 'e2'])).toBe(true);
        expect(asked).toEqual([[['n1'], ['e1', 'e2']]]);
    });
    it('edge ids default to [] (mutant: undefined passed on)', () => {
        const asked: Array<readonly string[]> = [];
        const hooks: EditorV2HostHooks = { onDeleteRequest: (_n, e) => { asked.push(e); return true; } };
        hostTakesDelete(hooks, ['n1']);
        expect(asked).toEqual([[]]);
    });
    it('still false, hook not asked, for no node id even with edge ids (mutant: edges alone reach onDeleteRequest)', () => {
        let asked = 0;
        const hooks: EditorV2HostHooks = { onDeleteRequest: () => { asked++; return true; } };
        expect(hostTakesDelete(hooks, [], ['e1'])).toBe(false);
        expect(asked).toBe(0);
    });
});

describe('hostTakesEdgeDelete', () => {
    it('no hooks, or hooks without onEdgeDeleteRequest -> false', () => {
        expect(hostTakesEdgeDelete(undefined, ['e'])).toBe(false);
        expect(hostTakesEdgeDelete({ onDeleteRequest: () => true }, ['e'])).toBe(false);
    });
    it('no edge id -> false, hook not asked', () => {
        let asked = 0;
        expect(hostTakesEdgeDelete({ onEdgeDeleteRequest: () => { asked++; return true; } }, [])).toBe(false);
        expect(asked).toBe(0);
    });
    it('otherwise the hook decides (true / false / a non-boolean is false)', () => {
        expect(hostTakesEdgeDelete({ onEdgeDeleteRequest: () => true }, ['e'])).toBe(true);
        expect(hostTakesEdgeDelete({ onEdgeDeleteRequest: () => false }, ['e'])).toBe(false);
        expect(hostTakesEdgeDelete({ onEdgeDeleteRequest: () => undefined as unknown as boolean }, ['e'])).toBe(false);
    });
    it('the hook receives the edge ids', () => {
        const asked: Array<readonly string[]> = [];
        hostTakesEdgeDelete({ onEdgeDeleteRequest: (ids) => { asked.push(ids); return true; } }, ['e1', 'e2']);
        expect(asked).toEqual([['e1', 'e2']]);
    });
});
