/**
 * The MLM tab's hooks into the shared EditorV2 canvas (architecture §6.3, §5.3; plan Task 19).
 *
 * - `nodeMenuItems`: on a clabject, the MLM menu replaces Jjodel's: "Instantiate…", "Add attribute…",
 *   "Delete (with instances)…" (no "Add …" child items, no "Duplicate": they would create linguistic objects without
 *   potency or type). On other nodes (levels, enumerations) Jjodel's menu without its "Add …" items, their section
 *   headers and "Duplicate" (Elias, choice C1 of run S5-M0); its "Delete" comes back here through onDeleteRequest.
 * - `onDeleteRequest`: the host owns the whole selection. The node ids become elements (`resolveElementIds`), and
 *   `deleteWithCascade` runs in the background. It confirms through Jjodel's `ConfirmDialog` only when other
 *   clabjects go too, naming them (choice C4). Selected edges are not deleted; when some stay, the edge note is shown.
 *   An enumeration is not deleted on its own (choice C2: info note); a refused delete shows the refusal (choice C3).
 * - `onEdgeDeleteRequest`: deletes nothing and shows the edge note (Elias, 2026-11-26).
 * - `hidePalette` (FR-11.1) and `disableDuplicate` (0014 amendment) stay on. No `layout` yet (slice S7).
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { store, U } from '../../joiner';
import { JjodelEvents } from '../../events/registry';
import ConfirmDialog from '../ConfirmDialog/ConfirmDialog';
import type { ContextMenuItem } from '../editor-v2/ContextMenu';
import type { EditorV2HostHooks } from '../editor-v2/hostHooks';
import { resolveElementIds } from '../editor-v2/utils/canvasSelection';
import type { DeletePlan } from '../../model/mlm/plans';
import type { Id } from '../../model/mlm/types';
import { pointerOf } from './shell/mlmMarker';
import { isExecuting } from './shell/executor';
import { DELETE_CANCELLED, deleteWithCascade, vertexOf } from './shell/edits';

/** The note of an edge delete in the MLM tab (FR-5; generalisation is FR-12). Text fixed 2026-11-30. */
export const EDGE_DELETE_NOTE = "Types, supertypes and level membership can't be removed by deleting an edge.";
/** The note of a delete that includes an enumeration (choice C2). */
export const ENUM_DELETE_NOTE = 'An enumeration is deleted with its level.';
/** The labels of the MLM node menu of a clabject. */
export const MLM_NODE_MENU = { instantiate: 'Instantiate…', addAttribute: 'Add attribute…', delete: 'Delete (with instances)…' } as const;

type Raw = Record<string, any>;
const idl = (): Record<string, Raw | undefined> => (store.getState() as unknown as { idlookup: Record<string, Raw | undefined> }).idlookup;

/** The name of the language class of an M1 object ('Clabject', 'Model', ...), or undefined. */
function mlmClassOf(id: Id): string | undefined {
    const d = idl()[id];
    if (d?.className !== 'DObject') return undefined;
    const c = pointerOf(d.instanceof);
    return c ? idl()[c]?.name : undefined;
}

/** Jjodel's node menu without "Add …" items, their section headers and "Duplicate" (choice C1), dividers tidied. */
export function withoutCreateItems(defaults: ContextMenuItem[]): ContextMenuItem[] {
    const kept = defaults.filter((i) => !i.header && !(typeof i.label === 'string' && (/^\s*Add /.test(i.label) || i.label.trim() === 'Duplicate')));
    return kept.filter((i, k) => !i.divider || (k > 0 && k < kept.length - 1 && !kept[k - 1].divider));
}

/** The confirmation of a cascade (choice C4): the requested elements and the other clabjects that go with them. */
export function cascadeMessage(requested: readonly string[], others: readonly string[], level: boolean): string {
    const what = level ? (others.length === 1 ? 'clabject' : 'clabjects') : (others.length === 1 ? 'instance' : 'instances');
    return `Deleting ${requested.map((n) => `'${n}'`).join(', ')} also deletes ${others.length} ${what}: ${others.join(', ')}.`;
}

/** Shows Jjodel's ConfirmDialog (default buttons Confirm and Cancel) in a root of its own; resolves with the answer. */
function confirmInDialog(title: string, message: string): Promise<boolean> {
    return new Promise((resolve) => {
        const host = document.createElement('div');
        host.className = 'mlm-confirm-host';
        document.body.appendChild(host);
        const root = createRoot(host);
        let settled = false;
        const done = (answer: boolean) => {
            if (settled) return;
            settled = true;
            root.unmount();
            host.remove();
            resolve(answer);
        };
        root.render(React.createElement(ConfirmDialog, { isOpen: true, title, message, onConfirm: () => done(true), onCancel: () => done(false) }));
    });
}

/** The vertices at the ends of a canvas edge (its D-record's start and end), or [] when it has none. */
function edgeEnds(edgeId: Id): Id[] {
    const d = idl()[edgeId];
    return [d?.start, d?.end].map((x) => pointerOf(x)).filter((x): x is Id => !!x);
}

/** Selects the canvas node of an element (JjodelEvents.SELECT_NODE, which EditorV2 listens to). */
export function selectOnCanvas(modelId: Id, elementId: Id): void {
    window.dispatchEvent(new CustomEvent(JjodelEvents.SELECT_NODE, { detail: { nodeId: vertexOf(elementId) ?? elementId, modelId } }));
}

/** The delete of a selection that includes nodes (runs in the background; onDeleteRequest has already returned). */
async function deleteSelection(modelId: Id, nodeIds: readonly string[], edgeIds: readonly string[]): Promise<void> {
    const elements = resolveElementIds(nodeIds, idl());
    if (elements.some((x) => idl()[x]?.className === 'DEnumerator')) {
        U.alert('i', ENUM_DELETE_NOTE);
        return;
    }
    const requested = elements.map((x) => String(idl()[x]?.name ?? x));
    const level = elements.some((x) => mlmClassOf(x) === 'Model');
    const confirm = (_s: DeletePlan['summary'], others: readonly string[]) => confirmInDialog('Delete with instances', cascadeMessage(requested, others, level));
    const vertices = new Set(elements.map((x) => vertexOf(x)).filter((x): x is Id => !!x));
    // Selected edges that touch none of the deleted nodes stay (those that do go with them).
    const deletedVertices = (): Set<Id> => new Set([...vertices].filter((v) => !idl()[v]));
    const r = await deleteWithCascade(modelId, elements, confirm);
    if (!r.ok) {
        if (r.message !== DELETE_CANCELLED) U.alert('w', r.message);
        return;
    }
    const gone = deletedVertices();
    if (edgeIds.some((e) => !edgeEnds(e).some((v) => gone.has(v)))) U.alert('i', EDGE_DELETE_NOTE);
}

export function mlmHostHooks(modelId: Id, ui: { openInstantiate(clabjectId: Id): void; openAddAttribute(clabjectId: Id): void }): EditorV2HostHooks {
    return {
        hidePalette: true,
        disableDuplicate: true,
        nodeMenuItems: (nodeId, defaults) => {
            const el = resolveElementIds([nodeId], idl())[0];
            if (!el || mlmClassOf(el) !== 'Clabject') return withoutCreateItems(defaults);
            const busy = isExecuting();
            return [
                { label: MLM_NODE_MENU.instantiate, icon: 'bi-box-arrow-in-down', disabled: busy, onClick: () => ui.openInstantiate(el) },
                { label: MLM_NODE_MENU.addAttribute, icon: 'bi-plus-circle', disabled: busy, onClick: () => ui.openAddAttribute(el) },
                { label: MLM_NODE_MENU.delete, icon: 'bi-trash', danger: true, disabled: busy, onClick: () => { void deleteSelection(modelId, [nodeId], []); } },
            ];
        },
        onDeleteRequest: (nodeIds, edgeIds) => {
            void deleteSelection(modelId, nodeIds, edgeIds);
            return true;
        },
        onEdgeDeleteRequest: () => {
            U.alert('i', EDGE_DELETE_NOTE);
            return true;
        },
    };
}
