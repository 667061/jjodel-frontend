/**
 * Level-band layout and placement, the pure module (slice S7, Task 23; FR-9.4; thesis/runs/S7-M2/01-requirements.md
 * R-22 to R-24, R-28, R-29 and the helpers of design 02-design.md §4.1). The canvas side (first open, toolbar Auto
 * layout, Instantiate placement, Undo, persistence) is checked in the browser by scripts/smoke/mlm/s7Layout.ts.
 *
 * Geometry (coordinator answer 7): every node is a top-level React Flow node in absolute flow coordinates; a level
 * (Model) node and its clabjects are separate nodes joined by `elements` edges, not nested. "Below" is strict and uses
 * heights (answer 13 of 01): the top y of every level-k node is greater than the bottom (y + height) of every
 * level-(k-1) node. "First" means the smallest x of its level's nodes.
 *
 * Test data (answers 8, 9): BC1 as requirements §1.1 (the bc1() fixture: 4 Models, 8 clabjects, FrameMaterial owned by
 * O0), with made-up sizes that differ per node, so that no check passes only because all nodes are the same size. The
 * edges are derived from the fixture: `types` (instance -> type) and the level membership (level -> member, the
 * `elements` edges, shaped as jjomTransformers.ts:606-618 shapes an M1 reference edge: label and data.referenceName).
 *
 * The module under test is pure (design §4.1) and needs no stub; elkjs loads in node (measured 2026-12-10 with
 * `elkjs/lib/elk.bundled.js`, see 03-tests.md §5).
 */
import { describe, expect, it } from 'vitest';
import { bc1, id, scaleModel } from '../../../../model/mlm/__tests__/fixtures/bc1';
import { buildIndex } from '../../../../model/mlm/deepIndex';
import type { DeepModel } from '../../../../model/mlm/types';
import {
    BAND_DEFAULT_SIZE, BAND_ROW_GAP, arrangeRows, bandLevelOf, existingPlacements, isElementsEdge, layoutLevelBands, nodeSize,
    placeNewNode, toBandEdges, toBandNodes,
    type BandEdge, type BandNode, type PlacedNode,
} from '../levelBands';

// ---------------------------------------------------------------- test data

/** Made-up sizes (answer 8): level nodes, clabjects and the enumeration all differ. */
const SIZE: Readonly<Record<string, { width: number; height: number }>> = {
    O0: { width: 200, height: 56 }, O1: { width: 160, height: 48 }, O2: { width: 260, height: 70 }, O3: { width: 140, height: 44 },
    'O0/Bicycle': { width: 210, height: 150 }, 'O0/Component': { width: 190, height: 120 },
    'O1/RacingBike': { width: 230, height: 140 }, 'O1/RacingFrame': { width: 250, height: 220 },
    'O2/ChallengerA2XL': { width: 240, height: 130 }, 'O2/RocketA1XL': { width: 270, height: 235 },
    'O3/Bike134123': { width: 170, height: 60 }, 'O3/Frame134123': { width: 205, height: 90 },
    // The tallest node of O0's row, so that a layout that leaves it out of R-22's criterion is caught (R-24).
    'enum/FrameMaterial': { width: 180, height: 260 },
};

/** The level of a node, computed here from the fixture (not with bandLevelOf, which is tested on its own). */
function levelsOf(m: DeepModel): Map<string, number> {
    const out = new Map<string, number>();
    for (const e of m.elements.values()) {
        if (e.cls === 'Model') out.set(e.id, e.level ?? -1);
    }
    for (const e of m.elements.values()) {
        if (e.cls === 'Clabject') out.set(e.id, out.get(e.container as string) ?? -1);
        if (e.cls === 'Model') for (const en of e.ownedEnumerations) out.set(en, e.level ?? -1);
    }
    return out;
}

/** BandNodes of a deep model: every Model, clabject and owned enumeration, with SIZE or a size that varies by index. */
function bandNodes(m: DeepModel, size: (eid: string, i: number) => { width: number; height: number } = (eid, i) => SIZE[eid] ?? { width: 150 + (i * 37) % 120, height: 50 + (i * 53) % 140 }): BandNode[] {
    const lv = levelsOf(m);
    return [...lv.keys()].map((eid, i) => ({ id: eid, level: lv.get(eid)!, ...size(eid, i), isLevel: m.elements.get(eid)?.cls === 'Model' }));
}

type RawEdge = { id: string; source: string; target: string; label: string; data: { referenceName: string; referenceId: string } };
/** The canvas edges of a deep model: `types` (instance -> type) and `elements` (level -> member clabject). */
function rawEdges(m: DeepModel): RawEdge[] {
    const out: RawEdge[] = [];
    const e = (source: string, target: string, name: string) => out.push({ id: `${name}:${source}->${target}`, source, target, label: name, data: { referenceName: name, referenceId: `ref/${name}` } });
    for (const x of m.elements.values()) {
        if (x.cls === 'Model' || x.cls === 'Clabject') for (const t of x.types) e(x.id, t, 'types');
        if (x.cls === 'Model') for (const c of x.elements) e(x.id, c, 'elements');
    }
    return out;
}
/** The edges ELK should see for BC1: the `types` edges only. */
const typeEdges = (m: DeepModel): BandEdge[] => rawEdges(m).filter((x) => x.label === 'types').map((x) => ({ source: x.source, target: x.target }));

type Box = { id: string; level: number; isLevel: boolean; x: number; y: number; w: number; h: number };
function boxes(nodes: readonly BandNode[], pos: ReadonlyMap<string, { x: number; y: number }>): Box[] {
    return nodes.map((n) => {
        const p = pos.get(n.id);
        if (!p) throw new Error(`no position for ${n.id}`);
        return { id: n.id, level: n.level, isLevel: n.isLevel, x: p.x, y: p.y, w: n.width, h: n.height };
    });
}
const ofLevel = (bs: Box[], k: number) => bs.filter((b) => b.level === k);
const maxLevel = (bs: Box[]) => Math.max(...bs.map((b) => b.level));

/** R-22: for k = 1..max, min top of level k > max bottom of level k-1. Returns the violations. */
function belowViolations(bs: Box[]): string[] {
    const out: string[] = [];
    for (let k = 1; k <= maxLevel(bs); k++) {
        const prev = ofLevel(bs, k - 1), cur = ofLevel(bs, k);
        if (!prev.length || !cur.length) continue;
        const bottom = Math.max(...prev.map((b) => b.y + b.h));
        const top = Math.min(...cur.map((b) => b.y));
        if (!(top > bottom)) out.push(`level ${k} top ${top} <= level ${k - 1} bottom ${bottom}`);
    }
    return out;
}
/** R-23: for each level k with a level node, its x equals the smallest x of level k. Returns the violations. */
function firstViolations(bs: Box[]): string[] {
    const out: string[] = [];
    for (let k = 0; k <= maxLevel(bs); k++) {
        const row = ofLevel(bs, k);
        const lv = row.find((b) => b.isLevel);
        if (!lv) continue;
        const minX = Math.min(...row.map((b) => b.x));
        if (lv.x !== minX) out.push(`level ${k}: ${lv.id} x ${lv.x} != min x ${minX}`);
    }
    return out;
}
const overlaps = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const m = bc1();
const ix = buildIndex(m);
const NODES = bandNodes(m);

// ---------------------------------------------------------------- the criterion helpers themselves (controls)

describe('controls: the criterion helpers reject wrong layouts (P12, so that the layout checks cannot pass vacuously)', () => {
    const ok: Box[] = [
        { id: 'A', level: 0, isLevel: true, x: 0, y: 0, w: 100, h: 50 }, { id: 'a', level: 0, isLevel: false, x: 140, y: 0, w: 100, h: 80 },
        { id: 'B', level: 1, isLevel: true, x: 0, y: 140, w: 100, h: 50 },
    ];
    it('edge: a layout that holds passes both helpers', () => {
        expect(belowViolations(ok)).toEqual([]);
        expect(firstViolations(ok)).toEqual([]);
    });
    it('edge: a level-1 node whose top touches the bottom of a level-0 node (equal, not greater) is a violation', () =>
        expect(belowViolations(ok.map((b) => (b.id === 'B' ? { ...b, y: 80 } : b)))).toHaveLength(1));
    it('edge: a level node that is not the leftmost of its row is a violation', () =>
        expect(firstViolations(ok.map((b) => (b.id === 'a' ? { ...b, x: -10 } : b)))).toHaveLength(1));
});

// ---------------------------------------------------------------- layoutLevelBands (R-22 to R-24)

describe('layoutLevelBands on BC1 (R-22 to R-24; ELK layered DOWN, partitioned by level, then arrangeRows)', () => {
    it('basic: every one of the 13 nodes gets a position (4 Models, 8 clabjects, FrameMaterial)', async () => {
        expect(NODES).toHaveLength(13);
        const pos = await layoutLevelBands(NODES, typeEdges(m));
        expect(NODES.every((n) => pos.has(n.id))).toBe(true);
    });

    it('basic: R-22 for k = 1..3 the top y of every level-k node is greater than the bottom of every level-(k-1) node', async () => {
        const bs = boxes(NODES, await layoutLevelBands(NODES, typeEdges(m)));
        expect(belowViolations(bs)).toEqual([]);
    });

    it('basic: R-23 for k = 0..3 the x of level node Ok equals the smallest x among level k\'s nodes', async () => {
        const bs = boxes(NODES, await layoutLevelBands(NODES, typeEdges(m)));
        expect(firstViolations(bs)).toEqual([]);
    });

    it('basic: R-24 FrameMaterial (owned by O0) lies in O0\'s row: right of O0, above every level-1 node, and counted in R-22', async () => {
        const bs = boxes(NODES, await layoutLevelBands(NODES, typeEdges(m)));
        const fm = bs.find((b) => b.id === 'enum/FrameMaterial')!;
        const o0 = bs.find((b) => b.id === 'O0')!;
        const level1Top = Math.min(...ofLevel(bs, 1).map((b) => b.y));
        const row0Top = Math.min(...ofLevel(bs, 0).filter((b) => b.id !== fm.id).map((b) => b.y));
        expect(fm.x).toBeGreaterThan(o0.x);
        expect(fm.y).toBeGreaterThanOrEqual(row0Top);
        expect(fm.y + fm.h).toBeLessThan(level1Top);
    });

    it('edge: R-22/R-23 hold when the canvas edges, `elements` included, go through toBandEdges first (as hostHooks.layout does)', async () => {
        const raw = rawEdges(m);
        expect(raw.some((e) => e.label === 'elements')).toBe(true);
        const bs = boxes(NODES, await layoutLevelBands(NODES, toBandEdges(raw, new Set(NODES.map((n) => n.id)))));
        expect([...belowViolations(bs), ...firstViolations(bs)]).toEqual([]);
    });

    it('edge: R-22/R-23 hold with no edges at all (the partition alone orders the rows)', async () => {
        const bs = boxes(NODES, await layoutLevelBands(NODES, []));
        expect([...belowViolations(bs), ...firstViolations(bs)]).toEqual([]);
    });

    it('edge: R-22/R-23 hold when the level nodes are listed last (input order does not decide the rows)', async () => {
        const reordered = [...NODES.filter((n) => !n.isLevel), ...NODES.filter((n) => n.isLevel).reverse()];
        const bs = boxes(reordered, await layoutLevelBands(reordered, typeEdges(m)));
        expect([...belowViolations(bs), ...firstViolations(bs)]).toEqual([]);
    });

    it('edge: R-22/R-23 hold for levels with no clabject (bc1 clabjectsUpTo 1: O2 and O3 hold only their level node)', async () => {
        const small = bc1({ clabjectsUpTo: 1 });
        const nodes = bandNodes(small);
        const bs = boxes(nodes, await layoutLevelBands(nodes, typeEdges(small)));
        expect(ofLevel(bs, 3)).toHaveLength(1);
        expect([...belowViolations(bs), ...firstViolations(bs)]).toEqual([]);
    });

    it('edge: R-22 nodes of one row do not overlap each other', async () => {
        const bs = boxes(NODES, await layoutLevelBands(NODES, typeEdges(m)));
        const hits: string[] = [];
        for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) if (overlaps(bs[i], bs[j])) hits.push(`${bs[i].id} x ${bs[j].id}`);
        expect(hits).toEqual([]);
    });

    it('edge: positions are whole pixels (design §4.1)', async () => {
        const pos = await layoutLevelBands(NODES, typeEdges(m));
        expect([...pos.values()].every((p) => Number.isInteger(p.x) && Number.isInteger(p.y))).toBe(true);
    });

    it('edge: the inputs are not changed', async () => {
        const n = structuredClone(NODES), e = typeEdges(m), e0 = structuredClone(e);
        await layoutLevelBands(n, e);
        expect(n).toEqual(NODES);
        expect(e).toEqual(e0);
    });

    it('edge: a node with no level (level -1) does not break the rows of levels 0..3', async () => {
        const nodes = [...NODES, { id: 'stray', level: -1, width: 120, height: 40, isLevel: false }];
        const pos = await layoutLevelBands(nodes, typeEdges(m));
        const bs = boxes(NODES, pos);
        expect([...belowViolations(bs), ...firstViolations(bs)]).toEqual([]);
    });

    it('scale: R-22/R-23 hold on the NFR-6 scale model with 60 clabjects (64 nodes, sizes varying by index)', async () => {
        const big = scaleModel(60);
        const nodes = bandNodes(big);
        expect(nodes.length).toBeGreaterThanOrEqual(64);
        const bs = boxes(nodes, await layoutLevelBands(nodes, typeEdges(big)));
        expect([...belowViolations(bs), ...firstViolations(bs)]).toEqual([]);
    });
});

// ---------------------------------------------------------------- arrangeRows (fallback on a synthetic ELK result)

describe('arrangeRows on a synthetic ELK result (design §4.1: each level node first in its row and top-aligned, rows strictly below)', () => {
    // Rows overlap vertically and every level node sits right of its clabjects: what arrangeRows has to repair.
    const nodes: BandNode[] = [
        { id: 'L0', level: 0, width: 120, height: 40, isLevel: true }, { id: 'a', level: 0, width: 200, height: 160, isLevel: false },
        { id: 'L1', level: 1, width: 100, height: 40, isLevel: true }, { id: 'b', level: 1, width: 150, height: 90, isLevel: false },
        { id: 'c', level: 1, width: 130, height: 120, isLevel: false },
        { id: 'L2', level: 2, width: 140, height: 50, isLevel: true },
    ];
    const elk = new Map<string, { x: number; y: number }>([
        ['L0', { x: 400, y: 30 }], ['a', { x: 0, y: 0 }],
        ['L1', { x: 600, y: 120 }], ['b', { x: 0, y: 100 }], ['c', { x: 250, y: 140 }],
        ['L2', { x: 50, y: 200 }],
    ]);

    it('basic: R-22 every row strictly below the previous one, by at least BAND_ROW_GAP', () => {
        const bs = boxes(nodes, arrangeRows(nodes, elk));
        expect(belowViolations(bs)).toEqual([]);
        for (let k = 1; k <= 2; k++) {
            const gap = Math.min(...ofLevel(bs, k).map((b) => b.y)) - Math.max(...ofLevel(bs, k - 1).map((b) => b.y + b.h));
            expect(gap).toBeGreaterThanOrEqual(BAND_ROW_GAP);
        }
    });

    it('basic: R-23 each level node is first (smallest x) in its row', () =>
        expect(firstViolations(boxes(nodes, arrangeRows(nodes, elk)))).toEqual([]));

    it('edge: each level node is top-aligned with its row (its y is the row\'s smallest y)', () => {
        const bs = boxes(nodes, arrangeRows(nodes, elk));
        for (const k of [0, 1, 2]) {
            const row = ofLevel(bs, k);
            expect(row.find((b) => b.isLevel)!.y).toBe(Math.min(...row.map((b) => b.y)));
        }
    });

    it('edge: no two nodes of a row overlap after the level node is moved to the front', () => {
        const bs = boxes(nodes, arrangeRows(nodes, elk));
        for (const k of [0, 1]) {
            const row = ofLevel(bs, k);
            for (let i = 0; i < row.length; i++) for (let j = i + 1; j < row.length; j++) expect(overlaps(row[i], row[j])).toBe(false);
        }
    });

    it('edge: the ELK positions are not changed (a new map is returned)', () => {
        const before = JSON.stringify([...elk]);
        arrangeRows(nodes, elk);
        expect(JSON.stringify([...elk])).toBe(before);
    });
});

// ---------------------------------------------------------------- placeNewNode (R-28, R-29)

describe('placeNewNode (R-28, R-29; C4: end of the level\'s row, no overlap, nothing else moves)', () => {
    const P = (x: number, y: number, level: number, width: number, height?: number): PlacedNode => (height === undefined ? { x, y, level, width } : { x, y, level, width, height });
    /** A BC1-like canvas: rows at y 0, 300, 600, 900 with nodes of different sizes. */
    const canvas = (): Map<string, PlacedNode> => new Map([
        ['O0', P(0, 0, 0, 200, 56)], ['Bicycle', P(240, 0, 0, 210, 150)], ['Component', P(490, 0, 0, 190, 120)],
        ['O1', P(0, 300, 1, 160, 48)], ['RacingBike', P(200, 300, 1, 230, 140)], ['RacingFrame', P(470, 300, 1, 250, 220)],
        ['O2', P(0, 600, 2, 260, 70)], ['ChallengerA2XL', P(300, 600, 2, 240, 130)], ['RocketA1XL', P(580, 600, 2, 270, 235)],
        ['O3', P(0, 900, 3, 140, 44)], ['Bike134123', P(180, 900, 3, 170, 60)], ['Frame134123', P(390, 905, 3, 205, 90)],
    ]);
    const SIZE_NEW = { width: 205, height: 90 };
    const row = (ex: Map<string, PlacedNode>, k: number) => [...ex.values()].filter((n) => n.level === k);

    it('basic: R-28 x is greater than the right edge of the rightmost level-3 node (390 + 205 = 595)', () =>
        expect(placeNewNode(canvas(), 3, SIZE_NEW).x).toBeGreaterThan(595));

    it('basic: R-28 the top y lies within [min top y, max bottom] of level 3\'s existing nodes ([900, 995])', () => {
        const p = placeNewNode(canvas(), 3, SIZE_NEW);
        expect(p.y).toBeGreaterThanOrEqual(900);
        expect(p.y).toBeLessThanOrEqual(995);
    });

    it('basic: R-28 (C4) the new node overlaps no existing node on the whole canvas', () => {
        const ex = canvas();
        const p = placeNewNode(ex, 3, SIZE_NEW);
        const me = { x: p.x, y: p.y, w: SIZE_NEW.width, h: SIZE_NEW.height };
        expect([...ex.entries()].filter(([, n]) => overlaps(me, { x: n.x, y: n.y, w: n.width, h: n.height ?? 0 })).map(([k]) => k)).toEqual([]);
    });

    it('edge: R-28 "rightmost" is by right edge, not by x: a wide node starting further left ends further right (x 300, width 500 -> 800)', () => {
        const ex = canvas();
        ex.set('Wide', P(300, 920, 3, 500, 40));
        expect(placeNewNode(ex, 3, SIZE_NEW).x).toBeGreaterThan(800);
    });

    it('edge: R-28 on level 1 (a middle row): right of RacingFrame (470 + 250 = 720), top within [300, 520]', () => {
        const p = placeNewNode(canvas(), 1, { width: 120, height: 60 });
        expect(p.x).toBeGreaterThan(720);
        expect(p.y).toBeGreaterThanOrEqual(300);
        expect(p.y).toBeLessThanOrEqual(520);
    });

    it('edge: R-28 (C4) a tall node of another level that reaches into row 3 right of its end is not overlapped', () => {
        const ex = canvas();
        ex.set('Tall', P(620, 700, 2, 200, 400)); // spans y 700..1100, x 620..820, right of row 3's end (595)
        const p = placeNewNode(ex, 3, SIZE_NEW);
        const me = { x: p.x, y: p.y, w: SIZE_NEW.width, h: SIZE_NEW.height };
        expect(overlaps(me, { x: 620, y: 700, w: 200, h: 400 })).toBe(false);
        expect(p.x).toBeGreaterThan(595);
        expect(p.y).toBeGreaterThanOrEqual(900);
        expect(p.y).toBeLessThanOrEqual(995);
    });

    it('edge: R-28 (C6) existing nodes without height: x is still right of the rightmost level-3 node, and the result is finite', () => {
        const ex = new Map([...canvas()].map(([k, n]) => [k, P(n.x, n.y, n.level, n.width)]));
        const p = placeNewNode(ex, 3, SIZE_NEW);
        expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
        expect(p.x).toBeGreaterThan(595);
    });

    it('basic: R-29 a level with no node (level 4): a new row below the lowest existing node (bottom 995), at the smallest existing x (0)', () => {
        const p = placeNewNode(canvas(), 4, SIZE_NEW);
        expect(p.y).toBeGreaterThan(995);
        expect(p.x).toBe(0);
    });

    it('edge: R-29 the lowest node is found by its bottom, not its top: a tall level-2 node reaching y 1200 lies lowest', () => {
        const ex = canvas();
        ex.set('Tall', P(900, 650, 2, 100, 550)); // bottom 1200
        expect(placeNewNode(ex, 4, SIZE_NEW).y).toBeGreaterThan(1200);
    });

    it('edge: R-29 the smallest x is over all nodes, also when it is not a level node and is negative', () => {
        const ex = canvas();
        ex.set('Left', P(-150, 300, 1, 100, 40));
        expect(placeNewNode(ex, 4, SIZE_NEW).x).toBe(-150);
    });

    it('edge: R-29 a middle level with no node (a gap: level 1 empty, levels 0 and 2 used): a new row below the lowest node', () => {
        const ex = new Map([...canvas()].filter(([, n]) => n.level !== 1 && n.level !== 3));
        const p = placeNewNode(ex, 1, SIZE_NEW);
        expect(p.y).toBeGreaterThan(Math.max(...row(ex, 2).map((n) => n.y + (n.height ?? 0))));
        expect(p.x).toBe(0);
    });

    it('edge: no existing node at all: a finite position, no throw', () => {
        const p = placeNewNode(new Map(), 0, SIZE_NEW);
        expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
    });

    it('edge: R-31 (C4) placement never moves other nodes: the existing map is not changed', () => {
        const ex = canvas();
        const before = JSON.stringify([...ex]);
        placeNewNode(ex, 3, SIZE_NEW);
        placeNewNode(ex, 4, SIZE_NEW);
        expect(JSON.stringify([...ex])).toBe(before);
    });

    it('scale: R-28 on a row of 200 nodes the new node is right of the last one and overlaps none', () => {
        const ex = new Map<string, PlacedNode>();
        for (let i = 0; i < 200; i++) ex.set(`n${i}`, P(i * 160, (i % 3) * 7, 0, 120 + (i % 5) * 5, 50 + (i % 4) * 10));
        const right = Math.max(...[...ex.values()].map((n) => n.x + n.width));
        const p = placeNewNode(ex, 0, SIZE_NEW);
        expect(p.x).toBeGreaterThan(right);
        const me = { x: p.x, y: p.y, w: SIZE_NEW.width, h: SIZE_NEW.height };
        expect([...ex.values()].some((n) => overlaps(me, { x: n.x, y: n.y, w: n.width, h: n.height ?? 0 }))).toBe(false);
    });
});

// ---------------------------------------------------------------- helpers of §4.1

describe('bandLevelOf (C3: which row a node goes in)', () => {
    it('basic: a Model -> its level (O0 -> 0, O3 -> 3)', () => {
        expect(bandLevelOf(m, ix, id('O0'))).toBe(0);
        expect(bandLevelOf(m, ix, id('O3'))).toBe(3);
    });
    it('basic: a clabject -> its level (Bicycle -> 0, RocketA1XL -> 2, Frame134123 -> 3)', () => {
        expect(bandLevelOf(m, ix, id('O0/Bicycle'))).toBe(0);
        expect(bandLevelOf(m, ix, id('O2/RocketA1XL'))).toBe(2);
        expect(bandLevelOf(m, ix, id('O3/Frame134123'))).toBe(3);
    });
    it('basic: R-24 an enumeration -> the level of the Model that owns it (FrameMaterial -> 0)', () =>
        expect(bandLevelOf(m, ix, 'enum/FrameMaterial')).toBe(0));
    it('edge: an attribute is no node of its own -> -1', () => expect(bandLevelOf(m, ix, id('O2/RocketA1XL/weight'))).toBe(-1));
    it('edge: an id not in the deep model -> -1', () => expect(bandLevelOf(m, ix, 'Pointer_S7_nope')).toBe(-1));
});

describe('isElementsEdge and toBandEdges (C3: `elements` edges are left out of ELK; no other edge rule)', () => {
    const E = (source: string, target: string, label?: string, ref?: string) => ({ source, target, label, data: ref === undefined ? undefined : { referenceName: ref } });

    it('basic: an M1 `elements` reference edge (label and data.referenceName) is an elements edge', () =>
        expect(isElementsEdge(E('O0', 'O0/Bicycle', 'elements', 'elements'))).toBe(true));
    it('edge: an edge with only data.referenceName "elements" is one', () => expect(isElementsEdge(E('O0', 'x', undefined, 'elements'))).toBe(true));
    it('edge: an edge only labelled "elements" is one', () => expect(isElementsEdge(E('O0', 'x', 'elements'))).toBe(true));
    it('basic: a `types` edge is not', () => expect(isElementsEdge(E('O1', 'O0', 'types', 'types'))).toBe(false));
    it('edge: an edge with neither label nor data is not', () => expect(isElementsEdge({ label: undefined, data: undefined } as any)).toBe(false));

    it('basic: BC1\'s canvas edges -> exactly the 9 `types` edges', () => {
        const got = toBandEdges(rawEdges(m), new Set(NODES.map((n) => n.id))).map((e) => `${e.source}->${e.target}`).sort();
        expect(got).toEqual(typeEdges(m).map((e) => `${e.source}->${e.target}`).sort());
        expect(got).toHaveLength(9);
    });

    it('edge: an edge with an end outside the node ids, a self-loop and a duplicate source->target are dropped', () => {
        const ids = new Set(['A', 'B', 'C']);
        const got = toBandEdges([E('A', 'B', 'types', 'types'), E('A', 'B', 'supers', 'supers'), E('A', 'Z', 'types', 'types'), E('C', 'C', 'types', 'types'), E('B', 'C', 'types', 'types')], ids)
            .map((e) => `${e.source}->${e.target}`).sort();
        expect(got).toEqual(['A->B', 'B->C']);
    });
});

describe('nodeSize and BAND_DEFAULT_SIZE (C6: 180 x 80 when a size is missing)', () => {
    it('basic: BAND_DEFAULT_SIZE is 180 x 80', () => expect(BAND_DEFAULT_SIZE).toEqual({ width: 180, height: 80 }));
    it('basic: the measured size wins over width/height', () =>
        expect(nodeSize({ measured: { width: 310, height: 140 }, width: 10, height: 10 })).toEqual({ width: 310, height: 140 }));
    it('edge: no measured size -> width/height', () => expect(nodeSize({ width: 220, height: 95 })).toEqual({ width: 220, height: 95 }));
    it('edge: no size at all -> 180 x 80', () => expect(nodeSize({})).toEqual({ width: 180, height: 80 }));
});

describe('toBandNodes (React Flow nodes -> BandNodes)', () => {
    // A node's id is its DVertex id and DVertex.model is the element id (measured 2026-12-01, s5Instantiate.ts nodeOf).
    const vid = (eid: string) => `v:${eid}`;
    const elementIds = ['O0', 'O1', 'O0/Bicycle', 'O1/RacingBike', 'enum/FrameMaterial'];
    const idl: Record<string, any> = Object.fromEntries(elementIds.map((e) => [vid(e), { id: vid(e), className: 'DVertex', model: e }]));
    const rf = elementIds.map((e, i) => ({ id: vid(e), position: { x: i * 10, y: 0 }, data: {}, measured: { width: 100 + i * 20, height: 40 + i * 15 } }));

    it('basic: one BandNode per node, keyed by the node id, with its level, its measured size and isLevel for Models', () => {
        const got = toBandNodes(rf as any, idl, m, ix);
        const by = new Map(got.map((n) => [n.id, n]));
        expect(by.get(vid('O0'))).toEqual({ id: vid('O0'), level: 0, width: 100, height: 40, isLevel: true });
        expect(by.get(vid('O1'))).toEqual({ id: vid('O1'), level: 1, width: 120, height: 55, isLevel: true });
        expect(by.get(vid('O0/Bicycle'))).toEqual({ id: vid('O0/Bicycle'), level: 0, width: 140, height: 70, isLevel: false });
        expect(by.get(vid('O1/RacingBike'))).toEqual({ id: vid('O1/RacingBike'), level: 1, width: 160, height: 85, isLevel: false });
        expect(by.get(vid('enum/FrameMaterial'))).toEqual({ id: vid('enum/FrameMaterial'), level: 0, width: 180, height: 100, isLevel: false });
    });
});

describe('existingPlacements (placeNewNode\'s input from the deep model\'s vertices)', () => {
    const KEY = '__abstract__';
    const idl: Record<string, any> = {
        // a layout record under KEY wins over the seed
        vO3: { id: 'vO3', className: 'DVertex', model: 'O3', x: 0, y: 0, w: 140, h: 44, isResized: false, layoutByViewpoint: { [KEY]: { x: 10, y: 910, w: 140, h: 44, isResized: false } } },
        // no record: the seed
        vBike: { id: 'vBike', className: 'DVertex', model: 'O3/Bike134123', x: 180, y: 900, w: 170, h: 60, isResized: false },
        // a record under another key only: the seed
        vFrame: { id: 'vFrame', className: 'DVertex', model: 'O3/Frame134123', x: 390, y: 905, w: 205, h: 90, isResized: false, layoutByViewpoint: { other: { x: 1, y: 1, w: 1, h: 1, isResized: false } } },
        // the enumeration's vertex: level 0; no w/h in the record and no measured size -> 180 x 80
        vEnum: { id: 'vEnum', className: 'DVertex', model: 'enum/FrameMaterial', x: 700, y: 0, isResized: false },
        // excluded: the new node's own vertex
        vNew: { id: 'vNew', className: 'DVertex', model: 'O3/New', x: 0, y: 0, w: 10, h: 10, isResized: false },
        // not of this deep model
        vOther: { id: 'vOther', className: 'DVertex', model: 'Pointer_other_model_object', x: 5, y: 5, w: 10, h: 10, isResized: false },
        // not a vertex
        O3: { id: 'O3', className: 'DObject' },
    };
    const sizeOf = (v: string) => (v === 'vBike' ? { width: 175, height: 64 } : null);

    it('basic: the deep model\'s vertices except the excluded one, with position from the layout key and size from sizeOf, the record or 180 x 80', () => {
        const got = [...existingPlacements(idl, KEY, m, ix, sizeOf, 'vNew').values()]
            .map((n) => ({ x: n.x, y: n.y, level: n.level, width: n.width, height: n.height }))
            .sort((a, b) => a.x - b.x);
        expect(got).toEqual([
            { x: 10, y: 910, level: 3, width: 140, height: 44 },
            { x: 180, y: 900, level: 3, width: 175, height: 64 },
            { x: 390, y: 905, level: 3, width: 205, height: 90 },
            { x: 700, y: 0, level: 0, width: 180, height: 80 },
        ]);
    });

    it('edge: nothing is changed in the idlookup', () => {
        const before = JSON.stringify(idl);
        existingPlacements(idl, KEY, m, ix, sizeOf, 'vNew');
        expect(JSON.stringify(idl)).toBe(before);
    });
});
