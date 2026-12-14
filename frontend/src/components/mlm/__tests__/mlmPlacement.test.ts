/**
 * The host-hook side of slice S7, Task 23 (FR-9.4; thesis/runs/S7-M2/01-requirements.md R-26, R-32a; design
 * 02-design.md §4.1 `mlmHostHooks.ts (additions)`): the MLM tab's hooks gain `layout`, `executorHooks.placeNewNode` is
 * `placeOnCanvas`, and both never break the operation they serve. In node vitest no MLM column is mounted (there is no
 * document), which is C8's case "no MLM canvas mounted": placement must do nothing, write nothing and not throw.
 * C8's other case, "no vertex within about 2 s", is checked here with a minimal fake document and fake timers (06-review I-1).
 * The canvas behaviour is checked in the browser by scripts/smoke/mlm/s7Layout.ts.
 *
 * mlmHostHooks.ts reaches the store, U and the shell, which do not load in node vitest (CLAUDE.md §17); every runtime
 * import outside the pure MLM core is replaced by a stub module, as in mlmHostHooks.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
// vertexOf is the only export of shell/edits replaced: it returns null explicitly, the "no vertex" of R-32a (C8). Every
// other export stays real. With no document mounted (the cases below the first describe) placeOnCanvas never calls it.
vi.mock('../shell/edits', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../shell/edits')>()),
    vertexOf: vi.fn(() => null),
}));

import * as c2j from '../../editor-v2/sync/canvasToJjom';
import { PLACE_WAIT_MS, mlmHostHooks, mlmLayout, placeOnCanvas } from '../mlmHostHooks';
import { vertexOf } from '../shell/edits';
import { executorHooks } from '../shell/executor';

describe('placeOnCanvas with no MLM canvas mounted (R-32a, C8)', () => {
    it('basic: R-32a resolves without throwing and writes no position (syncPositionBatchToJjom is not called)', async () => {
        const sync = (c2j as unknown as Record<string, ReturnType<typeof vi.fn>>).syncPositionBatchToJjom;
        sync.mockClear();
        await expect(placeOnCanvas('Pointer_deep', 'Pointer_new')).resolves.toBeUndefined();
        expect(sync).not.toHaveBeenCalled();
    }, 10000);

    // Claims only the no-column case: with no document, placeOnCanvas returns before any poll, so this measures that early
    // return and not the C8 bound (06-review I-1). The bound is checked by the next describe.
    it('edge: R-32a with no MLM column it returns at once, without waiting for a vertex (PLACE_WAIT_MS = 2000)', async () => {
        expect(PLACE_WAIT_MS).toBe(2000);
        const poll = vertexOf as unknown as ReturnType<typeof vi.fn>;
        poll.mockClear();
        const t0 = Date.now();
        await placeOnCanvas('Pointer_deep', 'Pointer_new');
        expect(Date.now() - t0).toBeLessThan(PLACE_WAIT_MS);
        expect(poll).not.toHaveBeenCalled();
    }, 10000);
});

/** A minimal fake DOM for mlmTabOf (mlmHostHooks.ts:118-122): one `.mlm-column` with `data-modelid`, inside a
 *  `.mlm-tab` that holds no `.react-flow__node`. It counts every lookup, so a test can see whether the canvas is read
 *  again after placement gave up. */
function fakeDocument(modelId: string) {
    const calls = { document: 0, tab: 0 };
    const tab = { querySelectorAll: () => { calls.tab++; return []; } };
    const col = {
        getAttribute: (name: string) => (name === 'data-modelid' ? modelId : null),
        closest: (sel: string) => (sel === '.mlm-tab' ? tab : null),
        parentElement: tab,
    };
    const document = { querySelectorAll: (sel: string) => { calls.document++; return sel === '.mlm-column' ? [col] : []; } };
    return { document, calls };
}

describe('placeOnCanvas with an MLM column mounted but no vertex for the new element (R-32a, C8; 06-review I-1)', () => {
    const g = globalThis as unknown as { document?: unknown };
    let saved: { had: boolean; value: unknown };
    beforeEach(() => {
        saved = { had: 'document' in g, value: g.document };
        vi.useFakeTimers(); // fakes setTimeout and Date.now, which bound the poll
    });
    afterEach(() => {
        vi.useRealTimers();
        if (saved.had) g.document = saved.value; else delete g.document;
    });

    it('edge: R-32a polls for the vertex until PLACE_WAIT_MS and gives up then: not resolved 10 ms before, resolved 10 ms after', async () => {
        const fake = fakeDocument('Pointer_deep');
        g.document = fake.document;
        const poll = vertexOf as unknown as ReturnType<typeof vi.fn>;
        poll.mockClear();
        let settled = false;
        const run = placeOnCanvas('Pointer_deep', 'Pointer_new').then((r) => { settled = true; return r; });
        await vi.advanceTimersByTimeAsync(PLACE_WAIT_MS - 10);
        expect(settled).toBe(false); // still polling: the column was found, so this is not the early return
        expect(poll.mock.calls.length).toBeGreaterThan(1);
        await vi.advanceTimersByTimeAsync(20);
        expect(settled).toBe(true); // gave up at the bound
        await expect(run).resolves.toBeUndefined(); // no throw, no error returned
    });

    it('edge: R-32a after giving up it writes no position and reads the canvas no further (syncPositionBatchToJjom not called)', async () => {
        const fake = fakeDocument('Pointer_deep');
        g.document = fake.document;
        const sync = (c2j as unknown as Record<string, ReturnType<typeof vi.fn>>).syncPositionBatchToJjom;
        sync.mockClear();
        const run = placeOnCanvas('Pointer_deep', 'Pointer_new');
        await vi.advanceTimersByTimeAsync(PLACE_WAIT_MS + 100);
        await expect(run).resolves.toBeUndefined();
        expect(sync).not.toHaveBeenCalled();
        // Nothing is written, so nothing can split the operation's undo group (accepted reason for "one undo step").
        expect(fake.calls.document).toBe(1); // the one lookup that found the column; no second mlmTabOf
        expect(fake.calls.tab).toBe(0); // no drawn-node lookup for a vertex that does not exist
    });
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
