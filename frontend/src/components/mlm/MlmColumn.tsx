/**
 * The MLM side column of the MLM tab (architecture §6.2; thesis plan Task 16). Three collapsible sections with the
 * headings of §6.2, all expanded when the tab opens (Elias, Q16.1). No content yet: slice S6 fills them.
 * It sits left of the canvas (Elias, C16.1, 2026-11-30): on the right, Jjodel's floating panel covered it.
 */
import React, { useState } from 'react';

export interface MlmColumnProps { modelid: string }

export const MLM_COLUMN_SECTIONS = ['Levels', 'Selection', 'Problems'] as const;
type Section = typeof MLM_COLUMN_SECTIONS[number];

export function MlmColumn({ modelid }: MlmColumnProps): JSX.Element {
    const [open, setOpen] = useState<Record<Section, boolean>>({ Levels: true, Selection: true, Problems: true });
    return (
        <aside className="mlm-column" data-modelid={modelid}
            style={{ flex: '0 0 280px', width: 280, height: '100%', overflowY: 'auto', borderRight: '1px solid #dde3ea', background: '#ffffff' }}>
            {MLM_COLUMN_SECTIONS.map((s) => (
                <section key={s} className="mlm-column__section" data-section={s}>
                    <button type="button" className="mlm-column__heading" aria-expanded={open[s]}
                        onClick={() => setOpen((o) => ({ ...o, [s]: !o[s] }))}
                        style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%', padding: '8px 12px', border: 'none', background: 'none', fontWeight: 600, textAlign: 'left', cursor: 'pointer' }}>
                        <i className={`bi ${open[s] ? 'bi-chevron-down' : 'bi-chevron-right'}`} aria-hidden="true" />
                        {s}
                    </button>
                    {open[s] && <div className="mlm-column__body" style={{ padding: '0 12px 8px' }} />}
                </section>
            ))}
        </aside>
    );
}

export default MlmColumn;
