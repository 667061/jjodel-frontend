/**
 * Pure parts of the S5 edits (thesis plan Task 18; design 02-design.md §9.3; requirements 01-requirements.md
 * statements 22b and 35a at the unit level). The store-touching behaviour is checked in the browser by
 * scripts/smoke/mlm/s5Instantiate.ts (task18).
 *
 * edits.ts reaches the store, the joiner barrel and U, which do not load in node vitest (CLAUDE.md §17). Every
 * runtime import it may have outside the pure MLM core is replaced by a stub module (coordinator answer 7); the two
 * pure functions under test must not call any of them. planTopClabject runs on the bc1() fixture (answer 9).
 */
import { describe, expect, it, vi } from 'vitest';
import { bc1, id } from '../../../../model/mlm/__tests__/fixtures/bc1';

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

import * as Umod from '../../../../common/U';
import * as joiner from '../../../../joiner';
import { literalsProblem, planTopClabject, potencyRefusal, setPotency } from '../edits';
import { BUSY_MESSAGE, runExclusive } from '../executor';
import { mutate } from '../../../../model/mlm/__tests__/fixtures/bc1';

const m = bc1();

describe('planTopClabject (design §9.3; statements 22, 22b)', () => {
    it('basic: null for a new name on a level', () => expect(planTopClabject(m, { levelId: id('O0'), name: 'Frame' })).toBeNull());

    it('edge: statement 22b: an empty name is refused', () =>
        expect(planTopClabject(m, { levelId: id('O0'), name: '' })).toMatchObject({ ok: false, message: 'A new clabject needs a name (R-INST-2)' }));

    it('edge: statement 22b: a name already used in the level is refused, naming the level', () =>
        expect(planTopClabject(m, { levelId: id('O0'), name: 'Bicycle' })).toMatchObject({ ok: false, message: "'O0' already has an element named 'Bicycle' (R-INST-2)" }));

    it('edge: the same name on another level is not a clash (C10: "a name already used in the level")', () =>
        expect(planTopClabject(m, { levelId: id('O1'), name: 'Bicycle' })).toBeNull());

    it('edge: an id that is no element is not a level', () =>
        expect(planTopClabject(m, { levelId: 'Pointer_S5_nope', name: 'X' })).toMatchObject({ ok: false, message: "'Pointer_S5_nope' is not a level (R-INST-2)" }));

    it('edge: a clabject id is not a level', () => {
        const r = planTopClabject(m, { levelId: id('O0/Bicycle'), name: 'X' });
        expect(r).toMatchObject({ ok: false });
        expect(r?.message).toMatch(/^'.+' is not a level \(R-INST-2\)$/);
    });

    it('edge: it never writes (pure)', () => {
        const before = JSON.stringify([...m.elements]);
        planTopClabject(m, { levelId: id('O0'), name: 'Bicycle' });
        planTopClabject(m, { levelId: id('O0'), name: 'New' });
        expect(JSON.stringify([...m.elements])).toBe(before);
    });
});

describe('literalsProblem (design §9.3; statements 32, 35, 35a)', () => {
    it('basic: null for the BC1 literals and for the four of statement 35', () => {
        expect(literalsProblem('FrameMaterial', ['steel', 'aluminum', 'carbon'])).toBeNull();
        expect(literalsProblem('FrameMaterial', ['steel', 'aluminum', 'carbon', 'titanium'])).toBeNull();
    });

    it('edge: no literal', () => expect(literalsProblem('FrameMaterial', [])).toBe("Enumeration 'FrameMaterial' needs at least one literal (R-FEAT-2)"));

    it('edge: statement 35a: an empty literal', () => expect(literalsProblem('FrameMaterial', ['steel', ''])).toBe("Enumeration 'FrameMaterial' has an empty literal (R-FEAT-2)"));

    it('edge: statement 35a: a duplicate literal, named', () =>
        expect(literalsProblem('FrameMaterial', ['steel', 'carbon', 'steel'])).toBe("Enumeration 'FrameMaterial' has the literal 'steel' twice (R-FEAT-2)"));

    it('edge: statement 35a: a literal made only of spaces is one planAddEnumeration refuses, so it is a problem too', () =>
        expect(literalsProblem('FrameMaterial', ['steel', '  '])).not.toBeNull());
});

// ---------------------------------------------------------------- the potency bound (S6 Task 21; decision 0015 point 2; FR-5.4)

const p = (start: number | null, end: number | null, depth: number | null) => ({ start, end, depth });
const ROCKET = id('O2/RocketA1XL');
const WF10_ROCKET_112 = "'RocketA1XL' has potency 1-1-2, more than its type 'RacingFrame' allows (1-1-1).";

describe('potencyRefusal (architecture §5.3, amendment of 2026-12-07; FR-5.4 [UT])', () => {
    it('basic: FR-5.4: RocketA1XL (1, 1, 2) under RacingFrame (1, 1, 2) is refused with WF-10\'s text', () =>
        expect(potencyRefusal(m, ROCKET, p(1, 1, 2))).toBe(WF10_ROCKET_112));

    it('basic: FR-5.4: lowering to (1, 1, 0) ends the line and is allowed', () => expect(potencyRefusal(m, ROCKET, p(1, 1, 0))).toBeNull());

    it('basic: FR-5.4: raising back to the bound (1, 1, 1) is allowed', () =>
        expect(potencyRefusal(mutate(m, (els) => els.set(ROCKET, { ...els.get(ROCKET), pot: p(1, 1, 0) })), ROCKET, p(1, 1, 1))).toBeNull());

    it('edge: an untyped clabject is free (Bicycle (5, 5, 9))', () => expect(potencyRefusal(m, id('O0/Bicycle'), p(5, 5, 9))).toBeNull());

    it('edge: FR-5.1: a WF-9 triple (RacingBike (2, 1, 1)) is not refused: WF-10 skips WF-9\'s case', () =>
        expect(potencyRefusal(m, id('O1/RacingBike'), p(2, 1, 1))).toBeNull());

    it('edge: a WF-10 record on another element does not refuse: lowering RacingFrame to (1, 1, 1) makes RocketA1XL exceed it, and is allowed', () =>
        expect(potencyRefusal(m, id('O1/RacingFrame'), p(1, 1, 1))).toBeNull());

    it('edge: a typed field is bounded too: RocketA1XL.serialNumber (1, 1, 1) -> (1, 1, 3) under RacingFrame.serialNumber (1, 1, 2) is refused', () =>
        expect(potencyRefusal(m, id('O2/RocketA1XL/serialNumber'), p(1, 1, 3))).toMatch(/^'RocketA1XL\.serialNumber' has potency 1-1-3, more than its type 'RacingFrame\.serialNumber' allows/));

    it('edge: an id not in the deep model -> null (nothing to bound)', () => expect(potencyRefusal(m, 'Pointer_S6_nope', p(1, 1, 2))).toBeNull());

    it('edge: it never writes (pure)', () => {
        const before = JSON.stringify([...m.elements]);
        potencyRefusal(m, ROCKET, p(1, 1, 2));
        potencyRefusal(m, ROCKET, p(1, 1, 0));
        expect(JSON.stringify([...m.elements])).toBe(before);
    });
});

/**
 * A raw D-layer fragment for setPotency (as deepModelReader.test.ts builds one): the deep model `deep` with O0
 * (level 0) holding T (1, 1, 2), and O1 (level 1, typed by O0) holding x (1, 1, 1) typed by T. Slots are DValues
 * whose instanceof is a feature record named after the slot; a contained object's father is its container's slot.
 */
function rawStore(): Record<string, any> {
    const idl: Record<string, any> = {};
    const put = (r: Record<string, any>) => { idl[r.id] = r; return r.id as string; };
    put({ id: 'deep', className: 'DModel', name: 'Bicycle', isMetamodel: false, objects: [] });
    for (const c of ['Model', 'Clabject', 'Attribute']) put({ id: `cls/${c}`, className: 'DClass', name: c });
    for (const f of ['name', 'level', 'start', 'end', 'depth', 'types', 'elements', 'features', 'isAbstract', 'isMultiType']) put({ id: `feat/${f}`, className: 'DAttribute', name: f });
    const obj = (oid: string, cls: string, father: string, slots: Record<string, unknown[]>) => {
        const features = Object.keys(slots).map((s) => put({ id: `${oid}#${s}`, className: 'DValue', father: oid, instanceof: `feat/${s}`, values: [...slots[s]] }));
        put({ id: oid, className: 'DObject', name: oid, father, instanceof: `cls/${cls}`, features });
        if (idl[father].className === 'DModel') idl[father].objects.push(oid); else idl[father].values.push(oid);
    };
    obj('O0', 'Model', 'deep', { name: ['O0'], level: [0], start: [1], end: [1], depth: [3], types: [], elements: [] });
    obj('O1', 'Model', 'deep', { name: ['O1'], level: [1], start: [1], end: [1], depth: [2], types: ['O0'], elements: [] });
    obj('T', 'Clabject', 'O0#elements', { name: ['T'], start: [1], end: [1], depth: [2], types: [], features: [], isAbstract: [false], isMultiType: [false] });
    obj('x', 'Clabject', 'O1#elements', { name: ['x'], start: [1], end: [1], depth: [1], types: ['T'], features: [], isAbstract: [false], isMultiType: [false] });
    return idl;
}

describe('setPotency with the bound (architecture §5.3, amendment of 2026-12-07)', () => {
    const j = joiner as unknown as Record<string, any>;
    let idl: Record<string, any> = {};
    const writes: Array<[string, string, unknown]> = [];
    /** The L-proxy of a DObject: `$slot.value = v` writes the raw DValue and is recorded. */
    const proxyOf = (oid: string) => new Proxy({}, {
        get: (_t, k) => {
            if (typeof k !== 'string' || !k.startsWith('$')) return undefined;
            const slot = k.slice(1);
            const rec = idl[`${oid}#${slot}`];
            if (!rec) return undefined;
            return { set value(v: unknown) { writes.push([oid, slot, v]); rec.values = [v]; } };
        },
    });
    const setup = () => {
        idl = rawStore();
        writes.length = 0;
        j.store.getState = () => ({ idlookup: idl });
        j.LPointerTargetable.fromPointer = (oid: string) => proxyOf(oid);
    };

    it('basic: FR-5.4: above the bound -> WF-10\'s text, nothing written', () => {
        setup();
        expect(setPotency('x', p(1, 1, 2))).toBe("'x' has potency 1-1-2, more than its type 'T' allows (1-1-1).");
        expect(writes).toEqual([]);
    });

    it('basic: FR-5.4: lowering to (1, 1, 0) -> null, and the three slots are written', () => {
        setup();
        expect(setPotency('x', p(1, 1, 0))).toBeNull();
        expect(writes).toEqual([['x', 'start', 1], ['x', 'end', 1], ['x', 'depth', 0]]);
    });

    it('edge: an untyped element is free: T (4, 4, 9) -> null, written', () => {
        setup();
        expect(setPotency('T', p(4, 4, 9))).toBeNull();
        expect(writes.length).toBe(3);
    });

    it('edge: FR-5.1: a WF-9 triple on a typed element is stored: x (2, 1, 1) -> null, written', () => {
        setup();
        expect(setPotency('x', p(2, 1, 1))).toBeNull();
        expect(writes.length).toBe(3);
    });

    it('edge: an id that is no element -> a message, nothing written (null means stored)', () => {
        setup();
        expect(setPotency('nope', p(1, 1, 0))).toEqual(expect.any(String));
        expect(writes).toEqual([]);
    });

    it('edge: while another MLM operation runs -> the busy message, nothing written', async () => {
        setup();
        const alert = vi.fn();
        (Umod.U as unknown as Record<string, unknown>).alert = alert;
        let release: () => void = () => {};
        const op = runExclusive(() => new Promise((r) => { release = () => r({ ok: true, created: [] }); }));
        expect(setPotency('x', p(1, 1, 0))).toBe(BUSY_MESSAGE);
        expect(writes).toEqual([]);
        expect(alert).toHaveBeenCalledWith('w', BUSY_MESSAGE);
        release();
        await op;
    });
});
