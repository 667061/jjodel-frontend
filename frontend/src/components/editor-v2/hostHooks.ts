/**
 * hostHooks.ts -- the optional `hostHooks` prop of EditorV2, and three helper functions its use sites call
 * (applyNodeMenu, hostTakesDelete, hostTakesEdgeDelete).
 *
 * A host tab that renders the shared EditorV2 canvas can, through this one optional prop, replace a
 * node's context menu, take over deletes of nodes and of edges, hide the palette, replace the automatic layout, and
 * turn off duplicating outside the node menu. Without the prop every code path in EditorV2 is the
 * existing one.
 *
 * Type-only imports, so this module (and its test) loads in node Vitest without the editor.
 */
import type { Node, Edge } from '@xyflow/react';
import type { ContextMenuItem } from './ContextMenu';

export interface EditorV2HostHooks {
  /** Extra or replacement items for a node's context menu; receives Jjodel's default items. */
  nodeMenuItems?: (nodeId: string, defaults: ContextMenuItem[]) => ContextMenuItem[];
  /** Called before any delete whose selection has a node, with the selected node ids and the selected edge ids (objects
   *  drawn as edges excluded): the Delete/Backspace keys, the toolbar's delete, cut (Ctrl+X) and the multi-node menu's
   *  "Delete N nodes" (all through deleteSelected), and the node menu's "Delete" (deleteNode, no edge ids). Return true
   *  when the host has taken over: EditorV2 then deletes nothing of that call. (Edge ids added 2026-11-26, Elias;
   *  architecture §6.3.) */
  onDeleteRequest?: (nodeIds: readonly string[], edgeIds: readonly string[]) => boolean;
  /** Called before a delete of edges only: a selection with edges and no node (keys, toolbar, cut; deleteSelected) and
   *  the edge menu's "Delete reference" / "Delete inheritance" (deleteEdge), with the edge ids. Not called by the menu of
   *  an object drawn as an edge, nor by a ghost-target chip's "Delete reference" (a reference row, not an edge). Return
   *  true when the host has taken over: EditorV2 then deletes nothing. (Added 2026-11-26, Elias.) */
  onEdgeDeleteRequest?: (edgeIds: readonly string[]) => boolean;
  /** Hide the palette of metaclasses. */
  hidePalette?: boolean;
  /** Replace the ELK layout used on open and by the toolbar's Auto layout. */
  layout?: (nodes: Node[], edges: Edge[]) => Promise<Node[]>;
  /** Turn off duplicating outside the node menu: the toolbar's Duplicate is not shown, and the copy and paste keys do nothing.
   *  (The node menu's Duplicate is dropped by the host itself, through nodeMenuItems.) Added 2026-11-25, Elias (0014 amendment). */
  disableDuplicate?: boolean;
}

/** The node menu after the host hook: the defaults, unchanged, when there is no hook. */
export function applyNodeMenu(hooks: EditorV2HostHooks | undefined, nodeId: string, defaults: ContextMenuItem[]): ContextMenuItem[] {
  return hooks?.nodeMenuItems ? hooks.nodeMenuItems(nodeId, defaults) : defaults;
}

/** True when the host takes over the delete of these nodes (and these selected edges): false when there is no hook or no
 *  node id (the hook is then not called); otherwise the hook's answer. */
export function hostTakesDelete(hooks: EditorV2HostHooks | undefined, nodeIds: readonly string[], edgeIds: readonly string[] = []): boolean {
  if (!hooks?.onDeleteRequest || nodeIds.length === 0) return false;
  return hooks.onDeleteRequest(nodeIds, edgeIds) === true;
}

/** True when the host takes over the delete of these edges: false when there is no hook or no edge id (the hook is then
 *  not called); otherwise the hook's answer. */
export function hostTakesEdgeDelete(hooks: EditorV2HostHooks | undefined, edgeIds: readonly string[]): boolean {
  if (!hooks?.onEdgeDeleteRequest || edgeIds.length === 0) return false;
  return hooks.onEdgeDeleteRequest(edgeIds) === true;
}
