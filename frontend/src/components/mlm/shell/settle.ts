/**
 * Waiting for the Jjodel store (plan Task 15 Step 4; Task 17 adds the rest of this module, architecture §5.2). New
 * objects and slots are readable only after the store's commit (~300 ms), and a child cannot be created into a slot
 * that does not resolve yet (thesis spike T2.1 §6.3): poll every POLL_MS, at most WAIT_MS by default.
 * `inUndoGroup` makes one undo entry of everything an async operation writes (T2.2 §4, §6.1, §6.2).
 */
import { LPointerTargetable, store } from '../../../joiner';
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

/** True once `L(owner)['$' + slot]` resolves (T2.1 §6.3), false after `timeoutMs` (architecture §5.2). It does not
 *  throw: a rollback waits with it and goes on with the next object when one never initialises. */
export async function waitForSlot(owner: Id, slot: string, timeoutMs = WAIT_MS): Promise<boolean> {
    try {
        await waitFor(`slot ${slot} of ${owner}`, () => (LPointerTargetable.fromPointer(owner as never) as unknown as Record<string, unknown> | undefined)?.['$' + slot], timeoutMs);
        return true;
    } catch {
        return false;
    }
}

/** The wait inside `inUndoGroup` between its two closing flushes, in ms (architecture §5.2; `U.UpdatingTimer`). */
export const UNDO_SETTLE_MS = 300;

/**
 * Commits the writes still pending in the open 300 ms transaction now, and waits one macrotask for their dispatch
 * (the form `PreviewBar.tsx` `flushPendingCommit` and `instance.ts` use), after one macrotask first.
 * The first wait is needed: an L-proxy slot write made just before leaves the transaction one level deeper until a
 * macrotask later, and a COMMIT(undefined, false) made in that window does not reach FINAL_END, so the write would
 * land up to 300 ms later, inside the undo group (measured 2026-12-01 on :3075, S5-M2 04-implementation.md).
 */
export async function flushCommit(): Promise<void> {
    await sleep(0);
    COMMIT(undefined, false);
    await sleep(0);
}

/** Resolves once the store has not changed for `quietMs` (after a flush), or after `maxMs`. S5-M0 used it before a
 *  delete's undo group closed (its BUG-2). Not called inside an undo group any more: it keeps the group open while the
 *  undo history is quiet, so a user's Ctrl+Z lands inside the group (planning measurement #158, 2026-12-07). */
export async function untilQuiet(quietMs = 600, maxMs = 5000): Promise<void> {
    await flushCommit();
    const st = store as unknown as { getState(): unknown; subscribe(f: () => void): () => void };
    let last = Date.now();
    let prev = st.getState();
    const unsubscribe = st.subscribe(() => {
        const now = st.getState();
        if (now !== prev) { prev = now; last = Date.now(); }
    });
    const end = Date.now() + maxMs;
    try {
        while (Date.now() - last < quietMs && Date.now() < end) await sleep(50);
    } finally {
        unsubscribe();
    }
}

/**
 * Runs `fn` as one undo entry (R-JJD-6, architecture §5.2 steps 3 and 8). The flush before the begin commits a user
 * edit still pending in the 300 ms commit below the group's mark, so it is not undone with the operation (T2.2 §6.2).
 * The flushes before the end let the group's last deltas, and the sync layer's, land inside it. The group is always
 * closed, also when `fn` or a closing flush throws (S5-M2 review F7).
 */
export async function inUndoGroup<T>(fn: () => Promise<T>): Promise<T> {
    await flushCommit();
    beginUndoGroup();
    try {
        return await fn();
    } finally {
        try {
            await flushCommit();
            await sleep(UNDO_SETTLE_MS);
            await flushCommit();
        } finally {
            endUndoGroup();
        }
    }
}
