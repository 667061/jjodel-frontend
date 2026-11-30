/**
 * Waiting for the Jjodel store (plan Task 15 Step 4; Task 17 adds the rest of this module). New objects and slots
 * are readable only after the store's commit (~300 ms), and a child cannot be created into a slot that does not
 * resolve yet (thesis spike T2.1 §6.3): poll every POLL_MS, at most WAIT_MS by default.
 */
import { LPointerTargetable } from '../../../joiner';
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
