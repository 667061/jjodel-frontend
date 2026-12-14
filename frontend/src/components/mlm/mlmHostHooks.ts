/**
 * The MLM tab's EditorV2 host hooks (thesis plan Task 19; architecture §6.3, §5.3).
 * - No palette, no Duplicate/copy/paste (FR-11.1).
 * - `nodeMenuItems` (menu policy, Elias 2026-12-07): a clabject shows exactly "Instantiate…", "Add attribute…" and
 *   "Delete (with instances)…"; a level only "Delete (with instances)…", through the same takeover; an enumeration
 *   (or any other node) no menu.
 * - `onDeleteRequest`: every node delete in the MLM tab is taken over and runs deleteWithCascade, asking through the
 *   `ui.confirm` dialog only when clabjects beyond the requested ones go (C3, C6), naming the requested element(s) and
 *   those others ("instances", or "clabjects" when a level is part of the delete). A selection with an enumeration
 *   deletes nothing and shows an info note (S5-M0 C2: an enumeration goes with its level). Refusals and failures are
 *   shown with U.alert('w', …) (C2); while an MLM operation runs, a delete shows the BUSY warning and does nothing.
 * - Edges are not deleted; the edge note is shown instead (C7), after a delete only when a selected edge stays (its
 *   record and both end vertices are still in the store).
 * - `layout` (slice S7, Task 23; architecture §6.5; FR-9.4): the level-band layout (`mlmLayout`), which EditorV2 uses on
 *   the first open of a graph with no layout record and for the toolbar's Auto layout. On any error the nodes come back
 *   unchanged.
 * - Building the hooks assigns the executor's step 7 `executorHooks.placeNewNode = placeOnCanvas`: a new node goes to
 *   the end of its level's row; only its own vertex is written. With no mounted MLM column of the model, or no vertex
 *   within PLACE_WAIT_MS, nothing is placed and no error is shown (C8).
 */
import type { Node, Edge } from '@xyflow/react';
import { LPointerTargetable, store } from '../../joiner';
import { U } from '../../common/U';
import { JjodelEvents } from '../../events/registry';
import type { ContextMenuItem } from '../editor-v2/ContextMenu';
import type { EditorV2HostHooks } from '../editor-v2/hostHooks';
import { resolveElementIds } from '../editor-v2/utils/canvasSelection';
import { syncPositionBatchToJjom } from '../editor-v2/sync/canvasToJjom';
import { getActiveLayoutKey } from '../editor-v2/viewpoint/layout/vertexLayoutAdapter';
import { readVertexLayout } from '../editor-v2/viewpoint/layout/vertexLayout';
import type { VertexLayoutSource } from '../editor-v2/viewpoint/layout/vertexLayout';
import type { DState } from '../../joiner';
import { buildIndex } from '../../model/mlm/deepIndex';
import type { Id } from '../../model/mlm/types';
import { readDeepModel } from './shell/deepModelReader';
import { pointerOf } from './shell/mlmMarker';
import { DELETE_CANCELLED, deleteWithCascade, vertexOf } from './shell/edits';
import { BUSY_MESSAGE, executorHooks, isExecuting } from './shell/executor';
import { BAND_DEFAULT_SIZE, bandLevelOf, existingPlacements, layoutLevelBands, placeNewNode, toBandEdges, toBandNodes } from './layout/levelBands';

/** Shown with U.alert('i', …) when a selected edge is left by a delete, or an edge delete is asked for (C7). Text fixed 2026-11-30. */
export const EDGE_NOTE = "Types, supertypes and level membership can't be removed by deleting an edge.";
/** Shown with U.alert('i', …) when a delete includes an enumeration (S5-M0 C2). */
export const ENUM_DELETE_NOTE = 'An enumeration is deleted with its level.';
/** Node menu labels ("…" is U+2026). */
export const DELETE_ITEM = 'Delete (with instances)…';
export const INSTANTIATE_ITEM = 'Instantiate…';
export const ADD_ATTRIBUTE_ITEM = 'Add attribute…';

export interface MlmUi {
    /** Called by "Instantiate…". */
    openInstantiate(clabjectId: Id): void;
    /** Called by "Add attribute…". */
    openAddAttribute(clabjectId: Id): void;
    /** Shows the confirmation; resolves true on Confirm. Absent: every delete that needs it is cancelled. */
    confirm?(title: string, message: string): Promise<boolean>;
}

/** Pure: the node menu for a node of this MLM class. The defaults are not used or changed (no Add child, no Duplicate). */
export function mlmNodeMenu(kind: 'Clabject' | 'Model' | null, defaults: ContextMenuItem[], act: { instantiate(): void; addAttribute(): void; del(): void; busy: boolean }): ContextMenuItem[] {
    void defaults;
    const del: ContextMenuItem = { label: DELETE_ITEM, icon: 'bi-trash', danger: true, onClick: () => act.del() };
    if (kind === 'Clabject') {
        return [
            { label: INSTANTIATE_ITEM, icon: 'bi-box-arrow-in-down', disabled: act.busy, onClick: () => act.instantiate() },
            { label: ADD_ATTRIBUTE_ITEM, icon: 'bi-plus-circle', disabled: act.busy, onClick: () => act.addAttribute() },
            del,
        ];
    }
    if (kind === 'Model') return [del];
    return [];
}

/** Pure: the confirmation of a cascade (S5-M0 C4): the requested elements, and the other clabjects that go with them,
 *  in the given order, with their number; "clabjects" instead of "instances" when a level is part of the delete. */
export function deleteDialog(requested: readonly string[], others: readonly string[], level = false): { title: string; message: string } {
    const n = others.length;
    const what = level ? (n === 1 ? 'clabject' : 'clabjects') : (n === 1 ? 'instance' : 'instances');
    return { title: 'Delete with instances', message: `Deleting ${requested.map((x) => `'${x}'`).join(', ')} also deletes ${n} ${what}: ${others.join(', ')}.` };
}

/** Pure: the edge ids that stay, i.e. whose record and both of whose start and end vertex records are in idlookup (C7).
 *  An edge whose record is gone does not stay (S5-M0 review I1). */
export function stayingEdgeIds(edgeIds: readonly string[], idlookup: Record<string, any>): string[] {
    return edgeIds.filter((id) => {
        const e = idlookup[id];
        return !!e && typeof e.start === 'string' && typeof e.end === 'string' && !!idlookup[e.start] && !!idlookup[e.end];
    });
}

const state = (): DState => store.getState() as DState;
const idl = (): Record<string, any> => (state() as unknown as { idlookup: Record<string, any> }).idlookup;

/** The name of the language class of an M1 object ('Clabject', 'Model', ...), or undefined. */
function mlmClassOf(id: Id): string | undefined {
    const d = idl()[id];
    if (d?.className !== 'DObject') return undefined;
    const c = pointerOf(d.instanceof);
    return c ? idl()[c]?.name : undefined;
}

/** Selects the canvas node of an element through JjodelEvents.SELECT_NODE, which EditorV2 handles; EditorV2 then
 *  emits CANVAS_SELECTION_CHANGED, which the MLM column follows (architecture §6.2). */
export function selectOnCanvas(modelId: Id, elementId: Id): void {
    window.dispatchEvent(new CustomEvent(JjodelEvents.SELECT_NODE, { detail: { nodeId: vertexOf(elementId) ?? elementId, modelId } }));
}

// ---------------------------------------------------------------- level bands (S7, Task 23)

/** How long placement waits for the new node's vertex and drawn node (C8, answer 8a of 02). */
export const PLACE_WAIT_MS = 2000;
export const PLACE_POLL_MS = 10;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const hasDom = (): boolean => typeof document !== 'undefined';

/** The mounted MLM tab of modelId (the tab that holds its column), or null. */
function mlmTabOf(modelId: Id): Element | null {
    if (!hasDom()) return null;
    const col = [...document.querySelectorAll('.mlm-column')].find((c) => c.getAttribute('data-modelid') === modelId);
    return col ? col.closest('.mlm-tab') ?? col.parentElement : null;
}

/** The drawn size of a vertex's node in `tab` (layout sizes, unaffected by the viewport's scale), or null. */
function drawnSize(tab: Element | null, vertexId: string): { width: number; height: number } | null {
    if (!tab) return null;
    const el = [...tab.querySelectorAll('.react-flow__node')].find((e) => e.getAttribute('data-id') === vertexId) as HTMLElement | undefined;
    return el && el.offsetWidth > 0 && el.offsetHeight > 0 ? { width: el.offsetWidth, height: el.offsetHeight } : null;
}

/** executorHooks.placeNewNode (§5.2 step 7): places elementId's node at the end of its level's row. Never throws.
 *  Does nothing when no MLM column of modelId is mounted, or when no vertex (or no level) is found in time (C8). */
export async function placeOnCanvas(modelId: Id, elementId: Id): Promise<void> {
    try {
        if (!mlmTabOf(modelId)) return;
        const end = Date.now() + PLACE_WAIT_MS;
        let vid = vertexOf(elementId);
        while (vid == null && Date.now() < end) { await sleep(PLACE_POLL_MS); vid = vertexOf(elementId); }
        if (vid == null) return;
        // The drawn node, for its size; the position is written also when it is not drawn in time.
        let tab = mlmTabOf(modelId);
        while (drawnSize(tab, vid) == null && Date.now() < end) { await sleep(PLACE_POLL_MS); tab = mlmTabOf(modelId); }
        // The element's level, once its slots have landed: a new level's `level` slot lands after the executor's step 7
        // starts (measured 2026-12-10: still empty when "+ level" reached step 7), so it is waited for, in the same budget.
        let m = readDeepModel(state(), modelId);
        let ix = buildIndex(m);
        let level = bandLevelOf(m, ix, elementId);
        while (level < 0 && Date.now() < end) {
            await sleep(PLACE_POLL_MS);
            m = readDeepModel(state(), modelId);
            ix = buildIndex(m);
            level = bandLevelOf(m, ix, elementId);
        }
        if (level < 0) return;
        const key = getActiveLayoutKey();
        const look = idl();
        const existing = existingPlacements(look, key, m, ix, (v) => drawnSize(tab, v), vid);
        const own = readVertexLayout((look[vid] ?? {}) as VertexLayoutSource, key);
        const size = drawnSize(tab, vid)
            ?? (typeof own.w === 'number' && typeof own.h === 'number' && own.w > 0 && own.h > 0 ? { width: own.w, height: own.h } : { ...BAND_DEFAULT_SIZE });
        const p = placeNewNode(existing, level, size);
        syncPositionBatchToJjom([{ id: vid, x: p.x, y: p.y }]);
    } catch {
        // C8: placement is best effort; the operation it serves goes on, and no error is shown.
    }
}

/** hostHooks.layout: the level-band layout of the MLM canvas. A node's size is its drawn size when the node is in the
 *  DOM, else nodeSize. On any error the nodes come back unchanged. */
export async function mlmLayout(modelId: Id, nodes: Node[], edges: Edge[]): Promise<Node[]> {
    try {
        const m = readDeepModel(state(), modelId);
        const ix = buildIndex(m);
        const tab = mlmTabOf(modelId);
        const all = await withDrawnNodes(m, tab, nodes);
        const bandNodes = toBandNodes(all, idl(), m, ix).map((n) => {
            const s = drawnSize(tab, n.id);
            return s ? { ...n, width: s.width, height: s.height } : n;
        });
        const bandEdges = toBandEdges(edges, new Set(bandNodes.map((n) => n.id)));
        const pos = await layoutLevelBands(bandNodes, bandEdges);
        return all.map((n) => {
            const p = pos.get(n.id);
            return p ? { ...n, position: { x: p.x, y: p.y } } : n;
        });
    } catch {
        return nodes;
    }
}

/** The elements of m that are drawn as nodes: its levels, its clabjects and the levels' owned enumerations. */
function drawnElementIds(m: ReturnType<typeof readDeepModel>): Id[] {
    const out: Id[] = [];
    for (const x of m.elements.values()) {
        if (x.cls === 'Clabject') out.push(x.id);
        if (x.cls === 'Model') out.push(x.id, ...x.ownedEnumerations);
    }
    return out;
}

/**
 * The nodes the layout covers: `nodes`, plus the drawn nodes of m's elements that `nodes` lacks.
 * EditorV2 replaces the canvas's nodes with what hostHooks.layout returns (EditorV2.tsx:4097). On a first open the
 * populate run's later vertices are drawn while the layout runs (measured 2026-12-10, s7Layout C7: 9 nodes drawn at
 * 453 ms, 13 at 981 ms, 9 again at 1294 ms after the layout's setNodes), so a node left out here vanishes from the
 * canvas. So, with the tab mounted, the layout waits within PLACE_WAIT_MS until every level, clabject and owned
 * enumeration of m is drawn, and adds each drawn one that `nodes` lacks, built as useJjomSync builds it
 * (jjomVertexToRFNode, loaded lazily). Only drawn nodes are added: useJjomSync has already put them on the canvas, so
 * it does not add them again.
 */
async function withDrawnNodes(m: ReturnType<typeof readDeepModel>, tab: Element | null, nodes: Node[]): Promise<Node[]> {
    if (!tab) return nodes;
    const ids = drawnElementIds(m);
    const drawn = (): Id[] => {
        const out: Id[] = [];
        for (const id of ids) {
            const v = vertexOf(id);
            if (v != null && drawnSize(tab, v) != null) out.push(v);
        }
        return out;
    };
    const end = Date.now() + PLACE_WAIT_MS;
    let vids = drawn();
    while (vids.length < ids.length && Date.now() < end) { await sleep(PLACE_POLL_MS); vids = drawn(); }
    const have = new Set(nodes.map((n) => n.id));
    const missing = vids.filter((v) => !have.has(v));
    if (missing.length === 0) return nodes;
    const { jjomVertexToRFNode } = await import('../editor-v2/utils/jjomTransformers');
    const extra: Node[] = [];
    for (const v of missing) {
        const n = jjomVertexToRFNode(LPointerTargetable.fromPointer(v as never));
        if (n) extra.push(n);
    }
    return [...nodes, ...extra];
}

/** The MLM tab's hooks: hidePalette, disableDuplicate, nodeMenuItems, onDeleteRequest, onEdgeDeleteRequest and layout.
 *  Building them also sets executorHooks.placeNewNode (S7). */
export function mlmHostHooks(modelId: Id, ui: MlmUi): EditorV2HostHooks {
    // Idempotent: placeOnCanvas uses the modelId the executor passes, so any MLM tab's hooks may set it.
    executorHooks.placeNewNode = placeOnCanvas;
    /** The delete takeover: runs the cascade, and reports what the user must see (C2, C7). */
    const run = async (ids: Id[], edgeIds: readonly string[]): Promise<void> => {
        try {
            if (ids.some((x) => idl()[x]?.className === 'DEnumerator')) { U.alert('i', ENUM_DELETE_NOTE); return; }
            const requested = ids.map((x) => String(idl()[x]?.name ?? x));
            const level = ids.some((x) => mlmClassOf(x) === 'Model');
            const confirm = async (_s: unknown, names: readonly string[]): Promise<boolean> => {
                const d = deleteDialog(requested, names, level);
                return ui.confirm ? ui.confirm(d.title, d.message) : false;
            };
            const r = await deleteWithCascade(modelId, ids, confirm);
            if (!r.ok) {
                if (r.message !== DELETE_CANCELLED) U.alert('w', r.message);
                return;
            }
            if (stayingEdgeIds(edgeIds, idl()).length > 0) U.alert('i', EDGE_NOTE);
        } catch (e) {
            U.alert('w', e instanceof Error ? e.message : String(e));
        }
    };

    const onDeleteRequest = (nodeIds: readonly string[], edgeIds: readonly string[] = []): boolean => {
        if (isExecuting()) { U.alert('w', BUSY_MESSAGE); return true; }
        void run(resolveElementIds(nodeIds, idl()), edgeIds);
        return true;
    };

    const onEdgeDeleteRequest = (_edgeIds: readonly string[]): boolean => {
        U.alert(isExecuting() ? 'w' : 'i', isExecuting() ? BUSY_MESSAGE : EDGE_NOTE);
        return true;
    };

    const nodeMenuItems = (nodeId: string, defaults: ContextMenuItem[]): ContextMenuItem[] => {
        const el = resolveElementIds([nodeId], idl())[0];
        const cls = el ? readDeepModel(state(), modelId).elements.get(el)?.cls : undefined;
        const kind = cls === 'Clabject' || cls === 'Model' ? cls : null;
        // The default "Delete" runs deleteNode -> hostTakesDelete -> onDeleteRequest: the same takeover as the keys.
        const defaultDelete = defaults.find((d) => d.label === 'Delete')?.onClick;
        return mlmNodeMenu(kind, defaults, {
            instantiate: () => ui.openInstantiate(el),
            addAttribute: () => ui.openAddAttribute(el),
            del: () => { if (defaultDelete) defaultDelete(); else onDeleteRequest([nodeId], []); },
            busy: isExecuting(),
        });
    };

    return { hidePalette: true, disableDuplicate: true, nodeMenuItems, onDeleteRequest, onEdgeDeleteRequest, layout: (n, e) => mlmLayout(modelId, n, e) };
}
