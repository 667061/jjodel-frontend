/**
 * A level's potency through the unchanged edit path (slice S7, Task 22a; FR-1.2; thesis/runs/S7-M2/01-requirements.md
 * R-16, R-17, R-19, R-20, R-21; decision 0015; WF-10). The level inspector uses the existing PotencyEditor and
 * `setPotency(id, p)` unchanged (C11, answer 7), so these tests run the existing shell functions on levels (Models).
 * They are green at the base on purpose: they pin that S7 adds no new write path and does not change the bound, and
 * R-20's test records which of its two outcomes holds (printed as `R-20 OUTCOME ...`; reported to Elias).
 * The browser side (inspector, Levels row, Undo) is in scripts/smoke/mlm/s7Levels.ts.
 *
 * edits.ts reaches the store, the joiner barrel and U, which do not load in node vitest (CLAUDE.md §17); they are
 * replaced by stub modules, as in edits.test.ts. setPotency runs on a raw D-layer fragment built as edits.test.ts
 * builds one (rawStore, copied: it is not exported).
 */
import { describe, expect, it, vi } from 'vitest';
import { bc1, id, mutate } from '../../../../model/mlm/__tests__/fixtures/bc1';
import type { StoredPotency } from '../../../../model/mlm/types';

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

import * as joiner from '../../../../joiner';
import { potencyRefusal, setPotency } from '../edits';

const p = (start: number | null, end: number | null, depth: number | null): StoredPotency => ({ start, end, depth });
const m = bc1();
const O0 = id('O0');
const O1 = id('O1');
/** WF-10's text for O1 (1, 1, 3) under O0 (1, 1, 3), by analogy with FR-5.4's text for RocketA1XL. */
const WF10_O1_113 = "'O1' has potency 1-1-3, more than its type 'O0' allows (1-1-2).";

describe('potencyRefusal on levels (decision 0015, WF-10; FR-5.4 by analogy)', () => {
    it('basic: R-19 O0 (untyped) is never refused: (1, 1, 4)', () => expect(potencyRefusal(m, O0, p(1, 1, 4))).toBeNull());

    it('edge: R-19 O0 (untyped) is never refused: (5, 5, 9) and (1, 1, 0)', () => {
        expect(potencyRefusal(m, O0, p(5, 5, 9))).toBeNull();
        expect(potencyRefusal(m, O0, p(1, 1, 0))).toBeNull();
    });

    it('edge: R-19 O0 is never refused, also when its levels below would then exceed it ((1, 1, 1) under O1 (1, 1, 2))', () =>
        expect(potencyRefusal(m, O0, p(1, 1, 1))).toBeNull());

    // R-20: which outcome holds is recorded, not assumed. (a) refused with WF-10's text; (b) stored (null).
    const r20 = potencyRefusal(m, O1, p(1, 1, 3));
    const outcome = r20 === null ? 'b' : 'a';
    console.log(`R-20 OUTCOME ${outcome}: raising O1 (1, 1, 2) under O0 (1, 1, 3) to (1, 1, 3) -> ${r20 === null ? 'stored (no WF-10 refusal on Models)' : `refused: ${r20}`}`);

    it(`basic: R-20 raising O1 above its type's bound: outcome (${outcome}) holds cleanly (a = WF-10's exact text, b = stored)`, () => {
        if (outcome === 'a') expect(r20).toBe(WF10_O1_113);
        else expect(r20).toBeNull();
    });

    it(`edge: R-21 (outcome ${outcome}) lowering O1 within the bound to (1, 1, 1) and to (1, 1, 0) is not refused`, () => {
        expect(potencyRefusal(m, O1, p(1, 1, 1))).toBeNull();
        expect(potencyRefusal(m, O1, p(1, 1, 0))).toBeNull();
    });

    it(`edge: R-21 (outcome ${outcome}) raising O1 back from (1, 1, 1) to (1, 1, 2) is not refused`, () =>
        expect(potencyRefusal(mutate(m, (els) => els.set(O1, { ...els.get(O1), pot: p(1, 1, 1) })), O1, p(1, 1, 2))).toBeNull());

    it('edge: R-17 a partial triple on a level is not refused (WF-9 reports it; NFR-2)', () => expect(potencyRefusal(m, O1, p(1, null, null))).toBeNull());

    it('edge: R-17 clearing a level (all three empty) is not refused', () => expect(potencyRefusal(m, O1, p(null, null, null))).toBeNull());
});

/**
 * A raw D-layer fragment for setPotency (as edits.test.ts builds one): the deep model `deep` with O0 (level 0, no
 * potency, as a new MLM project has it, FR-1.1) and O1 (level 1, typed by O0, (1, 1, 2)).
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
    obj('O0', 'Model', 'deep', { name: ['O0'], level: [0], start: [], end: [], depth: [], types: [], elements: [] });
    obj('O1', 'Model', 'deep', { name: ['O1'], level: [1], start: [1], end: [1], depth: [2], types: ['O0'], elements: [] });
    return idl;
}

describe('setPotency on a level (R-16: the only write is setPotency, unchanged; R-14, R-17, R-19)', () => {
    const j = joiner as unknown as Record<string, any>;
    let idl: Record<string, any> = {};
    const writes: Array<[string, string, unknown]> = [];
    const proxyOf = (oid: string) => new Proxy({}, {
        get: (_t, k) => {
            if (typeof k !== 'string' || !k.startsWith('$')) return undefined;
            const slot = k.slice(1);
            const rec = idl[`${oid}#${slot}`];
            if (!rec) return undefined;
            return { set value(v: unknown) { writes.push([oid, slot, v]); rec.values = v === null || v === undefined ? [] : [v]; } };
        },
    });
    const setup = () => {
        idl = rawStore();
        writes.length = 0;
        j.store.getState = () => ({ idlookup: idl });
        j.LPointerTargetable.fromPointer = (oid: string) => proxyOf(oid);
    };

    it('basic: R-14 O0 with no potency set to (1, 1, 3) -> null (stored), and exactly its three potency slots are written', () => {
        setup();
        expect(setPotency('O0', p(1, 1, 3))).toBeNull();
        expect(writes).toEqual([['O0', 'start', 1], ['O0', 'end', 1], ['O0', 'depth', 3]]);
    });

    it('edge: R-16 setting a level\'s potency writes nothing but that level\'s start, end and depth', () => {
        setup();
        setPotency('O1', p(1, 1, 1));
        expect(writes.length).toBe(3);
        expect(writes.every(([oid, slot]) => oid === 'O1' && ['start', 'end', 'depth'].includes(slot))).toBe(true);
    });

    it('edge: R-19 O0 (untyped) is free: (9, 9, 9) -> null, written', () => {
        setup();
        expect(setPotency('O0', p(9, 9, 9))).toBeNull();
        expect(writes.length).toBe(3);
    });

    it('edge: R-17 a partial triple on O0 is stored, not blocked: (1, -, -) -> null, start written as 1', () => {
        setup();
        expect(setPotency('O0', p(1, null, null))).toBeNull();
        expect(writes.length).toBe(3);
        expect(writes[0]).toEqual(['O0', 'start', 1]);
    });

    it('edge: R-17 all three empty on O1 is stored: -> null, the three slots written', () => {
        setup();
        expect(setPotency('O1', p(null, null, null))).toBeNull();
        expect(writes.length).toBe(3);
    });
});
