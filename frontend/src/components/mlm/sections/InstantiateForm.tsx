/**
 * The Instantiate form of the MLM column and the value inputs it shares with the Selection section (thesis plan
 * Task 21; architecture §6.2, §5.3; FR-6.5, FR-6.6, FR-6.8, FR-7.1, FR-7.3; Review Focus 3 and 4).
 * - The form offers only `validTargetLevels` as targets (FR-6.8), a name, and a value for every new d = 0 field of the
 *   chosen target (optional, FR-6.5/6.6); it calls `executeInstantiate`. Its button is disabled while an MLM operation
 *   runs (Review Focus 3).
 * - A value is written trimmed, and an empty field as null (Review Focus 4). EBoolean is a select of true, false and
 *   empty; an enum-typed field is a select of the enumeration's literals, with no free text (FR-7.3).
 * - Text inputs commit on blur or Enter (§5.3).
 * It writes only through the S5 shell. Existing classes and plain inline layout only (rule 28); no emojis (rule 26).
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { buildIndex } from '../../../model/mlm/deepIndex';
import { ancestors } from '../../../model/mlm/levels';
import { plannedFields } from '../../../model/mlm/plans';
import type { DataTypeRef, DeepModel, Id } from '../../../model/mlm/types';
import { checkInstantiable, validTargetLevels } from '../../../model/mlm/validTypes';
import { MLM_PRIMITIVES } from '../../../model/mlm/values';
import { executeInstantiate, isExecuting } from '../shell/executor';
import { setValue } from '../shell/edits';
import { MLM_CLASS as C, MLM_STYLE as S } from './LevelsSection';

// ---------------------------------------------------------------- pure helpers

/** Review Focus 4: the value as written: surrounding spaces trimmed, an empty field null; nothing else changed. */
export function normaliseValue(text: string): string | null {
    const t = text.trim();
    return t === '' ? null : t;
}

export type ValueWidget = { readonly kind: 'text' } | { readonly kind: 'select'; readonly options: readonly string[] };

/** The editor of a value: a select of the empty choice and the literals for an enumeration (FR-7.3), of empty, true
 *  and false for EBoolean; text otherwise. */
export function valueWidget(dt: DataTypeRef | null): ValueWidget {
    if (dt?.kind === 'enum') return { kind: 'select', options: ['', ...dt.literals] };
    if (dt?.kind === 'primitive' && dt.name === 'EBoolean') return { kind: 'select', options: ['', 'true', 'false'] };
    return { kind: 'text' };
}

/** The data types "+ attribute" offers (architecture §6.2): MLM_PRIMITIVES that Jjodel has (`primId` gives the
 *  classifier id, or null), then the enumerations of the clabject's level and of the levels above it, nearest first. */
export function dataTypeChoices(m: DeepModel, clabjectId: Id, primId: (name: string) => Id | null): { id: Id; name: string }[] {
    const out: { id: Id; name: string }[] = [];
    for (const n of MLM_PRIMITIVES) { const pid = primId(n); if (pid) out.push({ id: pid, name: n }); }
    const level = m.elements.get(clabjectId)?.container ?? null;
    if (level == null || m.elements.get(level)?.cls !== 'Model') return out;
    const seen = new Set<Id>();
    for (const lv of [level, ...ancestors(m, level)]) {
        const e = m.elements.get(lv);
        if (e?.cls !== 'Model') continue;
        for (const x of e.ownedEnumerations) {
            const d = m.enumerations?.get(x);
            if (d?.kind === 'enum' && !seen.has(x)) { seen.add(x); out.push({ id: x, name: d.name }); }
        }
    }
    return out;
}

// ---------------------------------------------------------------- hooks and inputs

/** True while an MLM operation runs. The executor's lock is not observable, so it is polled (every 100 ms). */
export function useMlmBusy(): boolean {
    const [busy, setBusy] = useState(isExecuting());
    useEffect(() => {
        const t = setInterval(() => setBusy(isExecuting()), 100);
        return () => clearInterval(t);
    }, []);
    return busy;
}

/** A select of the widget's options; a stored value that is not one of them is shown as it is, so it can be seen. */
function Choice(props: { options: readonly string[]; value: string; onChange(v: string): void; className: string; field?: string }): JSX.Element {
    const opts = props.value !== '' && !props.options.includes(props.value) ? [...props.options, props.value] : props.options;
    return (
        <select className={`${props.className} form-select form-select-sm`} data-field={props.field} value={props.value} onChange={(e) => props.onChange(e.target.value)}>
            {opts.map((o) => <option key={o} value={o}>{o === '' ? '(none)' : o}</option>)}
        </select>
    );
}

/** The value editor of a d = 0 attribute (class `mlm-value`): a select writes on change; text writes on blur or
 *  Enter, trimmed, null when empty, and only when it was typed in since the input got focus and differs from the
 *  stored value (review S6-M4 F6: focusing and leaving does not rewrite a stored " 920.0"). */
export function ValueEditor(props: { attributeId: Id; dataType: DataTypeRef | null; value: string | null }): JSX.Element {
    const { attributeId, dataType, value } = props;
    const w = valueWidget(dataType);
    const [draft, setDraft] = useState(value ?? '');
    // The draft when the input got focus, or after its last commit.
    const atFocus = useRef(value ?? '');
    useEffect(() => { setDraft(value ?? ''); atFocus.current = value ?? ''; }, [value, attributeId]);
    if (w.kind === 'select') return <Choice className="mlm-value" options={w.options} value={value ?? ''} onChange={(v) => setValue(attributeId, normaliseValue(v))} />;
    const commit = () => {
        if (draft === atFocus.current) return;
        const v = normaliseValue(draft);
        // While another MLM operation runs, setValue writes nothing (it alerts): the input goes back to the stored value
        // (review S6-M4 F5).
        const written = v !== value && !isExecuting();
        if (v !== value) setValue(attributeId, v);
        const next = written ? v ?? '' : value ?? '';
        setDraft(next);
        atFocus.current = next;
    };
    return (
        <input className="mlm-value form-control form-control-sm" aria-label="value" value={draft}
            onChange={(e) => setDraft(e.target.value)} onFocus={() => { atFocus.current = draft; }} onBlur={commit}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }} />
    );
}

// ---------------------------------------------------------------- the form

export interface InstantiateFormProps {
    modelId: Id;
    m: DeepModel;
    /** The clabject to instantiate. */
    typeId: Id;
    /** A level to preset, when it is a valid target (the palette's level). */
    targetLevelId?: Id;
    onClose(): void;
    /** Called with a short note after a successful Instantiate. */
    onDone(note: string): void;
}

export function InstantiateForm({ modelId, m, typeId, targetLevelId, onClose, onDone }: InstantiateFormProps): JSX.Element {
    const ix = useMemo(() => buildIndex(m), [m]);
    const targets = validTargetLevels(m, ix, typeId);
    const [target, setTarget] = useState<Id | null>(targetLevelId != null && targets.includes(targetLevelId) ? targetLevelId : targets[0] ?? null);
    const [name, setName] = useState('');
    const [values, setValues] = useState<Record<string, string>>({});
    const [message, setMessage] = useState<string | null>(null);
    const busy = useMlmBusy();
    const typeName = m.elements.get(typeId)?.name ?? typeId;
    const current = target != null && targets.includes(target) ? target : targets[0] ?? null;
    const ck = current != null ? checkInstantiable(m, ix, typeId, current) : null;
    const slots = ck?.ok ? plannedFields(m, ix, typeId, ck.distance).filter((f) => f.pot.depth === 0 && f.cls === 'Attribute') : [];
    const dataTypeOf = (fieldTypeId: Id): DataTypeRef | null => { const f = m.elements.get(fieldTypeId); return f?.cls === 'Attribute' ? f.dataType : null; };

    const submit = async () => {
        if (current == null) return;
        const given: Record<string, string> = {};
        for (const f of slots) { const v = normaliseValue(values[f.name] ?? ''); if (v != null) given[f.name] = v; }
        const n = name.trim();
        const r = await executeInstantiate(modelId, { typeId, targetModelId: current, name: n, values: given });
        if (r.ok) onDone(`Created '${n}' on ${m.elements.get(current)?.name ?? current}.`);
        else setMessage(r.message);
    };

    return (
        <div className={`mlm-instantiate ${C.form}`} style={S.form}>
            <div className="mlm-instantiate__title" style={{ fontSize: 12, fontWeight: 600 }}>Instantiate {typeName}</div>
            {targets.length === 0 ? (
                <div className={`mlm-instantiate__message ${C.error}`} style={S.error}>'{typeName}' cannot be instantiated on any level.</div>
            ) : (
                <>
                    <label style={{ ...S.row, fontSize: 12 }}>level
                        <select className="mlm-instantiate__target form-select form-select-sm" value={current ?? ''} onChange={(e) => setTarget(e.target.value)}>
                            {targets.map((t) => <option key={t} value={t}>{m.elements.get(t)?.name ?? t}</option>)}
                        </select>
                    </label>
                    <input className="mlm-instantiate__name form-control form-control-sm" placeholder="name" aria-label="name" style={{ marginTop: 4 }}
                        value={name} onChange={(e) => setName(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter' && !busy) { e.preventDefault(); void submit(); } }} />
                    {slots.map((f) => {
                        const w = valueWidget(dataTypeOf(f.typeOf));
                        const v = values[f.name] ?? '';
                        const set = (x: string) => setValues({ ...values, [f.name]: x });
                        return (
                            <label key={f.key} style={{ ...S.row, fontSize: 12, marginTop: 4 }}>{f.name}
                                {w.kind === 'select'
                                    ? <Choice className="mlm-instantiate__value" field={f.name} options={w.options} value={v} onChange={set} />
                                    : <input className="mlm-instantiate__value form-control form-control-sm" data-field={f.name} aria-label={f.name} value={v} onChange={(e) => set(e.target.value)}
                                        onKeyDown={(e) => { if (e.key === 'Enter' && !busy) { e.preventDefault(); void submit(); } }} />}
                            </label>
                        );
                    })}
                    {message && <div className={`mlm-instantiate__message ${C.error}`} style={S.error}>{message}</div>}
                    <div style={{ ...S.row, marginTop: 4 }}>
                        <button type="button" className="mlm-instantiate__submit btn btn-sm btn-primary" disabled={busy} onClick={submit}>Instantiate</button>
                        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={onClose}>Cancel</button>
                    </div>
                </>
            )}
        </div>
    );
}

export default InstantiateForm;
