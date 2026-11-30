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

/** §6.3: no palette of linguistic metaclasses (FR-11.1), and no Duplicate, copy or paste (Elias, 2026-11-25).
 *  The node menu, the delete takeover and the level layout come in slices S5 and S7. One constant, so the editor
 *  gets the same object on every render. */
const MLM_TAB_HOOKS: EditorV2HostHooks = { hidePalette: true, disableDuplicate: true };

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
                            <EditorV2 modelid={model.id} hasViewpoint hostHooks={MLM_TAB_HOOKS} />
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
