/**
 * The live MLM check (thesis plan Task 22; architecture §5.4; FR-8.4, FR-8.7, NFR-6): reader -> `runChecker`, run once
 * when the tab mounts and again `debounceMs` (500 ms) after the last change of the deep model's signature, as
 * `useConformance` does; `checkNow` runs at once. `lastMs` is the time of the last run (reader and checker), measured
 * here because the core has no clock. The Problems section shows it as "Checked in <n> ms", which is the NFR-6
 * measurement; nothing is logged to the console (review S6-M4 F2, Elias: upstream CLAUDE.md §2 forbids committed
 * console.log). Records are not stored: they are a function of the model.
 * The result has no `running` flag, although architecture §5.4 lists one (review S6-M4 F3, Elias): the check runs
 * synchronously, so a flag set and cleared in the same callback was never seen as true.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { store } from '../../joiner';
import type { DState } from '../../joiner';
import { runChecker } from '../../model/mlm/checker/runChecker';
import type { CheckReport } from '../../model/mlm/checker/records';
import type { Id } from '../../model/mlm/types';
import { deepModelSignature, readDeepModel } from './shell/deepModelReader';

export function useMlmCheck(modelId: Id, opts?: { debounceMs?: number }): { report: CheckReport | null; lastMs: number | null; checkNow: () => void } {
    const debounceMs = opts?.debounceMs ?? 500;
    const signature = useSelector((state: DState) => deepModelSignature(state, modelId));
    const [report, setReport] = useState<CheckReport | null>(null);
    const [lastMs, setLastMs] = useState<number | null>(null);
    const first = useRef(true);

    const checkNow = useCallback(() => {
        const t0 = performance.now();
        const r = runChecker(readDeepModel(store.getState() as DState, modelId));
        const ms = Math.round(performance.now() - t0);
        setReport(r);
        setLastMs(ms);
    }, [modelId]);

    useEffect(() => {
        const delay = first.current ? 0 : debounceMs;
        first.current = false;
        const t = setTimeout(checkNow, delay);
        return () => clearTimeout(t);
    }, [signature, checkNow, debounceMs]);

    return { report, lastMs, checkNow };
}

export default useMlmCheck;
