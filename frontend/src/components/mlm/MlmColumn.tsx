/**
 * The MLM side column of the MLM tab (architecture §6.2; plan Task 16), left of the canvas (Elias, choice C4 of run
 * S3-M0: on the right, Jjodel's floating panel covers it): three collapsible sections, "Levels",
 * "Selection" and "Problems", with no content yet (slice S6 fills them). Styling: existing classes and plain layout
 * only (rule 28: no CSS variables in component files).
 */
import React from 'react';
import type { Id } from '../../model/mlm/types';

export const MLM_COLUMN_SECTIONS = ['Levels', 'Selection', 'Problems'] as const;

export interface MlmColumnProps { modelid: Id }

export function MlmColumn({ modelid }: MlmColumnProps): JSX.Element {
    return (
        <aside className="mlm-column" data-modelid={modelid}
            style={{ width: 280, flex: '0 0 280px', height: '100%', overflowY: 'auto', borderRight: '1px solid #d0d7de', background: '#ffffff', padding: 8, boxSizing: 'border-box' }}>
            {MLM_COLUMN_SECTIONS.map((title) => (
                <details key={title} className="mlm-column__section" open style={{ marginBottom: 8 }}>
                    <summary style={{ fontWeight: 600, cursor: 'pointer' }}>{title}</summary>
                </details>
            ))}
        </aside>
    );
}

export default MlmColumn;
