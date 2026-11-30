/**
 * The MLM marker in `_state.mlm` (architecture §3.2, §5.1, §6.1; thesis plan Task 14).
 * `markerOf`, `isMlmModel` and `isMlmLanguage` read raw D-records of a DState and import from `joiner` with
 * `import type` only, so they run in node Vitest. A model is recognised by its marker only, never by its name
 * (Review Focus 5, FR-11.2). `writeMarker` writes through the L-proxy (shell only, not unit-tested).
 */
import type { DState, LModel } from '../../../joiner';
import { MLM_LANGUAGE, MLM_MARKER_KEY } from '../../../model/mlm/languageSpec';
import type { Id } from '../../../model/mlm/types';

export interface MlmMarker { language: typeof MLM_LANGUAGE; version: number; role: 'language' | 'deepModel' }

const ROLES: readonly string[] = ['language', 'deepModel'];

/**
 * The target id of a raw single-valued pointer such as `instanceof`, or undefined when there is none. Shared by this
 * file and deepModelReader.ts, so every read of `instanceof` takes the same form. The D-layer declares these pointers
 * as single strings (`Pointer<DModel>` with upper bound 1 is a string, joiner/classes.ts `Pointer`; DModel.instanceof,
 * DObject.instanceof, DValue.instanceof in model/logicWrapper/LModelElement.tsx), and the store writes a string,
 * `null` (a metamodel: joiner/classes.ts `Constructors.DModel`) or `''` (an orphaned object:
 * common/Dummy.ts, `instanceof` case). No writer stores an array, so an array is not followed.
 */
export function pointerOf(p: unknown): Id | undefined {
    return typeof p === 'string' && p.length > 0 ? p : undefined;
}

type Raw = { className?: string; isMetamodel?: boolean; instanceof?: unknown; _state?: Record<string, unknown> } | undefined;
const recordOf = (state: DState, id: Id): Raw => (state?.idlookup as Record<string, Raw> | undefined)?.[id];

/** The marker of a record, or null when it has none or it is not an MLM marker. Any finite version counts
 *  (Elias, Q14.2: a marker of a newer language version is still MLM); NaN and Infinity do not. */
export function markerOf(state: DState, id: Id): MlmMarker | null {
    const m = recordOf(state, id)?._state?.[MLM_MARKER_KEY] as { language?: unknown; version?: unknown; role?: unknown } | undefined;
    if (!m || typeof m !== 'object') return null;
    if (m.language !== MLM_LANGUAGE || typeof m.version !== 'number' || !Number.isFinite(m.version)
        || typeof m.role !== 'string' || !ROLES.includes(m.role)) return null;
    return { language: MLM_LANGUAGE, version: m.version, role: m.role as MlmMarker['role'] };
}

const isModel = (d: Raw): boolean => d?.className === 'DModel';

/** An M1 model whose own marker has role `deepModel` or whose metamodel's marker has role `language` (§6.1). */
export function isMlmModel(state: DState, modelId: Id): boolean {
    const d = recordOf(state, modelId);
    if (!isModel(d) || d!.isMetamodel !== false) return false;
    if (markerOf(state, modelId)?.role === 'deepModel') return true;
    const mm = pointerOf(d!.instanceof);
    return !!mm && markerOf(state, mm)?.role === 'language';
}

/** A metamodel whose own marker has role `language`. */
export function isMlmLanguage(state: DState, modelId: Id): boolean {
    const d = recordOf(state, modelId);
    return isModel(d) && d!.isMetamodel === true && markerOf(state, modelId)?.role === 'language';
}

/** Writes `_state.mlm` through the L-proxy; `state` merges keys, so other `_state` keys stay (joiner/classes.ts set_state). */
export function writeMarker(model: LModel, marker: MlmMarker): void {
    (model as unknown as { state: Record<string, unknown> }).state = { [MLM_MARKER_KEY]: { language: marker.language, version: marker.version, role: marker.role } };
}
