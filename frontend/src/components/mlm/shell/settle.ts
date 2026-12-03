/**
 * Waiting for the Jjodel store (plan Task 15 Step 4; completed in Task 17, architecture §5.2). New objects and slots
 * are readable only after the store's commit (~300 ms), and a child cannot be created into a slot that does not
 * resolve yet (thesis spike T2.1 §6.3): poll every POLL_MS, at most WAIT_MS by default.
 * `inUndoGroup` makes one undo entry of everything an async operation writes (T2.2 §4, §6.1, §6.2): the pending
 * 300 ms commit is flushed before the group opens (else a user edit still pending would land in the group and be
 * undone with it), and before it closes (else the operation's last writes would land after it; reducer.ts:1132).
 */
import { LPointerTargetable, store } from '../../../joiner';
import { COMMIT } from '../../../redux/action/action';
import { beginUndoGroup, endUndoGroup } from '../../../redux/reducer/reducer';
import type { Id } from '../../../model/mlm/types';

/** Default poll interval of `waitFor`, in ms. */
export const POLL_MS = 10;
/** Default timeout of `waitFor` and `waitForSlot`, in ms. */
export const WAIT_MS = 5000;
/** The store's batch interval (U.UpdatingTimer): writes queued in it are committed within this time. */
export const COMMIT_MS = 300;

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

/** True once `L(owner)['$' + slot]` resolves (T2.1 §6.3), false after `timeoutMs` (architecture §5.2). */
export async function waitForSlot(owner: Id, slot: string, timeoutMs = WAIT_MS): Promise<boolean> {
    try {
        await waitFor(`slot ${slot} of ${owner}`, () => (LPointerTargetable.fromPointer(owner as never) as unknown as Record<string, unknown> | undefined)?.['$' + slot], timeoutMs);
        return true;
    } catch {
        return false;
    }
}

/** Resolves once the store has not changed for `quietMs` (after a flush), or after `maxMs`. Used before a delete's undo
 *  group closes: the canvas reacts to a delete with writes of its own, and one that lands after the group closed
 *  became a second history entry, so one Ctrl+Z undid it instead of the delete (measured in run S5-M0). */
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

/** Commits the writes queued in the store's open batch now, and lets the dispatch run (PreviewBar.tsx flushPendingCommit). */
export async function flushCommit(): Promise<void> {
    COMMIT(undefined, false);
    await sleep(0);
}

/** One undo entry for `fn`: flush, begin, fn, then flush, 300 ms, flush, end (also when fn throws). */
export async function inUndoGroup<T>(fn: () => Promise<T>): Promise<T> {
    await flushCommit();
    beginUndoGroup();
    try {
        return await fn();
    } finally {
        await flushCommit();
        await sleep(COMMIT_MS);
        await flushCommit();
        endUndoGroup();
    }
}
