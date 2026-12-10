/**
 * The host-hook side of slice S7, Task 23 (FR-9.4; thesis/runs/S7-M2/01-requirements.md R-26, R-32a; design
 * 02-design.md §4.1 `mlmHostHooks.ts (additions)`): the MLM tab's hooks gain `layout`, `executorHooks.placeNewNode` is
 * `placeOnCanvas`, and both never break the operation they serve. In node vitest no MLM column is mounted (there is no
 * document), which is C8's case "no MLM canvas mounted": placement must do nothing, write nothing and not throw.
 * The canvas behaviour is checked in the browser by scripts/smoke/mlm/s7Layout.ts.
 *
 * mlmHostHooks.ts reaches the store, U and the shell, which do not load in node vitest (CLAUDE.md §17); every runtime
 * import outside the pure MLM core is replaced by a stub module, as in mlmHostHooks.test.ts.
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
vi.mock('../../editor-v2/utils/canvasSelection', () => stubs.make());
vi.mock('../../editor-v2/sync/canvasToJjom', () => stubs.make());
vi.mock('../../editor-v2/ContextMenu', () => stubs.make());
vi.mock('../shell/settle', () => stubs.make());

import * as c2j from '../../editor-v2/sync/canvasToJjom';
import { PLACE_WAIT_MS, mlmHostHooks, mlmLayout, placeOnCanvas } from '../mlmHostHooks';
import { executorHooks } from '../shell/executor';

describe('placeOnCanvas with no MLM canvas mounted (R-32a, C8)', () => {
    it('basic: R-32a resolves without throwing and writes no position (syncPositionBatchToJjom is not called)', async () => {
        const sync = (c2j as unknown as Record<string, ReturnType<typeof vi.fn>>).syncPositionBatchToJjom;
        sync.mockClear();
        await expect(placeOnCanvas('Pointer_deep', 'Pointer_new')).resolves.toBeUndefined();
        expect(sync).not.toHaveBeenCalled();
    }, 10000);

    it('edge: R-32a gives up within about the C8 bound (PLACE_WAIT_MS = 2000, plus 1 s of slack)', async () => {
        expect(PLACE_WAIT_MS).toBe(2000);
        const t0 = Date.now();
        await placeOnCanvas('Pointer_deep', 'Pointer_new');
        expect(Date.now() - t0).toBeLessThan(PLACE_WAIT_MS + 1000);
    }, 10000);
});

describe('mlmHostHooks wiring (design §4.1)', () => {
    it('basic: R-26 the MLM tab\'s hooks have a `layout` hook (the toolbar\'s Auto layout uses it)', () =>
        expect(typeof mlmHostHooks('Pointer_deep', {} as any).layout).toBe('function'));

    it('basic: R-30 building the hooks sets executorHooks.placeNewNode to placeOnCanvas', () => {
        mlmHostHooks('Pointer_deep', {} as any);
        expect(typeof placeOnCanvas).toBe('function'); // so that undefined === undefined cannot pass
        expect(executorHooks.placeNewNode).toBe(placeOnCanvas);
    });

    it('edge: R-26 on an error (no deep model in the stubbed store) mlmLayout gives the nodes back unchanged', async () => {
        const nodes = [{ id: 'v1', position: { x: 3, y: 4 }, data: {} }, { id: 'v2', position: { x: 50, y: 60 }, data: {} }] as any[];
        const before = structuredClone(nodes);
        const got = await mlmLayout('Pointer_deep', nodes, []);
        expect(got).toEqual(before);
    }, 10000);
});
