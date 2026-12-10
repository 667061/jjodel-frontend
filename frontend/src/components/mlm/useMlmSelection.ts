/**
 * The MLM column's selection (thesis plan Task 20; architecture §6.2, selection channel #157).
 * The column follows one channel: `JjodelEvents.CANVAS_SELECTION_CHANGED`, which EditorV2 emits whenever its selection
 * changes (detail `{ modelId, nodeIds, elementIds }`). A clabject is selected when its element id comes with that event;
 * a field is chosen in the column (`selectField`), which makes its owner the selected clabject. Whatever selects a
 * clabject from the column goes through `SELECT_NODE` (`selectOnCanvas`), so the canvas and the column stay in step.
 * Slice S7 (Task 22a, FR-1.2, C1): a level (Model) is selected the same way, and `useCanvasLevel` tells the Levels
 * section which level a canvas selection makes current (a second listener on the same event, not a second channel).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { store } from '../../joiner';
import type { DState } from '../../joiner';
import { JjodelEvents } from '../../events/registry';
import type { CanvasSelectionDetail } from '../editor-v2/utils/canvasSelection';
import type { DeepModel, Id } from '../../model/mlm/types';
import { readDeepModel } from './shell/deepModelReader';

/** `clabjectId` is the selected clabject or level (a Model); `fieldId` a field of that clabject. */
export interface MlmSelection { readonly clabjectId: Id | null; readonly fieldId: Id | null }

/** The first MLM element (a Clabject or a Model) among `elementIds`, in their order, or null. */
function firstMlmElement(m: DeepModel, elementIds: readonly Id[]): Id | null {
    return elementIds.find((x) => { const c = m.elements.get(x)?.cls; return c === 'Clabject' || c === 'Model'; }) ?? null;
}

/** Pure: the selection after the canvas selected `elementIds`: the first MLM element among them (a Clabject or a Model),
 *  in the order of the event's elementIds; the previous field only while its owner is that clabject. */
export function selectionFromCanvas(m: DeepModel, prev: MlmSelection, elementIds: readonly Id[]): MlmSelection {
    const clabjectId = firstMlmElement(m, elementIds);
    const f = prev.fieldId != null ? m.elements.get(prev.fieldId) : undefined;
    const isClabject = clabjectId != null && m.elements.get(clabjectId)?.cls === 'Clabject';
    const fieldId = isClabject && f != null && f.container === clabjectId ? prev.fieldId : null;
    return { clabjectId, fieldId };
}

/** Pure: the level the canvas selection makes current: the first MLM element in elementIds when it is a Model;
 *  null (= leave the current level as it is) when the first MLM element is a clabject or there is none (C1). */
export function levelFromCanvas(m: DeepModel, elementIds: readonly Id[]): Id | null {
    const first = firstMlmElement(m, elementIds);
    return first != null && m.elements.get(first)?.cls === 'Model' ? first : null;
}

/** Pure: the selection of a field chosen in the column (its owner and the field), or null when `id` is no field. */
export function selectionOfField(m: DeepModel, id: Id): MlmSelection | null {
    const f = m.elements.get(id);
    if (!f || (f.cls !== 'Attribute' && f.cls !== 'Reference') || f.container == null) return null;
    return { clabjectId: f.container, fieldId: id };
}

/** Pure (C13): what a click on a level's row in the Levels section does. The level always becomes the current
 *  level; it is selected on the canvas (selectOnCanvas, i.e. SELECT_NODE with that vertex) only when it has a vertex.
 *  `vertexId` is the caller's vertexOf(levelId). */
export function levelRowClick(levelId: Id, vertexId: Id | null): { readonly current: Id; readonly selectOnCanvas: boolean } {
    return { current: levelId, selectOnCanvas: vertexId != null };
}

const deepNow = (modelId: Id): DeepModel => readDeepModel(store.getState() as DState, modelId);

/** Calls onLevel(levelId) whenever CANVAS_SELECTION_CHANGED for modelId makes a level current (levelFromCanvas).
 *  The callback is kept in a ref, so the listener always calls the latest one; the effect depends on modelId only. */
export function useCanvasLevel(modelId: Id, onLevel: (levelId: Id) => void): void {
    const cb = useRef(onLevel);
    cb.current = onLevel;
    useEffect(() => {
        const onChange = (e: Event): void => {
            const d = (e as CustomEvent<CanvasSelectionDetail>).detail;
            if (!d || d.modelId !== modelId) return;
            const level = levelFromCanvas(deepNow(modelId), d.elementIds ?? []);
            if (level != null) cb.current(level);
        };
        window.addEventListener(JjodelEvents.CANVAS_SELECTION_CHANGED, onChange);
        return () => window.removeEventListener(JjodelEvents.CANVAS_SELECTION_CHANGED, onChange);
    }, [modelId]);
}

export function useMlmSelection(modelId: Id): { clabjectId: Id | null; fieldId: Id | null; selectField(id: Id | null): void } {
    const [sel, setSel] = useState<MlmSelection>({ clabjectId: null, fieldId: null });
    useEffect(() => {
        const onChange = (e: Event): void => {
            const d = (e as CustomEvent<CanvasSelectionDetail>).detail;
            if (!d || d.modelId !== modelId) return;
            const m = deepNow(modelId);
            setSel((prev) => selectionFromCanvas(m, prev, d.elementIds ?? []));
        };
        window.addEventListener(JjodelEvents.CANVAS_SELECTION_CHANGED, onChange);
        return () => window.removeEventListener(JjodelEvents.CANVAS_SELECTION_CHANGED, onChange);
    }, [modelId]);
    const selectField = useCallback((id: Id | null): void => {
        if (id == null) { setSel((prev) => ({ clabjectId: prev.clabjectId, fieldId: null })); return; }
        const next = selectionOfField(deepNow(modelId), id);
        if (next) setSel(next);
    }, [modelId]);
    return { clabjectId: sel.clabjectId, fieldId: sel.fieldId, selectField };
}
