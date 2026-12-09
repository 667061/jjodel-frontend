/**
 * The MLM side column of the MLM tab (architecture §6.2; plan Tasks 16 and 20), left of the canvas (Elias, choice C4
 * of run S3-M0: on the right, Jjodel's floating panel covers it): three collapsible sections, "Levels", "Selection"
 * and "Problems" (`details[data-section]`).
 * The column reads the deep model once per change of its signature and passes it to the sections, so every section
 * sees the same model. The bottom-left corner of the column (8 px in, 8 px up) stays empty padding: the smokes click
 * there to close menus and to arm Undo. Styling: existing classes and plain layout only (rule 28: no CSS variables in
 * component files).
 */
import React, { useMemo } from 'react';
import { useSelector } from 'react-redux';
import { store } from '../../joiner';
import type { DState } from '../../joiner';
import type { Id } from '../../model/mlm/types';
import { deepModelSignature, readDeepModel } from './shell/deepModelReader';
import { LevelsSection } from './sections/LevelsSection';

export const MLM_COLUMN_SECTIONS = ['Levels', 'Selection', 'Problems'] as const;

export interface MlmColumnProps { modelid: Id }

export function MlmColumn({ modelid }: MlmColumnProps): JSX.Element {
    const signature = useSelector((state: DState) => deepModelSignature(state, modelid));
    // The signature changes with every change the deep model sees; the model is read again only then.
    const m = useMemo(() => readDeepModel(store.getState() as DState, modelid), [signature, modelid]);
    const body: Record<(typeof MLM_COLUMN_SECTIONS)[number], JSX.Element | null> = {
        Levels: <LevelsSection modelId={modelid} m={m} />,
        Selection: null,
        Problems: null,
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
