/**
 * The MLM column's selection (thesis plan Task 20; architecture §6.2, selection channel #157).
 * The column follows one channel: `JjodelEvents.CANVAS_SELECTION_CHANGED`, which EditorV2 emits whenever its selection
 * changes (detail `{ modelId, nodeIds, elementIds }`). A clabject is selected when its element id comes with that event;
 * a field is chosen in the column (`selectField`), which makes its owner the selected clabject. Whatever selects a
 * clabject from the column goes through `SELECT_NODE` (`selectOnCanvas`), so the canvas and the column stay in step.
 */
import { useCallback, useEffect, useState } from 'react';
import { store } from '../../joiner';
import type { DState } from '../../joiner';
import { JjodelEvents } from '../../events/registry';
import type { CanvasSelectionDetail } from '../editor-v2/utils/canvasSelection';
import type { DeepModel, Id } from '../../model/mlm/types';
import { readDeepModel } from './shell/deepModelReader';

export interface MlmSelection { readonly clabjectId: Id | null; readonly fieldId: Id | null }

/** Pure: the selection after the canvas selected `elementIds`: the first clabject among them (selection order), and
 *  the previously chosen field only while its owner is that clabject. */
export function selectionFromCanvas(m: DeepModel, prev: MlmSelection, elementIds: readonly Id[]): MlmSelection {
    const clabjectId = elementIds.find((x) => m.elements.get(x)?.cls === 'Clabject') ?? null;
    const f = prev.fieldId != null ? m.elements.get(prev.fieldId) : undefined;
    const fieldId = clabjectId != null && f != null && f.container === clabjectId ? prev.fieldId : null;
    return { clabjectId, fieldId };
}

/** Pure: the selection of a field chosen in the column (its owner and the field), or null when `id` is no field. */
export function selectionOfField(m: DeepModel, id: Id): MlmSelection | null {
    const f = m.elements.get(id);
    if (!f || (f.cls !== 'Attribute' && f.cls !== 'Reference') || f.container == null) return null;
    return { clabjectId: f.container, fieldId: id };
}

const deepNow = (modelId: Id): DeepModel => readDeepModel(store.getState() as DState, modelId);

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
