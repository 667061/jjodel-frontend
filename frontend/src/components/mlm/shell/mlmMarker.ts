/**
 * The MLM marker `_state.mlm` (architecture §3.2, §6.1; plan Task 14). A deep model is recognised by its marker
 * only, never by a name (Review Focus 5, FR-11.2): an M1 model is MLM when its own marker has the role
 * `deepModel` or its metamodel's marker has the role `language`.
 * The readers take raw D-records from `state.idlookup` and import from `joiner` with `import type` only, so they
 * run in node Vitest. `writeMarker` is the one write, through the L-proxy's `state` setter, which merges the
 * key into `_state` (joiner/classes.ts `set_state`).
 */
import type { DState, LModel } from '../../../joiner';
import { MLM_LANGUAGE, MLM_MARKER_KEY } from '../../../model/mlm/languageSpec';
import type { Id } from '../../../model/mlm/types';

export interface MlmMarker { language: typeof MLM_LANGUAGE; version: number; role: 'language' | 'deepModel' }

const ROLES: readonly string[] = ['language', 'deepModel'];

type RawRecord = { className?: string; isMetamodel?: boolean; instanceof?: unknown; _state?: Record<string, unknown> } | undefined;

function raw(state: DState, id: Id): RawRecord {
    return (state?.idlookup as Record<string, RawRecord> | undefined)?.[id];
}

/** The marker on the record `id`, or null when it has none or it is not a well-formed marker of this language. */
export function markerOf(state: DState, id: Id): MlmMarker | null {
    const m = raw(state, id)?._state?.[MLM_MARKER_KEY] as Partial<MlmMarker> | undefined;
    if (!m || typeof m !== 'object') return null;
    if (m.language !== MLM_LANGUAGE || typeof m.version !== 'number' || !ROLES.includes(m.role as string)) return null;
    return { language: m.language, version: m.version, role: m.role as MlmMarker['role'] };
}

function metamodelOf(model: RawRecord): string | undefined {
    const ptr = model?.instanceof;
    return (Array.isArray(ptr) ? ptr[0] : ptr) as string | undefined;
}

/** True for an M1 model whose own marker has the role `deepModel`, or whose metamodel's marker has the role `language`. */
export function isMlmModel(state: DState, modelId: Id): boolean {
    const model = raw(state, modelId);
    if (model?.className !== 'DModel' || model.isMetamodel !== false) return false;
    if (markerOf(state, modelId)?.role === 'deepModel') return true;
    const mm = metamodelOf(model);
    return !!mm && markerOf(state, mm)?.role === 'language';
}

/** True for a metamodel whose marker has the role `language`. */
export function isMlmLanguage(state: DState, modelId: Id): boolean {
    const model = raw(state, modelId);
    if (model?.className !== 'DModel' || model.isMetamodel !== true) return false;
    return markerOf(state, modelId)?.role === 'language';
}

/** Writes the marker into `_state.mlm` of the model through the L-proxy (shell only; not unit-tested). */
export function writeMarker(model: LModel, marker: MlmMarker): void {
    (model as unknown as { state: Record<string, unknown> }).state = { [MLM_MARKER_KEY]: { ...marker } };
}
