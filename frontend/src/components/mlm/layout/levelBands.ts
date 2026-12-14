/**
 * Level bands (thesis plan Task 23; architecture §6.5 with amendments A1-A3; FR-9.4; decision 0009 item 9).
 * Pure: the level-band layout of the MLM canvas and the placement of a new node at the end of its level's row.
 * - `layoutLevelBands`: ELK layered, direction DOWN, partitioned by level, then `arrangeRows`: one row per level, each
 *   row strictly below the previous one, each level (Model) node first in its row.
 * - `placeNewNode`: the end of the level's row, overlapping no node; a level with no node starts a new row below all.
 * - the mapping helpers from React Flow nodes and edges and from DVertex records (`toBandNodes`, `toBandEdges`,
 *   `existingPlacements`); the `elements` edges (level -> member) are left out of the ELK graph (C3).
 * No store, no React, no window: node-testable. elkjs is loaded lazily inside `layoutLevelBands`, so that importing this
 * module (through mlmHostHooks, from the column) does not load ELK.
 */
import type { Node, Edge } from '@xyflow/react';
import type { ElkNode } from 'elkjs';
import { readVertexLayout } from '../../editor-v2/viewpoint/layout/vertexLayout';
import type { VertexLayoutSource } from '../../editor-v2/viewpoint/layout/vertexLayout';
import { resolveElementIds } from '../../editor-v2/utils/canvasSelection';
import { levelOf } from '../../../model/mlm/levels';
import type { DeepIndex } from '../../../model/mlm/deepIndex';
import type { DeepModel, Id } from '../../../model/mlm/types';

/** As architecture §6.5. `level` < 0 means "no level" (A3). */
export interface BandNode { readonly id: string; readonly level: number; readonly width: number; readonly height: number; readonly isLevel: boolean; }
/** As architecture §6.5. */
export interface BandEdge { readonly source: string; readonly target: string; }
/** The value type of placeNewNode's `existing`: §6.5 plus `height?` (amendment A1, C6). */
export interface PlacedNode { readonly x: number; readonly y: number; readonly level: number; readonly width: number; readonly height?: number; }

type Pos = { x: number; y: number };

/** C6's fixed default size, for a node or record without one. */
export const BAND_DEFAULT_SIZE: { readonly width: number; readonly height: number } = { width: 180, height: 80 };
/** Horizontal gap between nodes of a row, and before a level node. */
export const BAND_GAP = 40;
/** Least vertical gap between two rows. */
export const BAND_ROW_GAP = 60;

// ---------------------------------------------------------------- ELK

type ElkLike = { layout(graph: ElkNode): Promise<ElkNode> };
let elkInstance: Promise<ElkLike> | null = null;

/** The one ELK instance, created on first use (the bundled build, as utils/elkLayout.ts uses; loaded lazily). */
function elk(): Promise<ElkLike> {
    if (!elkInstance) {
        elkInstance = import('elkjs/lib/elk.bundled.js').then((mod) => {
            const Ctor = ((mod as unknown as { default?: unknown }).default ?? mod) as new () => ElkLike;
            return new Ctor();
        });
    }
    return elkInstance;
}

/** The row (ELK partition) of a node: its level, or one row below every level when it has none (A3). */
function partitionOf(nodes: readonly BandNode[]): (n: BandNode) => number {
    const max = nodes.reduce((a, n) => Math.max(a, n.level), -1);
    return (n) => (n.level < 0 ? max + 1 : n.level);
}

/** ELK layered, DOWN, partitioning by level; then arrangeRows. Positions are whole pixels. */
export async function layoutLevelBands(nodes: readonly BandNode[], edges: readonly BandEdge[]): Promise<ReadonlyMap<string, Pos>> {
    if (nodes.length === 0) return new Map();
    const part = partitionOf(nodes);
    const partOf = new Map(nodes.map((n) => [n.id, part(n)]));
    const graph: ElkNode = {
        id: 'mlm-level-bands',
        layoutOptions: {
            'elk.algorithm': 'layered',
            'elk.direction': 'DOWN',
            'elk.partitioning.activate': 'true',
            'elk.spacing.nodeNode': String(BAND_GAP),
            'elk.layered.spacing.nodeNodeBetweenLayers': '80',
        },
        children: nodes.map((n) => ({
            id: n.id, width: n.width, height: n.height,
            layoutOptions: { 'elk.partitioning.partition': String(partOf.get(n.id)) },
        })),
        // Every edge runs from the lower partition to the higher one (an instance -> type edge is turned round), so that
        // no edge works against the partition order; the direction of an edge does not matter to the rows.
        edges: edges.map((e, i) => {
            const flip = (partOf.get(e.source) ?? 0) > (partOf.get(e.target) ?? 0);
            return { id: `band-edge-${i}`, sources: [flip ? e.target : e.source], targets: [flip ? e.source : e.target] };
        }),
    };
    const out = await (await elk()).layout(graph);
    const pos = new Map<string, Pos>();
    for (const c of out.children ?? []) pos.set(c.id, { x: Math.round(c.x ?? 0), y: Math.round(c.y ?? 0) });
    return arrangeRows(nodes, pos);
}

/** Pure, after ELK: each level node first in its row and top-aligned with it, then every row strictly below the
 *  previous one (by at least BAND_ROW_GAP). Returns a new map; `pos` is not changed. */
export function arrangeRows(nodes: readonly BandNode[], pos: ReadonlyMap<string, Pos>): Map<string, Pos> {
    const out = new Map<string, Pos>();
    for (const n of nodes) { const p = pos.get(n.id); if (p) out.set(n.id, { x: Math.round(p.x), y: Math.round(p.y) }); }
    const part = partitionOf(nodes);
    const rows = new Map<number, BandNode[]>();
    for (const n of nodes) {
        if (!out.has(n.id)) continue;
        const k = part(n);
        rows.set(k, [...(rows.get(k) ?? []), n]);
    }
    const order = [...rows.keys()].sort((a, b) => a - b);

    // 1. Level node first: left of the row's other nodes, top-aligned with them. Several level nodes on one level go
    //    leftwards, keeping ELK's x order.
    for (const k of order) {
        const row = rows.get(k)!;
        const levels = row.filter((n) => n.isLevel);
        const others = row.filter((n) => !n.isLevel);
        if (levels.length === 0 || others.length === 0) continue;
        let cursor = Math.min(...others.map((n) => out.get(n.id)!.x));
        const top = Math.min(...others.map((n) => out.get(n.id)!.y));
        const byX = [...levels].sort((a, b) => out.get(a.id)!.x - out.get(b.id)!.x);
        for (const lv of byX.reverse()) {
            cursor = cursor - BAND_GAP - lv.width;
            out.set(lv.id, { x: cursor, y: top });
        }
    }

    // 2. Rows strictly below each other: a row that starts less than BAND_ROW_GAP below the previous row's bottom moves
    //    down, with every row after it.
    let shift = 0;
    let prevBottom: number | null = null;
    for (const k of order) {
        const row = rows.get(k)!;
        if (shift !== 0) for (const n of row) { const p = out.get(n.id)!; out.set(n.id, { x: p.x, y: p.y + shift }); }
        const top = Math.min(...row.map((n) => out.get(n.id)!.y));
        if (prevBottom != null && top < prevBottom + BAND_ROW_GAP) {
            const d = prevBottom + BAND_ROW_GAP - top;
            shift += d;
            for (const n of row) { const p = out.get(n.id)!; out.set(n.id, { x: p.x, y: p.y + d }); }
        }
        prevBottom = Math.max(...row.map((n) => out.get(n.id)!.y + n.height));
    }
    return out;
}

// ---------------------------------------------------------------- placement

type Box = { x: number; y: number; w: number; h: number };
const hits = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** End of the level's row (design 02 §4.3): right of the row's rightmost node, at the row's top, then further right
 *  until it overlaps no node of the whole canvas. A level with no node: a new row below the lowest node, at the
 *  smallest x. No node at all: (0, 0). `existing` is not changed. */
export function placeNewNode(existing: ReadonlyMap<string, PlacedNode>, level: number, size: { width: number; height: number }): Pos {
    const all = [...existing.values()];
    if (all.length === 0) return { x: 0, y: 0 };
    const h = (n: PlacedNode) => n.height ?? BAND_DEFAULT_SIZE.height;
    const row = all.filter((n) => n.level === level);
    if (row.length === 0) {
        return { x: Math.min(...all.map((n) => n.x)), y: Math.max(...all.map((n) => n.y + h(n))) + BAND_ROW_GAP };
    }
    const y = Math.min(...row.map((n) => n.y));
    let x = Math.max(...row.map((n) => n.x + n.width)) + BAND_GAP;
    const boxes: Box[] = all.map((n) => ({ x: n.x, y: n.y, w: n.width, h: h(n) }));
    for (;;) {
        const me: Box = { x, y, w: size.width, h: size.height };
        const hit = boxes.filter((b) => hits(me, b));
        if (hit.length === 0) return { x, y };
        x = Math.max(...hit.map((b) => b.x + b.w)) + BAND_GAP;
    }
}

// ---------------------------------------------------------------- mapping helpers

/** A Model's or a clabject's level (levelOf); an enumeration's = the level of the Model whose ownedEnumerations lists
 *  it; otherwise -1. */
export function bandLevelOf(m: DeepModel, ix: DeepIndex, elementId: Id): number {
    const e = m.elements.get(elementId);
    if (e?.cls === 'Model') return e.level ?? -1;
    if (e?.cls === 'Clabject') return levelOf(m, ix, elementId) ?? -1;
    if (e) return -1;
    for (const x of m.elements.values()) {
        if (x.cls === 'Model' && x.ownedEnumerations.includes(elementId)) return x.level ?? -1;
    }
    return -1;
}

/** An M1 edge of the `elements` reference (jjomTransformers.ts: data.referenceName), or one labelled so. */
export function isElementsEdge(e: Pick<Edge, 'label' | 'data'>): boolean {
    const d = e.data as { referenceName?: unknown; reference?: { name?: unknown } } | undefined;
    return d?.referenceName === 'elements' || d?.reference?.name === 'elements' || e.label === 'elements';
}

/** The edges ELK sees: not `elements`, both ends among nodeIds, no self-loop, no duplicate source -> target. */
export function toBandEdges(edges: readonly Pick<Edge, 'source' | 'target' | 'label' | 'data'>[], nodeIds: ReadonlySet<string>): BandEdge[] {
    const seen = new Set<string>();
    const out: BandEdge[] = [];
    for (const e of edges) {
        if (isElementsEdge(e) || e.source === e.target || !nodeIds.has(e.source) || !nodeIds.has(e.target)) continue;
        const key = `${e.source}→${e.target}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ source: e.source, target: e.target });
    }
    return out;
}

const positive = (w: unknown, h: unknown): w is number => typeof w === 'number' && typeof h === 'number' && w > 0 && h > 0;

/** A React Flow node's size: measured, else width/height, else BAND_DEFAULT_SIZE. */
export function nodeSize(n: Pick<Node, 'measured' | 'width' | 'height'>): { width: number; height: number } {
    const mw = n.measured?.width, mh = n.measured?.height;
    if (positive(mw, mh)) return { width: mw, height: mh as number };
    if (positive(n.width, n.height)) return { width: n.width as number, height: n.height as number };
    return { ...BAND_DEFAULT_SIZE };
}

/** React Flow nodes -> BandNodes: element by resolveElementIds, level by bandLevelOf, isLevel = the element is a Model. */
export function toBandNodes(nodes: readonly Node[], idlookup: Readonly<Record<string, any>>, m: DeepModel, ix: DeepIndex): BandNode[] {
    return nodes.map((n) => {
        const el = resolveElementIds([n.id], idlookup as Record<string, any>)[0];
        const level = el != null ? bandLevelOf(m, ix, el) : -1;
        return { id: n.id, level, ...nodeSize(n), isLevel: el != null && m.elements.get(el)?.cls === 'Model' };
    });
}

/** The deep model's other vertices as placeNewNode's input: every DVertex whose `model` is a Model, a clabject or an
 *  enumeration of m, except `exclude`; position by readVertexLayout(vertex, layoutKey); size by sizeOf(vertexId), else
 *  the record's w/h, else BAND_DEFAULT_SIZE. Keyed by vertex id. */
export function existingPlacements(idlookup: Readonly<Record<string, any>>, layoutKey: string, m: DeepModel, ix: DeepIndex,
    sizeOf: (vertexId: string) => { width: number; height: number } | null, exclude: string): Map<string, PlacedNode> {
    const enums = new Set<string>();
    for (const x of m.elements.values()) if (x.cls === 'Model') for (const en of x.ownedEnumerations) enums.add(en);
    const out = new Map<string, PlacedNode>();
    for (const [vid, v] of Object.entries(idlookup)) {
        if (vid === exclude || v?.className !== 'DVertex' || typeof v.model !== 'string') continue;
        const cls = m.elements.get(v.model)?.cls;
        if (cls !== 'Model' && cls !== 'Clabject' && !enums.has(v.model)) continue;
        const r = readVertexLayout(v as VertexLayoutSource, layoutKey);
        const s = sizeOf(vid) ?? (positive(r.w, r.h) ? { width: r.w, height: r.h } : { ...BAND_DEFAULT_SIZE });
        out.set(vid, { x: r.x, y: r.y, level: bandLevelOf(m, ix, v.model), width: s.width, height: s.height });
    }
    return out;
}
