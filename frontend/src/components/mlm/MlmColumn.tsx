/**
 * The MLM side column of the MLM tab (architecture §6.2; plan Tasks 16 and 20), left of the canvas (Elias, choice C4
 * of run S3-M0: on the right, Jjodel's floating panel covers it): three collapsible sections, "Levels", "Selection"
 * and "Problems" (`details[data-section]`).
 * The column reads the deep model once per change of its signature and passes it to the sections, so every section
 * sees the same model. It holds the open form (Instantiate or "+ attribute", Task 21), shown in the Selection section:
 * the palette, the section's buttons and the node menu (through `request`, from MlmTab) open it; it closes when
 * another clabject is selected. The live check (`useMlmCheck`, Task 22) runs while the column is mounted and feeds the
 * Problems section. The bottom-left corner of the column (8 px in, 8 px up) stays empty padding: the smokes click
 * there to close menus and to arm Undo. Styling: existing classes and plain layout only (rule 28: no CSS variables in
 * component files).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { useSelector } from 'react-redux';
import { store } from '../../joiner';
import type { DState } from '../../joiner';
import type { Id } from '../../model/mlm/types';
import { deepModelSignature, readDeepModel } from './shell/deepModelReader';
import { selectOnCanvas } from './mlmHostHooks';
import { useMlmSelection } from './useMlmSelection';
import { useMlmCheck } from './useMlmCheck';
import { LevelsSection } from './sections/LevelsSection';
import { InstantiateForm } from './sections/InstantiateForm';
import { AddAttributeForm, SelectionSection } from './sections/SelectionSection';
import { ProblemsSection } from './sections/ProblemsSection';

export const MLM_COLUMN_SECTIONS = ['Levels', 'Selection', 'Problems'] as const;

/** A form the column shows in the Selection section. */
export interface MlmFormRequest { readonly kind: 'instantiate' | 'addAttribute'; readonly clabjectId: Id; readonly targetLevelId?: Id }

export interface MlmColumnProps {
    modelid: Id;
    /** A form to open, from the node menu (MlmTab); `seq` tells two equal requests apart. */
    request?: (MlmFormRequest & { readonly seq: number }) | null;
}

export function MlmColumn({ modelid, request }: MlmColumnProps): JSX.Element {
    const signature = useSelector((state: DState) => deepModelSignature(state, modelid));
    // The signature changes with every change the deep model sees; the model is read again only then.
    const m = useMemo(() => readDeepModel(store.getState() as DState, modelid), [signature, modelid]);
    const sel = useMlmSelection(modelid);
    const check = useMlmCheck(modelid);
    const [form, setForm] = useState<MlmFormRequest | null>(null);
    const [note, setNote] = useState<string | null>(null);
    const open = (r: MlmFormRequest) => {
        setNote(null);
        setForm(r);
        if (r.clabjectId !== sel.clabjectId) selectOnCanvas(modelid, r.clabjectId);
    };
    useEffect(() => { if (request) open(request); }, [request?.seq]);
    // Another clabject selected: the open form belongs to the previous one, so it closes. A plain deselect (Escape, a
    // pane click) keeps it, with what was typed in it.
    useEffect(() => { setForm((f) => (f && sel.clabjectId != null && f.clabjectId !== sel.clabjectId ? null : f)); setNote(null); }, [sel.clabjectId]);
    const close = () => setForm(null);
    const done = (text: string) => { setForm(null); setNote(text); };
    const formEl = !form || !m.elements.has(form.clabjectId) ? null : form.kind === 'instantiate'
        ? <InstantiateForm key={`i-${form.clabjectId}-${form.targetLevelId ?? ''}`} modelId={modelid} m={m} typeId={form.clabjectId} targetLevelId={form.targetLevelId} onClose={close} onDone={done} />
        : <AddAttributeForm key={`a-${form.clabjectId}`} modelId={modelid} m={m} clabjectId={form.clabjectId} onClose={close} onDone={done} />;
    const body: Record<(typeof MLM_COLUMN_SECTIONS)[number], JSX.Element | null> = {
        Levels: <LevelsSection modelId={modelid} m={m} onCreate={(typeId, levelId) => open({ kind: 'instantiate', clabjectId: typeId, targetLevelId: levelId })} />,
        Selection: <SelectionSection m={m} clabjectId={sel.clabjectId} fieldId={sel.fieldId} selectField={sel.selectField}
            onInstantiate={(id) => open({ kind: 'instantiate', clabjectId: id })} onAddAttribute={(id) => open({ kind: 'addAttribute', clabjectId: id })}
            form={formEl} note={note} />,
        Problems: <ProblemsSection m={m} report={check.report} lastMs={check.lastMs} checkNow={check.checkNow}
            onSelectElement={(id) => selectOnCanvas(modelid, id)} onSelectField={sel.selectField} />,
    };
    return (
        <aside className="mlm-column" data-modelid={modelid}
            style={{ width: 280, flex: '0 0 280px', height: '100%', borderRight: '1px solid #d0d7de', background: '#ffffff', padding: '8px 8px 12px 12px', boxSizing: 'border-box', display: 'flex', flexDirection: 'column' }}>
            <div className="mlm-column__scroll" style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto' }}>
                {MLM_COLUMN_SECTIONS.map((title) => (
                    <details key={title} className="mlm-column__section" data-section={title} open style={{ marginBottom: 8 }}>
                        <summary style={{ fontWeight: 600, cursor: 'pointer' }}>{title}</summary>
                        {body[title]}
                    </details>
                ))}
            </div>
        </aside>
    );
}

export default MlmColumn;
