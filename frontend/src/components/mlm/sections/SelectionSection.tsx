/**
 * The Selection section of the MLM column (thesis plan Task 21; architecture §6.2, §5.3; FR-4.4, FR-5.1, FR-5.4,
 * FR-7.1, FR-7.3; Review Focus 3 and 4): the selected clabject's header (`name : types`), its name, potency and
 * abstract flag, and one row per field with its data type and potency; a d = 0 attribute shows its value editor.
 * The column opens the Instantiate form and the "+ attribute" form here.
 * - Text inputs commit on blur or Enter (§5.3). A potency is written with `setPotency`, which refuses a triple above
 *   the bound of a typed element (decision 0015): the refusal text is shown and the inputs go back to the stored
 *   triple.
 * - "+ attribute" offers MLM_PRIMITIVES and the enumerations of the clabject's level and the levels above (§6.2).
 * - A selected level (a Model; slice S7, FR-1.2, C2) shows the level inspector: its header in the clabject form and its
 *   potency through the same PotencyEditor; no name input, abstract flag, fields or buttons.
 * It writes only through the S5 shell. Existing classes and plain inline layout only (rule 28); no emojis (rule 26).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Selectors } from '../../../joiner';
import { buildIndex } from '../../../model/mlm/deepIndex';
import { effectivePotency, formatPotency } from '../../../model/mlm/potency';
import type { DeepAttribute, DeepClabject, DeepElement, DeepLevel, DeepModel, Id, StoredPotency } from '../../../model/mlm/types';
import { executeAddAttribute, isExecuting } from '../shell/executor';
import { rename, setFlag, setPotency } from '../shell/edits';
import { MLM_CLASS as C, MLM_STYLE as S, PotencyInputs, potencyFromInputs } from './LevelsSection';
import { ValueEditor, dataTypeChoices, useMlmBusy } from './InstantiateForm';

// ---------------------------------------------------------------- helpers

const toText = (p: StoredPotency): [string, string, string] => [String(p.start ?? ''), String(p.end ?? ''), String(p.depth ?? '')];
const same = (a: StoredPotency, b: StoredPotency): boolean => a.start === b.start && a.end === b.end && a.depth === b.depth;

/** The classifier id of a primitive data type, or null when Jjodel has none of that name. */
function primitiveId(name: string): Id | null {
    try { return (Selectors.getPrimitiveType(name as never) as { id?: Id } | undefined)?.id ?? null; } catch { return null; }
}

/** Pure: the level inspector's header, in the clabject form: 'O0' when untyped, 'O1 : O0' when typed. */
export function levelHeader(m: DeepModel, level: DeepLevel): string {
    const typeNames = level.types.map((t) => m.elements.get(t)?.name ?? t);
    return typeNames.length ? `${level.name} : ${typeNames.join(', ')}` : level.name;
}

/** The data-type name of a field, for its label. */
function dataTypeName(e: DeepElement, m: DeepModel): string {
    if (e.cls === 'Reference') return e.target ? m.elements.get(e.target)?.name ?? '?' : '?';
    if (e.cls !== 'Attribute' || !e.dataType) return '?';
    return e.dataType.kind === 'unresolved' ? '?' : e.dataType.name;
}

// ---------------------------------------------------------------- potency editor

/**
 * The potency of one element (class `mlm-selection__potency` for the clabject, `mlm-field__potency` for a field): three
 * inputs, the stored triple as text, and the refusal of the last commit. A commit that equals the stored triple
 * writes nothing.
 */
export function PotencyEditor(props: { elementId: Id; pot: StoredPotency; className: string }): JSX.Element {
    const { elementId, pot, className } = props;
    const [draft, setDraft] = useState<[string, string, string]>(toText(pot));
    const [refusal, setRefusal] = useState<string | null>(null);
    useEffect(() => { setDraft(toText(pot)); }, [pot.start, pot.end, pot.depth, elementId]);
    useEffect(() => { setRefusal(null); }, [elementId]);
    const commit = () => {
        const r = potencyFromInputs(...draft);
        if (!r.ok) { setRefusal(r.message); setDraft(toText(pot)); return; }
        if (same(r.pot, pot)) { setRefusal(null); return; }
        const why = setPotency(elementId, r.pot);
        setRefusal(why);
        if (why != null) setDraft(toText(pot));
    };
    return (
        <div className={className}>
            <div style={S.row}>
                <PotencyInputs values={draft} onChange={setDraft} onEnter={commit} onLeave={commit} />
                <span className={`mlm-potency__text ${C.note}`} style={{ fontSize: 11 }}>{formatPotency(pot)}</span>
            </div>
            {refusal && <div className={`mlm-potency__refusal ${C.error}`} style={S.error}>{refusal}</div>}
        </div>
    );
}

// ---------------------------------------------------------------- "+ attribute"

export function AddAttributeForm(props: { modelId: Id; m: DeepModel; clabjectId: Id; onClose(): void; onDone(note: string): void }): JSX.Element {
    const { modelId, m, clabjectId, onClose, onDone } = props;
    const choices = useMemo(() => dataTypeChoices(m, clabjectId, primitiveId), [m, clabjectId]);
    const [name, setName] = useState('');
    const [dataType, setDataType] = useState<Id>(choices[0]?.id ?? '');
    const [pot, setPot] = useState<[string, string, string]>(['', '', '']);
    const [message, setMessage] = useState<string | null>(null);
    const busy = useMlmBusy();
    // Enter in any field of the form submits it (§5.3; review S6-M4 F13).
    const onEnter = () => { if (!busy) void submit(); };
    const submit = async () => {
        const p = potencyFromInputs(...pot);
        if (!p.ok) { setMessage(p.message); return; }
        const given = pot.some((x) => x.trim() !== '');
        const n = name.trim();
        const r = await executeAddAttribute(modelId, { ownerId: clabjectId, name: n, dataType, ...(given ? { pot: p.pot } : {}) });
        if (r.ok) onDone(`Added the attribute '${n}'.`);
        else setMessage(r.message);
    };
    return (
        <div className={`mlm-add-attribute ${C.form}`} style={S.form}>
            <div style={{ fontSize: 12, fontWeight: 600 }}>Add attribute to {m.elements.get(clabjectId)?.name ?? clabjectId}</div>
            <input className="mlm-add-attribute__name form-control form-control-sm" placeholder="name" aria-label="name" value={name} onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onEnter(); } }} />
            <select className="mlm-add-attribute__type form-select form-select-sm" aria-label="data type" style={{ marginTop: 4 }} value={dataType} onChange={(e) => setDataType(e.target.value)}>
                {choices.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <div style={{ ...S.row, fontSize: 12, marginTop: 4 }}>potency <PotencyInputs values={pot} onChange={setPot} onEnter={onEnter} /></div>
            {message && <div className={`mlm-add-attribute__message ${C.error}`} style={S.error}>{message}</div>}
            <div style={{ ...S.row, marginTop: 4 }}>
                <button type="button" className="mlm-add-attribute__submit btn btn-sm btn-primary" disabled={busy} onClick={submit}>Add</button>
                <button type="button" className="btn btn-sm btn-outline-secondary" onClick={onClose}>Cancel</button>
            </div>
        </div>
    );
}

// ---------------------------------------------------------------- the section

export interface SelectionSectionProps {
    m: DeepModel;
    clabjectId: Id | null;
    fieldId: Id | null;
    selectField(id: Id | null): void;
    onInstantiate(clabjectId: Id): void;
    onAddAttribute(clabjectId: Id): void;
    /** The open form (Instantiate or "+ attribute"), rendered below the inspector. */
    form?: JSX.Element | null;
    /** A note of the last form's result. */
    note?: string | null;
}

function NameEditor(props: { id: Id; name: string }): JSX.Element {
    const [draft, setDraft] = useState(props.name);
    useEffect(() => setDraft(props.name), [props.name, props.id]);
    const commit = () => {
        const n = draft.trim();
        if (n === '' || n === props.name) { setDraft(props.name); return; }
        // While another MLM operation runs, rename writes nothing (it alerts): the input goes back to the stored name
        // (review S6-M4 F5).
        const busy = isExecuting();
        rename(props.id, n);
        if (busy) setDraft(props.name);
    };
    return (
        <input className="mlm-selection__name form-control form-control-sm" aria-label="name" value={draft}
            onChange={(e) => setDraft(e.target.value)} onBlur={commit}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }} />
    );
}

function FieldRow(props: { m: DeepModel; f: DeepElement; open: boolean; depth: number | null; onToggle(): void }): JSX.Element {
    const { m, f, open, depth, onToggle } = props;
    const attr = f.cls === 'Attribute' ? (f as DeepAttribute) : null;
    return (
        <div className={`mlm-field ${C.rule}`} data-name={f.name} data-id={f.id} data-open={open ? 'true' : 'false'} style={{ padding: '4px 0' }}>
            <div style={{ ...S.row, justifyContent: 'space-between' }}>
                <button type="button" className="mlm-field__label btn btn-sm btn-link" style={{ padding: 0, textAlign: 'left', fontSize: 12 }} onClick={onToggle}>
                    {f.name} : {dataTypeName(f, m)}{' '}<span className={C.note}>{formatPotency(f.pot)}</span>
                </button>
            </div>
            {attr && depth === 0 && <ValueEditor attributeId={attr.id} dataType={attr.dataType} value={attr.value} />}
            {open && <PotencyEditor elementId={f.id} pot={f.pot} className="mlm-field__potency" />}
        </div>
    );
}

export function SelectionSection({ m, clabjectId, fieldId, selectField, onInstantiate, onAddAttribute, form, note }: SelectionSectionProps): JSX.Element {
    const ix = useMemo(() => buildIndex(m), [m]);
    const busy = useMlmBusy();
    const c = clabjectId != null ? m.elements.get(clabjectId) : undefined;
    if (c && c.cls === 'Model') {
        // The level inspector (C2): header and potency only. The column's open form and note stay below it.
        const lv = c as DeepLevel;
        return (
            <div className="mlm-selection mlm-selection--level" data-id={lv.id} data-kind="level" style={{ fontSize: 12 }}>
                <div className="mlm-selection__header" style={{ fontWeight: 600, marginBottom: 4 }}>{levelHeader(m, lv)}</div>
                <PotencyEditor elementId={lv.id} pot={lv.pot} className="mlm-selection__potency" />
                {note && <div className={`mlm-selection__note ${C.note}`} style={{ marginTop: 4 }}>{note}</div>}
                {form}
            </div>
        );
    }
    if (!c || c.cls !== 'Clabject') {
        return <div className={`mlm-selection ${C.note}`} style={{ fontSize: 12 }}>Select a clabject or a level on the canvas.{form}</div>;
    }
    const cl = c as DeepClabject;
    const typeNames = cl.types.map((t) => m.elements.get(t)?.name ?? t);
    const fields = cl.features.map((f) => m.elements.get(f)).filter((f): f is DeepElement => !!f);
    return (
        <div className="mlm-selection" data-id={cl.id} style={{ fontSize: 12 }}>
            <div className="mlm-selection__header" style={{ fontWeight: 600, marginBottom: 4 }}>{typeNames.length ? `${cl.name} : ${typeNames.join(', ')}` : cl.name}</div>
            <NameEditor id={cl.id} name={cl.name} />
            <PotencyEditor elementId={cl.id} pot={cl.pot} className="mlm-selection__potency" />
            <label style={{ ...S.row, marginTop: 4 }}>
                <input type="checkbox" className="mlm-selection__abstract" checked={cl.isAbstract === true} onChange={(e) => setFlag(cl.id, 'isAbstract', e.target.checked)} /> abstract
            </label>
            <div className="mlm-selection__fields" style={{ marginTop: 4 }}>
                {fields.map((f) => (
                    <FieldRow key={f.id} m={m} f={f} open={fieldId === f.id} depth={effectivePotency(m, ix, f.id)?.depth ?? null}
                        onToggle={() => selectField(fieldId === f.id ? null : f.id)} />
                ))}
            </div>
            <div style={{ ...S.row, marginTop: 6 }}>
                <button type="button" className="mlm-selection__instantiate btn btn-sm btn-outline-secondary" disabled={busy} onClick={() => onInstantiate(cl.id)}>Instantiate…</button>
                <button type="button" className="mlm-selection__add-attribute btn btn-sm btn-outline-secondary" disabled={busy} onClick={() => onAddAttribute(cl.id)}>+ attribute</button>
            </div>
            {note && <div className={`mlm-selection__note ${C.note}`} style={{ marginTop: 4 }}>{note}</div>}
            {form}
        </div>
    );
}

export default SelectionSection;
