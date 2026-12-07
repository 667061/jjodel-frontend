/**
 * Pure parts of the S5 executor (thesis plan Task 17; design 02-design.md §9.2; requirements 01-requirements.md
 * statements 17, 18 and 21 at the unit level). The store-touching behaviour is checked in the browser by
 * scripts/smoke/mlm/s5Instantiate.ts.
 *
 * executor.ts reaches the store, the joiner barrel and the L proxies, which do not load in node vitest
 * (`window is not defined`, CLAUDE.md §17). Every runtime import it may have outside the pure MLM core is replaced
 * by a stub module (coordinator answer 7); the functions under test here must not call any of them.
 *
 * preflightProblem runs on a hand-built D-layer fragment of the shape deepModelReader.test.ts uses (plain records
 * in `idlookup`; a contained object's father is the DValue of its container's slot). The `needs` objects have the
 * shape the S1 planners return (metaclasses, freeNames, existingIds).
 */
import { describe, expect, it, vi } from 'vitest';
import type { PreflightNeeds } from '../../../../model/mlm/plans';

/** A module stub: every named export is a vi.fn; never thenable. */
const stubs = vi.hoisted(() => ({
    make: (): Record<string, unknown> => new Proxy({} as Record<string | symbol, unknown>, {
        get(t, k) {
            if (typeof k === 'symbol' || k === 'then' || k === '__esModule') return undefined;
            if (!(k in t)) t[k] = vi.fn();
            return t[k];
        },
        has: () => true,
    }) as Record<string, unknown>,
}));
vi.mock('../../../../joiner', () => stubs.make());
vi.mock('../../../../redux/store', () => stubs.make());
vi.mock('../../../../common/U', () => stubs.make());
vi.mock('../../../editor-v2/hooks/createAdapter', () => stubs.make());
vi.mock('../../../editor-v2/utils/canvasSelection', () => stubs.make());
vi.mock('../../../editor-v2/sync/canvasToJjom', () => stubs.make());
vi.mock('../settle', () => stubs.make());

import { BUSY_MESSAGE, isExecuting, preflightProblem, readsBack, runExclusive, type ExecResult } from '../executor';

// ---------------------------------------------------------------- fixture: a deep model in D-layer shape

type Rec = Record<string, unknown> & { id: string; className: string };

/** The MLM language (classes Model, Clabject, Attribute) and a deep model `Bicycle` with O0 > Component,
 *  O1 > RacingFrame, O2 > RocketA1XL (serialNumber: EString), O3 > Frame134123. Every record name equals its
 *  MLM name slot, so a lookup by either finds the same thing. */
function project(): Record<string, Rec> {
    const idl: Record<string, Rec> = {};
    const put = (r: Rec) => { idl[r.id] = r; return r.id; };
    const classes = ['Model', 'Clabject', 'Attribute', 'Feature', 'Reference'];
    put({ id: 'mm', className: 'DModel', name: 'MLM language', isMetamodel: true, objects: [], packages: ['mm/pkg'], _state: { mlm: { language: 'mlm-deLara2017', version: 1, role: 'language' } } });
    put({ id: 'mm/pkg', className: 'DPackage', name: 'default', father: 'mm', classes: classes.map((c) => `cls/${c}`) });
    for (const c of classes) put({ id: `cls/${c}`, className: 'DClass', name: c, father: 'mm/pkg' });
    for (const a of ['name', 'level', 'start', 'end', 'depth', 'value']) put({ id: `feat/${a}`, className: 'DAttribute', name: a, father: 'cls/Model' });
    for (const r of ['types', 'elements', 'features', 'type']) put({ id: `feat/${r}`, className: 'DReference', name: r, father: 'cls/Model' });
    put({ id: 'prim/EString', className: 'DClass', name: 'EString' });
    put({ id: 'prim/EDouble', className: 'DClass', name: 'EDouble' });
    put({ id: 'm1', className: 'DModel', name: 'Bicycle', isMetamodel: false, instanceof: 'mm', objects: [], packages: ['m1/mlmTypes'], _state: { mlm: { language: 'mlm-deLara2017', version: 1, role: 'deepModel' } } });
    put({ id: 'm1/mlmTypes', className: 'DPackage', name: 'mlmTypes', father: 'm1', classifiers: [] });
    const obj = (id: string, cls: string, father: string, slots: Record<string, unknown[]>) => {
        const features = Object.keys(slots).map((s) => put({ id: `${id}#${s}`, className: 'DValue', father: id, instanceof: `feat/${s}`, values: [...slots[s]] }));
        put({ id, className: 'DObject', name: String(slots.name?.[0] ?? id), father, instanceof: `cls/${cls}`, features });
        const f = idl[father];
        if (f?.className === 'DModel') (f.objects as string[]).push(id);
        else if (f?.className === 'DValue') (f.values as string[]).push(id);
    };
    obj('O0', 'Model', 'm1', { name: ['O0'], level: [0], start: [], end: [], depth: [], types: [], elements: [] });
    obj('Component', 'Clabject', 'O0#elements', { name: ['Component'], start: [1], end: [1], depth: [3], types: [], features: [] });
    obj('O1', 'Model', 'm1', { name: ['O1'], level: [1], start: [], end: [], depth: [], types: ['O0'], elements: [] });
    obj('RacingFrame', 'Clabject', 'O1#elements', { name: ['RacingFrame'], start: [1], end: [1], depth: [2], types: ['Component'], features: [] });
    obj('O2', 'Model', 'm1', { name: ['O2'], level: [2], start: [], end: [], depth: [], types: ['O1'], elements: [] });
    obj('RocketA1XL', 'Clabject', 'O2#elements', { name: ['RocketA1XL'], start: [1], end: [1], depth: [1], types: ['RacingFrame'], features: [] });
    obj('RocketA1XL.serialNumber', 'Attribute', 'RocketA1XL#features', { name: ['serialNumber'], start: [1], end: [1], depth: [1], types: [], type: ['prim/EString'], value: [] });
    obj('O3', 'Model', 'm1', { name: ['O3'], level: [3], start: [], end: [], depth: [], types: ['O2'], elements: [] });
    obj('Frame134123', 'Clabject', 'O3#elements', { name: ['Frame134123'], start: [1], end: [1], depth: [0], types: ['RocketA1XL'], features: [] });
    return idl;
}

/** The needs of "instantiate RocketA1XL on O3 as F4" (shape of planInstantiate's needs, S1). */
const instNeeds = (name = 'F4'): PreflightNeeds => ({
    metaclasses: ['Clabject', 'Attribute'],
    freeNames: [{ containerId: 'O3', names: [name] }],
    existingIds: ['RocketA1XL', 'O3', 'RocketA1XL.serialNumber', 'prim/EString'],
}) as PreflightNeeds;
const DT_NAMES = { 'prim/EString': 'serialNumber' } as const;

// ---------------------------------------------------------------- preflightProblem

describe('preflightProblem (design §9.2; statement 17)', () => {
    it('basic: null when every metaclass, id and data type is there and the names are free', () => {
        expect(preflightProblem(project(), 'm1', instNeeds(), DT_NAMES)).toBeNull();
    });

    it('basic: null for the needs of a new level (container is the deep model; name O4 free)', () => {
        const needs = { metaclasses: ['Model'], freeNames: [{ containerId: 'm1', names: ['O4'] }], existingIds: ['O3'] } as PreflightNeeds;
        expect(preflightProblem(project(), 'm1', needs)).toBeNull();
    });

    it('edge: statement 17: a data type id not in idlookup gives the data type message, naming the field', () => {
        const idl = project();
        delete idl['prim/EString'];
        expect(preflightProblem(idl, 'm1', instNeeds(), DT_NAMES)).toBe("The data type of 'serialNumber' (prim/EString) is not in the project.");
    });

    it('edge: statement 17: an Add attribute whose data type id was never in the project', () => {
        const needs = { metaclasses: ['Attribute'], freeNames: [], existingIds: ['RocketA1XL', 'Pointer_S5_NO_SUCH_TYPE'] } as PreflightNeeds;
        expect(preflightProblem(project(), 'm1', needs, { Pointer_S5_NO_SUCH_TYPE: 'w' }))
            .toBe("The data type of 'w' (Pointer_S5_NO_SUCH_TYPE) is not in the project.");
    });

    it('edge: an id that is not a data type and not in idlookup gives the plain id message', () => {
        const idl = project();
        delete idl.RocketA1XL;
        expect(preflightProblem(idl, 'm1', instNeeds(), DT_NAMES)).toBe("'RocketA1XL' is not in the project.");
    });

    it('edge: a metaclass the language lacks gives the class message', () => {
        const idl = project();
        delete idl['cls/Attribute'];
        idl['mm/pkg'] = { ...idl['mm/pkg'], classes: (idl['mm/pkg'].classes as string[]).filter((c) => c !== 'cls/Attribute') };
        expect(preflightProblem(idl, 'm1', instNeeds(), DT_NAMES)).toBe("The MLM language has no class 'Attribute'.");
    });

    it('edge: a name already taken in the target level gives the clash message, naming the container', () => {
        expect(preflightProblem(project(), 'm1', instNeeds('Frame134123'), DT_NAMES)).toBe("'O3' already has an element named 'Frame134123'.");
    });

    it('edge: a level name already taken in the deep model gives the clash message', () => {
        const needs = { metaclasses: ['Model'], freeNames: [{ containerId: 'm1', names: ['O3'] }], existingIds: ['O2'] } as PreflightNeeds;
        expect(preflightProblem(project(), 'm1', needs)).toBe("'Bicycle' already has an element named 'O3'.");
    });

    it('edge: it never writes (pure)', () => {
        const idl = project();
        const before = JSON.stringify(idl);
        preflightProblem(idl, 'm1', instNeeds('Frame134123'), DT_NAMES);
        preflightProblem(idl, 'm1', instNeeds(), DT_NAMES);
        expect(JSON.stringify(idl)).toBe(before);
    });
});

// ---------------------------------------------------------------- readsBack (the read-back before the group closes)

describe('readsBack (S5 combined: M0 read-back of every write, with M2 reference read-back)', () => {
    it('basic: seeded attribute slots read back as text (numbers and booleans compared as strings)', () => {
        const idl = project();
        expect(readsBack(idl, { id: 'Component', slots: { name: 'Component', start: 1, end: 1, depth: 3 } })).toBe(true);
        expect(readsBack(idl, { id: 'Component', slots: { depth: '3' } })).toBe(true);
    });

    it('edge: an attribute slot that is still empty, holds another value, or does not exist does not read back', () => {
        const idl = project();
        expect(readsBack(idl, { id: 'RocketA1XL.serialNumber', slots: { value: 's1' } })).toBe(false);
        expect(readsBack(idl, { id: 'Component', slots: { depth: 2 } })).toBe(false);
        expect(readsBack(idl, { id: 'Component', slots: { noSuchSlot: 1 } })).toBe(false);
        expect(readsBack(idl, { id: 'Pointer_S5_gone', slots: { name: 'x' } })).toBe(false);
    });

    it('basic: a reference reads back when its ids are the written ones, in order', () => {
        const idl = project();
        expect(readsBack(idl, { id: 'RacingFrame', slots: { types: ['Component'] } })).toBe(true);
        expect(readsBack(idl, { id: 'RocketA1XL.serialNumber', slots: { type: ['prim/EString'] } })).toBe(true);
    });

    it('edge: model/CLAUDE.md §9.3: falsy raw entries ([null] of an unset single-valued reference) are dropped before comparing', () => {
        const idl = project();
        (idl['RacingFrame#types'] as Record<string, unknown>).values = [null, 'Component'];
        expect(readsBack(idl, { id: 'RacingFrame', slots: { types: ['Component'] } })).toBe(true);
        (idl['RacingFrame#types'] as Record<string, unknown>).values = [null];
        expect(readsBack(idl, { id: 'RacingFrame', slots: { types: ['Component'] } })).toBe(false);
    });

    it('edge: another target, a missing or an extra id, or another order does not read back', () => {
        const idl = project();
        expect(readsBack(idl, { id: 'RacingFrame', slots: { types: ['RocketA1XL'] } })).toBe(false);
        expect(readsBack(idl, { id: 'RacingFrame', slots: { types: ['Component', 'RocketA1XL'] } })).toBe(false);
        (idl['RacingFrame#types'] as Record<string, unknown>).values = ['RocketA1XL', 'Component'];
        expect(readsBack(idl, { id: 'RacingFrame', slots: { types: ['Component', 'RocketA1XL'] } })).toBe(false);
    });
});

// ---------------------------------------------------------------- the operation lock

/** A promise with its resolve exposed. */
function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
    let resolve!: (v: T) => void;
    const promise = new Promise<T>((r) => { resolve = r; });
    return { promise, resolve };
}
const OK: ExecResult = { ok: true, created: ['x'] };
const BUSY = { ok: false, stage: 'plan', message: 'Another MLM operation is running.' };

describe('runExclusive and isExecuting (design §9.2; statement 18, lock part)', () => {
    it('basic: BUSY_MESSAGE is the text of statement 18', () => expect(BUSY_MESSAGE).toBe('Another MLM operation is running.'));

    it('basic: runs fn and returns its result; isExecuting is true only while fn runs', async () => {
        expect(isExecuting()).toBe(false);
        const d = deferred<ExecResult>();
        const seen: boolean[] = [];
        const p = runExclusive(() => { seen.push(isExecuting()); return d.promise; });
        await Promise.resolve();
        expect(isExecuting()).toBe(true);
        d.resolve(OK);
        await expect(p).resolves.toEqual(OK);
        expect(seen).toEqual([true]);
        expect(isExecuting()).toBe(false);
    });

    it('edge: statement 18: a second call while one runs resolves at once with exactly the BUSY refusal and does not call its fn; the first completes', async () => {
        const d = deferred<ExecResult>();
        const first = runExclusive(() => d.promise);
        const second = vi.fn(async (): Promise<ExecResult> => ({ ok: true, created: ['y'] }));
        const r2 = runExclusive(second);
        // "At once": r2 settles while the first is still pending.
        const raced = await Promise.race([r2, new Promise((res) => setTimeout(() => res('pending'), 200))]);
        expect(raced).toStrictEqual(BUSY);
        expect(second).not.toHaveBeenCalled();
        expect(isExecuting()).toBe(true);
        d.resolve(OK);
        await expect(first).resolves.toEqual(OK);
        expect(isExecuting()).toBe(false);
    });

    it('edge: the lock is released after a refusal result, so the next call runs', async () => {
        await runExclusive(async () => ({ ok: false, stage: 'plan', message: 'no' }));
        expect(isExecuting()).toBe(false);
        const fn = vi.fn(async (): Promise<ExecResult> => OK);
        await expect(runExclusive(fn)).resolves.toEqual(OK);
        expect(fn).toHaveBeenCalledTimes(1);
    });

    it('edge: several calls in the same tick: only the first fn runs, every other one gets BUSY', async () => {
        const d = deferred<ExecResult>();
        const fns = [vi.fn(() => d.promise), vi.fn(async () => OK), vi.fn(async () => OK), vi.fn(async () => OK)];
        const ps = fns.map((f) => runExclusive(f));
        d.resolve(OK);
        const rs = await Promise.all(ps);
        expect(rs[0]).toEqual(OK);
        expect(rs.slice(1)).toStrictEqual([BUSY, BUSY, BUSY]);
        expect(fns.map((f) => f.mock.calls.length)).toEqual([1, 0, 0, 0]);
    });
});
