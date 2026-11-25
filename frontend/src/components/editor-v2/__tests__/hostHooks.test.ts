import { describe, expect, it } from 'vitest';
import type { ContextMenuItem } from '../ContextMenu';
import { applyNodeMenu, hostTakesDelete, type EditorV2HostHooks } from '../hostHooks';

const A: ContextMenuItem = { label: 'A' };
const B: ContextMenuItem = { label: 'B' };

describe('applyNodeMenu', () => {
    it('no hooks: defaults pass through', () => expect(applyNodeMenu(undefined, 'n', [A, B])).toEqual([A, B]));

    it('hooks without nodeMenuItems: defaults pass through', () =>
        expect(applyNodeMenu({ hidePalette: true }, 'n', [A, B])).toEqual([A, B]));

    it('menu hook replaces', () => expect(applyNodeMenu({ nodeMenuItems: (_, d) => [d[1]] }, 'n', [A, B])).toEqual([B]));

    it('menu hook receives the node id and the default items', () => {
        const seen: Array<[string, ContextMenuItem[]]> = [];
        const hooks: EditorV2HostHooks = { nodeMenuItems: (id, d) => { seen.push([id, d]); return d; } };
        applyNodeMenu(hooks, 'node-7', [A, B]);
        expect(seen).toEqual([['node-7', [A, B]]]);
    });
});

describe('hostTakesDelete', () => {
    it('delete: no hook → false; hook decides', () => {
        expect(hostTakesDelete(undefined, ['n'])).toBe(false);
        expect(hostTakesDelete({ onDeleteRequest: () => true }, ['n'])).toBe(true);
        expect(hostTakesDelete({ onDeleteRequest: () => true }, [])).toBe(false);
    });

    it('hooks without onDeleteRequest → false', () => expect(hostTakesDelete({ hidePalette: true }, ['n'])).toBe(false));

    it('hook returning false → false (Jjodel deletes as before)', () =>
        expect(hostTakesDelete({ onDeleteRequest: () => false }, ['n'])).toBe(false));

    it('hook receives the node ids; not called for no ids', () => {
        const calls: Array<readonly string[]> = [];
        const hooks: EditorV2HostHooks = { onDeleteRequest: (ids) => { calls.push(ids); return true; } };
        hostTakesDelete(hooks, []);
        hostTakesDelete(hooks, ['a', 'b']);
        expect(calls).toEqual([['a', 'b']]);
    });
});
