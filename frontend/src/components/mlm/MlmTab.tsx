/**
 * The MLM tab (architecture §6.1; plan Task 16): the shared EditorV2 canvas next to the MLM column.
 * It repeats the graph bootstrap of `ModelTab.tsx` (create the model's graph with DGraph.new when it is missing) and
 * the flow branch of `EditorSwitch.tsx` (ActiveEditorProvider and the stage divs), about 30 lines, instead of
 * editing those two shared files (§6.1, accepted call 8). `open2` dispatches EDITOR_TYPE_CHANGE for it, as for any
 * model tab, so Jjodel's own panels follow it.
 */
import React from 'react';
import { connect } from 'react-redux';
import { Constructors, DGraph, DPointerTargetable, LGraph, LModel } from '../../joiner';
import type { DModel, DState, Pointer } from '../../joiner';
import ContextMenu from '../contextMenu/ContextMenu';
import { EditorV2 } from '../editor-v2/EditorV2';
import { ActiveEditorProvider } from '../editor-v2/ActiveEditorContext';
import type { EditorV2HostHooks } from '../editor-v2/hostHooks';
import '../abstract/tabs/EditorSwitch.scss';
import { MlmColumn } from './MlmColumn';
import { mlmHostHooks, selectOnCanvas } from './mlmHostHooks';

/** §6.3: the MLM node menu, the delete takeover and the edge note (S5), no palette of linguistic metaclasses
 *  (FR-11.1), and no Duplicate, copy or paste (Elias, 2026-11-25); the level layout comes in S7. One object per
 *  model, kept across renders, so the editor does not get a new object on every render. Until slice S6 the menu's
 *  "Instantiate…" and "Add attribute…" only select the clabject (S6 opens the column's forms). */
const hooksByModel = new Map<string, EditorV2HostHooks>();
function hooksFor(modelId: string): EditorV2HostHooks {
    let hooks = hooksByModel.get(modelId);
    if (!hooks) {
        const select = (clabjectId: string) => selectOnCanvas(modelId, clabjectId);
        hooks = mlmHostHooks(modelId, { openInstantiate: select, openAddAttribute: select });
        hooksByModel.set(modelId, hooks);
    }
    return hooks;
}

interface OwnProps { modelid: Pointer<DModel, 1, 1, LModel> }
interface StateProps { model?: LModel; graph?: LGraph }
type AllProps = OwnProps & StateProps;

function MlmTabComponent({ model, graph }: AllProps): JSX.Element {
    if (!model) return <>closed tab</>;
    // Graph bootstrap, as ModelTab.tsx.
    if (!graph) {
        const graphid = Constructors.DGraph_makeID(model.id);
        if (!DPointerTargetable.pendingCreation[graphid]) DGraph.new(0, model.id);
        return (
            <div style={{ width: '100%', height: '100%', display: 'flex' }}>
                <span style={{ margin: 'auto' }}>Building the Graph...</span>
            </div>
        );
    }
    return (
        <div className="mlm-tab w-100 h-100" style={{ display: 'flex', overflow: 'hidden' }}>
            <ContextMenu graph={graph.id} />
            {/* Left of the canvas, where the hidden palette would be: on the right, Jjodel's floating panel covers it (choice C4). */}
            <MlmColumn modelid={model.id} />
            {/* The flow branch of EditorSwitch.tsx. */}
            <div style={{ flex: '1 1 auto', minWidth: 0, height: '100%' }}>
                <ActiveEditorProvider>
                    <div className="editor-switch-container">
                        <div className="editor-switch-stage">
                            <EditorV2 modelid={model.id} hasViewpoint hostHooks={hooksFor(model.id)} />
                        </div>
                    </div>
                </ActiveEditorProvider>
            </div>
        </div>
    );
}

function mapStateToProps(state: DState, ownProps: OwnProps): StateProps {
    const ret: StateProps = {};
    ret.model = LModel.fromPointer(ownProps.modelid);
    const graphs: DGraph[] = DGraph.fromPointer(state.graphs);
    const own = graphs.filter((g) => g.model === ownProps.modelid && (g as unknown as { graphStyle?: string }).graphStyle !== 'v2-flow');
    if (own.length > 0) ret.graph = LGraph.fromPointer(own[0].id);
    return ret;
}

export const MlmTab = connect<StateProps, {}, OwnProps, DState>(mapStateToProps)(MlmTabComponent);
export default MlmTab;
