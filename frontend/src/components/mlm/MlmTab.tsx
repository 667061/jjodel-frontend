/**
 * The MLM tab of a deep model (architecture §6.1, §6.3; thesis plan Task 16). It repeats the graph bootstrap of
 * ModelTab.tsx:28-37 and the flow branch of EditorSwitch.tsx:130-141 (accepted call 8: about 30 lines instead of edits
 * to two more shared files), and renders the shared EditorV2 canvas next to the MLM column.
 * Host hooks in this slice: the palette is off (FR-11.1) and so are Duplicate, copy and paste (§6.3; Elias, 2026-11-25).
 * The node menu, the delete takeover and the level layout come in S5 and S7.
 */
import React, { ReactElement } from 'react';
import { connect } from 'react-redux';
import { Constructors, DGraph, DPointerTargetable, LGraph, LModel } from '../../joiner';
import type { DModel, DState, Pointer } from '../../joiner';
import { EditorV2 } from '../editor-v2/EditorV2';
import { ActiveEditorProvider } from '../editor-v2/ActiveEditorContext';
import type { EditorV2HostHooks } from '../editor-v2/hostHooks';
import { MlmColumn } from './MlmColumn';
import '../abstract/tabs/EditorSwitch.scss';

/** One object for the life of the module, so EditorV2 sees the same hooks on every render. */
const MLM_HOST_HOOKS: EditorV2HostHooks = { hidePalette: true, disableDuplicate: true };

interface OwnProps { modelid: Pointer<DModel, 1, 1, LModel> }
interface StateProps { model: LModel; graph?: LGraph }
type AllProps = OwnProps & StateProps;

function MlmTabComponent(props: AllProps): JSX.Element {
    const { model, graph } = props;
    if (!model) return <>closed tab</>;
    if (!graph) {
        // ModelTab.tsx:28-37: create the graph of the model once, then wait for it.
        const graphid = Constructors.DGraph_makeID(model.id);
        if (!DPointerTargetable.pendingCreation[graphid]) DGraph.new(0, model.id);
        return (<div style={{ width: '100%', height: '100%', display: 'flex' }}>
            <span style={{ margin: 'auto' }}>Building the Graph...</span>
        </div>);
    }
    return (
        <div className="mlm-tab w-100 h-100" style={{ display: 'flex', overflow: 'hidden' }}>
            {/* Left of the canvas: on the right, Jjodel's floating panel covers it (Elias, C16.1, 2026-11-30). */}
            <MlmColumn modelid={model.id} />
            <div style={{ flex: '1 1 auto', minWidth: 0, height: '100%' }}>
                {/* EditorSwitch.tsx:130-141, the flow branch with a viewpoint */}
                <ActiveEditorProvider>
                    <div className="editor-switch-container">
                        <div className="editor-switch-stage">
                            <EditorV2 modelid={model.id} hasViewpoint hostHooks={MLM_HOST_HOOKS} />
                        </div>
                    </div>
                </ActiveEditorProvider>
            </div>
        </div>
    );
}

function mapStateToProps(state: DState, ownProps: OwnProps): StateProps {
    const ret: StateProps = {} as any;
    ret.model = LModel.fromPointer(ownProps.modelid);
    // ModelTab.tsx:55-61
    const graphs: DGraph[] = DGraph.fromPointer(state.graphs);
    const own = graphs.filter((g) => g.model === ownProps.modelid && (g as any).graphStyle !== 'v2-flow');
    if (own.length > 0) ret.graph = LGraph.fromPointer(own[0].id);
    return ret;
}

const MlmTabConnected = connect<StateProps, {}, OwnProps, DState>(mapStateToProps)(MlmTabComponent);

export const MlmTab = (props: OwnProps): ReactElement => <MlmTabConnected {...props} />;
export default MlmTab;
