/**
 * The Problems section of the MLM column (thesis plan Task 22; architecture §6.2, §6.4; FR-8.4, FR-8.7): the
 * records of the live check (`useMlmCheck`, run by the column) grouped by severity, errors first, each with its rule
 * id and message; a footer with the evaluated rule ids, "Check now" and the time of the last run. A click on a record
 * selects its element on the canvas; a record on a field selects the field's owner and opens the field in the
 * Selection section. Existing classes and plain inline layout only (rule 28); no emojis (rule 26).
 */
import React, { useRef } from 'react';
import type { CheckRecord, CheckReport, Severity } from '../../../model/mlm/checker/records';
import type { DeepModel, Id } from '../../../model/mlm/types';

// ---------------------------------------------------------------- pure helpers

const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

/** "0 errors, 4 warnings"; "not checked yet" before the first run. */
export function problemsSummary(report: CheckReport | null): string {
    if (!report) return 'not checked yet';
    const errors = report.records.filter((r) => r.severity === 'error').length;
    return `${plural(errors, 'error')}, ${plural(report.records.length - errors, 'warning')}`;
}

/** The records by severity, errors first, each group in the checker's order; an empty group is left out. */
export function groupBySeverity(records: readonly CheckRecord[]): { severity: Severity; records: CheckRecord[] }[] {
    const order: Severity[] = ['error', 'warning'];
    return order.map((severity) => ({ severity, records: records.filter((r) => r.severity === severity) })).filter((g) => g.records.length > 0);
}

/** FR-8.4: "Evaluated: WF-1, WF-2, ...". */
export function evaluatedText(report: CheckReport): string {
    return `Evaluated: ${report.evaluated.join(', ')}`;
}

/** What a click on a record selects: a field's owner and the field, else the element itself. */
export function recordTarget(m: DeepModel, r: CheckRecord): { elementId: Id; fieldId: Id | null } {
    const e = m.elements.get(r.element);
    if (e && (e.cls === 'Attribute' || e.cls === 'Reference') && e.container != null) return { elementId: e.container, fieldId: e.id };
    return { elementId: r.element, fieldId: null };
}

// ---------------------------------------------------------------- the section

export interface ProblemsSectionProps {
    m: DeepModel;
    report: CheckReport | null;
    lastMs: number | null;
    checkNow(): void;
    /** Select an element on the canvas. */
    onSelectElement(id: Id): void;
    /** Open a field in the Selection section. */
    onSelectField(id: Id): void;
}

export function ProblemsSection({ m, report, lastMs, checkNow, onSelectElement, onSelectField }: ProblemsSectionProps): JSX.Element {
    // Every run gives a new report object; the count is shown as data-checks (the smoke reads it).
    const runs = useRef(0);
    const last = useRef<CheckReport | null>(null);
    if (report && report !== last.current) { last.current = report; runs.current += 1; }
    const pick = (r: CheckRecord) => {
        const t = recordTarget(m, r);
        if (t.fieldId) onSelectField(t.fieldId);
        onSelectElement(t.elementId);
    };
    return (
        <div className="mlm-problems" data-checks={runs.current} style={{ fontSize: 12 }}>
            <div className="mlm-problems__summary" style={{ fontWeight: 600, marginBottom: 4 }}>{problemsSummary(report)}</div>
            {report && groupBySeverity(report.records).map((g) => (
                <div key={g.severity} className="mlm-problems__group" data-severity={g.severity} style={{ marginBottom: 4 }}>
                    <div style={{ color: g.severity === 'error' ? '#cf222e' : '#9a6700', fontWeight: 600 }}>{g.severity === 'error' ? 'Errors' : 'Warnings'}</div>
                    {g.records.map((r) => (
                        <button key={`${r.rule}|${r.element}|${r.related.join(',')}`} type="button" className="mlm-problems__record btn btn-sm btn-link"
                            data-rule={r.rule} data-element={r.element} title={r.message}
                            style={{ display: 'block', width: '100%', textAlign: 'left', padding: '2px 0', fontSize: 12, whiteSpace: 'normal' }}
                            onClick={() => pick(r)}>
                            <span style={{ color: '#57606a' }}>{r.rule}</span>{' '}{r.message}
                        </button>
                    ))}
                </div>
            ))}
            <div className="mlm-problems__footer" style={{ borderTop: '1px solid #eaeef2', paddingTop: 4, marginTop: 4 }}>
                {report && <div className="mlm-problems__evaluated" style={{ color: '#57606a', margin: '4px 0' }}>{evaluatedText(report)}</div>}
                <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                    <button type="button" className="mlm-problems__check-now btn btn-sm btn-outline-secondary" onClick={checkNow}>Check now</button>
                    {lastMs != null && <span className="mlm-problems__time" style={{ color: '#57606a' }}>Checked in {lastMs} ms</span>}
                </div>
            </div>
        </div>
    );
}

export default ProblemsSection;
