/**
 * Waiting for the store (thesis plan Task 15 Step 4; spike T2.1 §6 item 3). The store commits in batches, so a
 * freshly created element or slot is not readable at once. Polls every 10 ms, at most 5 s by default.
 * Task 17 adds the rest of this module (the settle steps of the executor); S3 has the wait helper only.
 */
import { LPointerTargetable } from '../../../joiner';
import type { Id } from '../../../model/mlm/types';

export const POLL_MS = 10;
export const WAIT_MS = 5000;

/** Resolves with the first non-null, non-undefined, non-false value of `probe`; rejects after `timeoutMs`. */
export async function waitUntil<T>(probe: () => T | null | undefined | false, what: string, timeoutMs: number = WAIT_MS): Promise<T> {
    const end = Date.now() + timeoutMs;
    for (;;) {
        let v: T | null | undefined | false;
        try { v = probe(); } catch { v = undefined; }
        if (v !== null && v !== undefined && v !== false) return v;
        if (Date.now() >= end) throw new Error(`timed out after ${timeoutMs} ms waiting for ${what}`);
        await new Promise((r) => setTimeout(r, POLL_MS));
    }
}

/** Waits until `L(owner)['$' + slot]` resolves (T2.1 §6 item 3: child creation and reference writes need it). */
export function waitForSlot(ownerId: Id, slot: string, timeoutMs: number = WAIT_MS): Promise<any> {
    return waitUntil(() => (LPointerTargetable.fromPointer(ownerId as any) as any)?.['$' + slot], `slot ${slot} of ${ownerId}`, timeoutMs);
}
