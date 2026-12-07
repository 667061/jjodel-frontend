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
 * No layout hook (S7).
 */
import { store } from '../../joiner';
import { U } from '../../common/U';
import { JjodelEvents } from '../../events/registry';
import type { ContextMenuItem } from '../editor-v2/ContextMenu';
import type { EditorV2HostHooks } from '../editor-v2/hostHooks';
import { resolveElementIds } from '../editor-v2/utils/canvasSelection';
import type { DState } from '../../joiner';
import type { Id } from '../../model/mlm/types';
import { readDeepModel } from './shell/deepModelReader';
import { pointerOf } from './shell/mlmMarker';
import { DELETE_CANCELLED, deleteWithCascade, vertexOf } from './shell/edits';
import { BUSY_MESSAGE, isExecuting } from './shell/executor';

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

/** The MLM tab's hooks: hidePalette, disableDuplicate, nodeMenuItems, onDeleteRequest and onEdgeDeleteRequest; no layout. */
export function mlmHostHooks(modelId: Id, ui: MlmUi): EditorV2HostHooks {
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

    return { hidePalette: true, disableDuplicate: true, nodeMenuItems, onDeleteRequest, onEdgeDeleteRequest };
}
