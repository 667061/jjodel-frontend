/**
 * Waiting for the Jjodel store (plan Task 15 Step 4; Task 17 adds the rest of this module). New objects and slots
 * are readable only after the store's commit (~300 ms), and a child cannot be created into a slot that does not
 * resolve yet (thesis spike T2.1 §6.3): poll every POLL_MS, at most WAIT_MS by default.
 */
import { LPointerTargetable } from '../../../joiner';
import { COMMIT } from '../../../redux/action/action';
import { beginUndoGroup, endUndoGroup } from '../../../redux/reducer/reducer';
import type { Id } from '../../../model/mlm/types';

/** Default poll interval of `waitFor`, in ms. */
export const POLL_MS = 10;
/** Default timeout of `waitFor` and `waitForSlot`, in ms. */
export const WAIT_MS = 5000;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Polls `get` every `everyMs` until it returns a value that is not null, undefined or false; throws after `timeoutMs`. */
export async function waitFor<T>(what: string, get: () => T | null | undefined | false, timeoutMs = WAIT_MS, everyMs = POLL_MS): Promise<T> {
    const end = Date.now() + timeoutMs;
    for (;;) {
        let v: T | null | undefined | false = undefined;
        try { v = get(); } catch { v = undefined; }
        if (v !== undefined && v !== null && v !== false) return v as T;
        if (Date.now() >= end) throw new Error(`settle: timed out after ${timeoutMs} ms waiting for ${what}`);
        await sleep(everyMs);
    }
}

/** Waits until `L(owner)['$' + slot]` resolves (T2.1 §6.3) and returns it. */
export function waitForSlot(owner: Id, slot: string, timeoutMs = WAIT_MS): Promise<unknown> {
    return waitFor(`slot ${slot} of ${owner}`, () => (LPointerTargetable.fromPointer(owner as never) as unknown as Record<string, unknown> | undefined)?.['$' + slot], timeoutMs);
}

/** The wait inside `inUndoGroup` between its two closing flushes, in ms (architecture §5.2; `U.UpdatingTimer`). */
export const UNDO_SETTLE_MS = 300;

/**
 * Commits the writes still pending in the open 300 ms transaction now, and waits one macrotask for their dispatch
 * (the form `PreviewBar.tsx` `flushPendingCommit` and `instance.ts` use), after one macrotask first.
 * The first wait is needed: an L-proxy slot write made just before leaves the transaction one level deeper until a
 * macrotask later, and a COMMIT(undefined, false) made in that window does not reach FINAL_END, so the write would
 * land up to 300 ms later, inside the undo group (measured 2026-12-01 on :3075, 04-implementation.md).
 */
export async function flushCommit(): Promise<void> {
    await sleep(0);
    COMMIT(undefined, false);
    await sleep(0);
}

/**
 * Runs `fn` as one undo entry (R-JJD-6, architecture §5.2 steps 3 and 8). The flush before the begin commits a user
 * edit still pending in the 300 ms commit below the group's mark, so it is not undone with the operation (T2.2 §6.2).
 * The flushes before the end let the group's last deltas, and the sync layer's, land inside it. The group is always
 * closed, also when `fn` throws.
 */
export async function inUndoGroup<T>(fn: () => Promise<T>): Promise<T> {
    await flushCommit();
    beginUndoGroup();
    try {
        return await fn();
    } finally {
        await flushCommit();
        await sleep(UNDO_SETTLE_MS);
        await flushCommit();
        endUndoGroup();
    }
}
