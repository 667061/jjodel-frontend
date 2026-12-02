/**
 * The MLM tab's EditorV2 host hooks (thesis plan Task 19; architecture §6.3; design 02-design.md §5.4, §9.6).
 * No palette, no Duplicate/copy/paste (FR-11.1); the node menu of a clabject is Instantiate…, Add attribute… and
 * Delete (with instances)…, of a level only the delete (C1); every node delete in the MLM tab is taken over and runs
 * deleteWithCascade, asking through ConfirmDialog only when clabjects beyond the requested ones go (C3, C6); refusals
 * and failures are shown with U.alert('w', …) (C2); edges are not deleted, the edge note is shown instead (C7).
 * No layout hook (S7).
 */
import { store } from '../../joiner';
import { U } from '../../common/U';
import type { ContextMenuItem } from '../editor-v2/ContextMenu';
import type { EditorV2HostHooks } from '../editor-v2/hostHooks';
import { resolveElementIds } from '../editor-v2/utils/canvasSelection';
import type { DState } from '../../joiner';
import type { Id } from '../../model/mlm/types';
import { readDeepModel } from './shell/deepModelReader';
import { deleteWithCascade } from './shell/edits';
import { BUSY_MESSAGE, isExecuting } from './shell/executor';

/** Shown with U.alert('i', …) when a selected edge is left by a delete, or an edge delete is asked for (C7). */
export const EDGE_NOTE = "Types, supertypes and level membership can't be removed by deleting an edge.";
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

/** Pure: the confirmation text naming the other clabjects that go, in the given order, and their number (C3, C6). */
export function deleteDialog(otherNames: readonly string[]): { title: string; message: string } {
    const n = otherNames.length;
    const message = n === 1
        ? `This also deletes 1 other clabject: ${otherNames[0]}. One Undo restores everything.`
        : `This also deletes ${n} other clabjects: ${otherNames.join(', ')}. One Undo restores everything.`;
    return { title: 'Delete with instances', message };
}

/** Pure: the edge ids that stay, i.e. whose record and both of whose start and end vertex records are in idlookup (C7). */
export function stayingEdgeIds(edgeIds: readonly string[], idlookup: Record<string, any>): string[] {
    return edgeIds.filter((id) => {
        const e = idlookup[id];
        return !!e && typeof e.start === 'string' && typeof e.end === 'string' && !!idlookup[e.start] && !!idlookup[e.end];
    });
}

const state = (): DState => store.getState() as DState;
const idl = (): Record<string, any> => (state() as unknown as { idlookup: Record<string, any> }).idlookup;

/** The MLM tab's hooks: hidePalette, disableDuplicate, nodeMenuItems, onDeleteRequest and onEdgeDeleteRequest; no layout. */
export function mlmHostHooks(modelId: Id, ui: MlmUi): EditorV2HostHooks {
    /** The delete takeover: runs the cascade, and reports what the user must see (C2, C7). */
    const run = async (ids: Id[], edgeIds: readonly string[]): Promise<void> => {
        let cancelled = false;
        const confirm = async (_s: unknown, names: readonly string[]): Promise<boolean> => {
            const d = deleteDialog(names);
            const ok = ui.confirm ? await ui.confirm(d.title, d.message) : false;
            cancelled = !ok;
            return ok;
        };
        try {
            const r = await deleteWithCascade(modelId, ids, confirm);
            if (!r.ok && !cancelled) U.alert('w', r.message);
            if (r.ok && stayingEdgeIds(edgeIds, idl()).length > 0) U.alert('i', EDGE_NOTE);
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
