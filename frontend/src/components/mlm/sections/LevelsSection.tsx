/**
 * The Levels section of the MLM column (thesis plan Task 20; architecture §6.2):
 * - the levels in order (`levelsInOrder`) with their stored potency (`1-1-3`); a click makes a level current and,
 *   when it is drawn, selects its node through `selectOnCanvas` (slice S7, FR-1.2, C1); a canvas selection of a level
 *   node also makes that level current (`useCanvasLevel`);
 * - "+ level" below the selected level (`executeAddLevel`; FR-2), showing the planner's refusal (FR-2.2);
 * - the creation palette of the selected level ("Create on O2": `validTypesAt`, FR-6.7); a click on a type asks the
 *   column to open the Instantiate form for it with that level preset;
 * - "+ untyped clabject" on the top level only (`createTopClabject`; FR-3, R-TYP-5) and "+ enumeration" on a level
 *   (`addEnumeration`; FR-4.5).
 * It writes only through the S5 shell. Existing classes and plain inline layout only (rule 28); no emojis (rule 26).
 */
import React, { useMemo, useRef, useState } from 'react';
import { buildIndex } from '../../../model/mlm/deepIndex';
import { levelsInOrder } from '../../../model/mlm/levels';
import { formatPotency } from '../../../model/mlm/potency';
import type { DeepModel, Id, StoredPotency } from '../../../model/mlm/types';
import { validTypesAt } from '../../../model/mlm/validTypes';
import { executeAddLevel } from '../shell/executor';
import { addEnumeration, createTopClabject, vertexOf } from '../shell/edits';
import { selectOnCanvas } from '../mlmHostHooks';
import { levelRowClick, useCanvasLevel } from '../useMlmSelection';

// ---------------------------------------------------------------- pure helpers

export type PotencyInput = { readonly ok: true; readonly pot: StoredPotency } | { readonly ok: false; readonly message: string };

/** The three potency inputs as a stored potency: an empty input is an empty slot, a whole number (spaces ignored) is
 *  stored as given (WF-9 reports a bad triple, NFR-2); any other text is refused, naming the input. */
export function potencyFromInputs(start: string, end: string, depth: string): PotencyInput {
    const out: Record<'start' | 'end' | 'depth', number | null> = { start: null, end: null, depth: null };
    for (const [k, raw] of [['start', start], ['end', end], ['depth', depth]] as const) {
        const t = raw.trim();
        if (t === '') continue;
        if (!/^-?\d+$/.test(t)) return { ok: false, message: `${k}: '${t}' is not a whole number` };
        out[k] = Number(t);
    }
    return { ok: true, pot: out };
}

/** The literals of "+ enumeration", separated by commas, each trimmed; an empty field gives none. Empty entries and
 *  duplicates stay, so that the planner names them. */
export function literalsFromText(text: string): string[] {
    if (text.trim() === '') return [];
    return text.split(',').map((x) => x.trim());
}

// ---------------------------------------------------------------- shared inputs

const S = {
    row: { display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' } as React.CSSProperties,
    potInput: { width: 40, padding: '0 4px' } as React.CSSProperties,
    note: { fontSize: 12, margin: '4px 0' } as React.CSSProperties,
    error: { fontSize: 12, margin: '4px 0' } as React.CSSProperties,
    form: { padding: 6, margin: '6px 0' } as React.CSSProperties,
};
export const MLM_STYLE = S;
/** The colours of the column, as Bootstrap utility classes (no inline colours; review S6-M4 F12): use with MLM_STYLE's
 *  entries of the same name. */
export const MLM_CLASS = { note: 'text-muted', error: 'text-danger', warning: 'text-warning-emphasis', form: 'border rounded', rule: 'border-top' } as const;
const C = MLM_CLASS;

const PARTS = ['start', 'end', 'depth'] as const;

/** Three small inputs for start, end and depth (class `mlm-potency`, inputs `data-part`). Enter calls onEnter; leaving
 *  the group (focus moving outside it) calls onLeave. */
export function PotencyInputs(props: { values: readonly [string, string, string]; onChange(v: [string, string, string]): void; onEnter?(): void; onLeave?(): void; disabled?: boolean }): JSX.Element {
    const { values, onChange, onEnter, onLeave, disabled } = props;
    return (
        <span className="mlm-potency" style={S.row}
            onBlur={(e) => { if (onLeave && !e.currentTarget.contains(e.relatedTarget as Node | null)) onLeave(); }}>
            {PARTS.map((part, i) => (
                <input key={part} data-part={part} aria-label={part} title={part} className="form-control form-control-sm" style={S.potInput}
                    value={values[i]} disabled={disabled}
                    onChange={(e) => { const v = [...values] as [string, string, string]; v[i] = e.target.value; onChange(v); }}
                    onKeyDown={(e) => { if (e.key === 'Enter' && onEnter) { e.preventDefault(); onEnter(); } }} />
            ))}
        </span>
    );
}

// ---------------------------------------------------------------- the section

export interface LevelsSectionProps {
    modelId: Id;
    /** The deep model as the column read it. */
    m: DeepModel;
    /** A palette entry was clicked: open the Instantiate form for typeId with levelId preset. */
    onCreate?(typeId: Id, levelId: Id): void;
}

export function LevelsSection({ modelId, m, onCreate }: LevelsSectionProps): JSX.Element {
    const ix = useMemo(() => buildIndex(m), [m]);
    const levels = levelsInOrder(m);
    const [picked, setPicked] = useState<Id | null>(null);
    const current = picked != null && m.elements.get(picked)?.cls === 'Model' ? picked : levels[0] ?? null;
    const level = current != null ? m.elements.get(current) : undefined;
    const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
    const [open, setOpen] = useState<'untyped' | 'enum' | null>(null);
    const [untyped, setUntyped] = useState({ name: '', pot: ['', '', ''] as [string, string, string], isAbstract: false });
    const [enumForm, setEnumForm] = useState({ name: '', literals: '' });
    const isTop = !!level && level.types.length === 0;
    const palette = current != null ? validTypesAt(m, ix, current) : [];
    const nameOf = (x: Id) => m.elements.get(x)?.name ?? x;

    // The current level as last rendered or picked: set synchronously by pick, so that the canvas echo of a row click
    // (useCanvasLevel) finds the level already current and changes nothing (design 02 §3.2, "echo-safe picks").
    const currentRef = useRef<Id | null>(current);
    currentRef.current = current;

    const pick = (id: Id) => { currentRef.current = id; setPicked(id); setMessage(null); if (open === 'untyped' && m.elements.get(id)?.types.length) setOpen(null); };

    /** A row click: the level becomes current; when it has a vertex, its node is selected through SELECT_NODE (the
     *  column's one selection channel). A level with no vertex only becomes current (R-09). */
    const selectRow = (id: Id) => {
        const a = levelRowClick(id, vertexOf(id));
        pick(a.current);
        if (a.selectOnCanvas) selectOnCanvas(modelId, id);
    };

    useCanvasLevel(modelId, (id) => { if (id !== currentRef.current) pick(id); });

    const addLevel = async () => {
        if (current == null) return;
        const r = await executeAddLevel(modelId, { typeModelId: current });
        setMessage(r.ok ? { text: `Added a level below ${nameOf(current)}.`, error: false } : { text: r.message, error: true });
    };

    const createUntyped = async () => {
        if (current == null) return;
        const p = potencyFromInputs(...untyped.pot);
        if (!p.ok) { setMessage({ text: p.message, error: true }); return; }
        const none = p.pot.start == null && p.pot.end == null && p.pot.depth == null;
        const r = await createTopClabject(modelId, { levelId: current, name: untyped.name.trim(), isAbstract: untyped.isAbstract, ...(none ? {} : { pot: p.pot }) });
        if (r.ok) { setMessage({ text: `Created '${untyped.name.trim()}' on ${nameOf(current)}.`, error: false }); setOpen(null); setUntyped({ name: '', pot: ['', '', ''], isAbstract: false }); }
        else setMessage({ text: r.message, error: true });
    };

    const createEnum = async () => {
        if (current == null) return;
        const r = await addEnumeration(modelId, { levelId: current, name: enumForm.name.trim(), literals: literalsFromText(enumForm.literals) });
        if (r.ok) { setMessage({ text: `Added the enumeration '${enumForm.name.trim()}' to ${nameOf(current)}.`, error: false }); setOpen(null); setEnumForm({ name: '', literals: '' }); }
        else setMessage({ text: r.message, error: true });
    };

    return (
        <div className="mlm-levels">
            <div className="mlm-levels__list" style={{ display: 'flex', flexDirection: 'column', gap: 2, margin: '4px 0' }}>
                {levels.map((id) => {
                    const lv = m.elements.get(id)!;
                    const sel = id === current;
                    return (
                        <button key={id} type="button" data-id={id} data-name={lv.name} aria-pressed={sel}
                            className={`mlm-levels__level btn btn-sm ${sel ? 'btn-secondary is-selected' : 'btn-outline-secondary'}`}
                            style={{ textAlign: 'left', display: 'flex', justifyContent: 'space-between' }}
                            onClick={() => selectRow(id)}>
                            <span>{lv.name}</span>{' '}
                            <span>{formatPotency(lv.pot)}</span>
                        </button>
                    );
                })}
            </div>
            {level && (
                <>
                    <div style={S.row}>
                        <button type="button" className="mlm-levels__add-level btn btn-sm btn-outline-secondary" onClick={addLevel}>+ level</button>
                        {isTop && <button type="button" className="mlm-levels__add-untyped btn btn-sm btn-outline-secondary" onClick={() => setOpen(open === 'untyped' ? null : 'untyped')}>+ untyped clabject</button>}
                        <button type="button" className="mlm-levels__add-enum btn btn-sm btn-outline-secondary" onClick={() => setOpen(open === 'enum' ? null : 'enum')}>+ enumeration</button>
                    </div>
                    {message && <div className={`mlm-levels__message ${message.error ? C.error : C.note}`} style={message.error ? S.error : S.note}>{message.text}</div>}
                    {open === 'untyped' && isTop && (
                        <div className={`mlm-levels__untyped-form ${C.form}`} style={S.form}>
                            <input className="mlm-levels__untyped-name form-control form-control-sm" placeholder="name" aria-label="name"
                                value={untyped.name} onChange={(e) => setUntyped({ ...untyped, name: e.target.value })}
                                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void createUntyped(); } }} />
                            <div style={{ ...S.row, marginTop: 4 }}>
                                <span className={C.note} style={S.note}>potency</span>
                                <PotencyInputs values={untyped.pot} onChange={(pot) => setUntyped({ ...untyped, pot })} onEnter={createUntyped} />
                            </div>
                            <label style={{ ...S.row, fontSize: 12 }}>
                                <input type="checkbox" className="mlm-levels__untyped-abstract" checked={untyped.isAbstract}
                                    onChange={(e) => setUntyped({ ...untyped, isAbstract: e.target.checked })} /> abstract
                            </label>
                            <div style={S.row}>
                                <button type="button" className="mlm-levels__untyped-create btn btn-sm btn-primary" onClick={createUntyped}>Create</button>
                                <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setOpen(null)}>Cancel</button>
                            </div>
                        </div>
                    )}
                    {open === 'enum' && (
                        <div className={`mlm-levels__enum-form ${C.form}`} style={S.form}>
                            <input className="mlm-levels__enum-name form-control form-control-sm" placeholder="name" aria-label="enumeration name"
                                value={enumForm.name} onChange={(e) => setEnumForm({ ...enumForm, name: e.target.value })}
                                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void createEnum(); } }} />
                            <input className="mlm-levels__enum-literals form-control form-control-sm" placeholder="literals, separated by commas" aria-label="literals"
                                style={{ marginTop: 4 }} value={enumForm.literals} onChange={(e) => setEnumForm({ ...enumForm, literals: e.target.value })}
                                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void createEnum(); } }} />
                            <div style={{ ...S.row, marginTop: 4 }}>
                                <button type="button" className="mlm-levels__enum-create btn btn-sm btn-primary" onClick={createEnum}>Create</button>
                                <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setOpen(null)}>Cancel</button>
                            </div>
                        </div>
                    )}
                    <div className="mlm-levels__palette" style={{ marginTop: 6 }}>
                        <div className="mlm-levels__palette-heading" style={{ fontSize: 12, fontWeight: 600 }}>Create on {level.name}</div>
                        {palette.length === 0 && <div className={C.note} style={S.note}>No clabject can be instantiated here.</div>}
                        <div style={S.row}>
                            {palette.map((t) => (
                                <button key={t.typeId} type="button" data-id={t.typeId} className="mlm-levels__type btn btn-sm btn-outline-primary"
                                    onClick={() => onCreate?.(t.typeId, current!)}>{nameOf(t.typeId)}</button>
                            ))}
                        </div>
                    </div>
                </>
            )}
        </div>
    );
}

export default LevelsSection;
