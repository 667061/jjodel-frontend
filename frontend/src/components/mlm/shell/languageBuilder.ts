/**
 * The MLM language builder and the MLM project kind (architecture §3.1, §3.2, §3.3, §5.1; thesis plan Task 15).
 *
 * Build on first open (Task 15 probe, 2026-11-30 [M]: the dashboard store has no Jjodel primitive types, so the
 * language can only be built inside the open project; the plan's `pendingBuild` fallback; Elias, C15.3 (A)).
 * `createMlmProject` creates the project, records a `pendingBuild` marker with the deep model's name (localStorage, C15.4), and
 * opens it. Opening reloads the page (R.navigate, U.tsx:131-142), so the listener at the end of this file (on
 * PROJECT_OPEN_CHANGED; Elias, C15.2) builds once the project has loaded and opens the deep model in its tab.
 * A build that fails halfway shows an error and keeps the half-built project (Elias, Q15.3).
 * Classes, features and views are looked up by name or by the ids returned here; ids differ on every build (T2.1 §9).
 */
import {
    DViewElement, DViewPoint, LPointerTargetable, LProject, R, Selectors, SetFieldAction, store,
} from '../../../joiner';
import type { DState, LModel } from '../../../joiner';
import { ProjectsApi } from '../../../api/persistance';
import { createM1, createM2 } from '../../../pages/components/Navbar';
import { createInstance } from '../../editor-v2/hooks/createAdapter';
import { validateIR } from '../../editor-v2/viewpoint/ir/irValidate';
import type { AnyViewIR } from '../../editor-v2/viewpoint/ir/irTypes';
import { activateViewpoint } from '../../../utils/lastViewpoint';
import { toast } from '../../Toast/toastDispatch';
import { JjodelEvents } from '../../../events/registry';
import DockManager from '../../abstract/DockManager';
import { LANGUAGE_CLASSES, MLM_LANGUAGE, MLM_LANGUAGE_NAME, MLM_LANGUAGE_VERSION, MLM_TYPES_PACKAGE } from '../../../model/mlm/languageSpec';
import { MLM_VIEWPOINT_NAME, MLM_VIEWS } from '../../../model/mlm/viewpointSpec';
import type { Id } from '../../../model/mlm/types';
import { writeMarker } from './mlmMarker';
import { waitUntil } from './settle';

export interface MlmBuild { metamodelId: Id; deepModelId: Id; topLevelId: Id; viewpointId: Id; packageId: Id }
type ProjectForm = { name: string; description: string; type: 'private' | 'public' | 'collaborative' };

const L = (id: Id): any => LPointerTargetable.fromPointer(id as any);
const raw = (id: Id): any => (store.getState() as DState).idlookup?.[id];

/** The Jjodel classifier id for a ClassSpec type name: a primitive, EObject, or a class of the language. */
function typeIdOf(type: string, classIds: ReadonlyMap<string, Id>): Id {
    const own = classIds.get(type);
    if (own) return own;
    const d: any = type === 'EObject' ? Selectors.getDefaultEcoreClass('EObject' as any) : Selectors.getPrimitiveType(type as any);
    const id = d ? (LPointerTargetable.from(d) as any)?.id as Id | undefined : undefined;
    if (!id) throw new Error(`no Jjodel classifier for type ${type}`);
    return id as Id;
}

/** The id of the record in `list` (ids) whose raw `name` is `name`. Reads raw records: an L-proxy held across an await
 *  can be stale (measured 2026-11-30: `pkg.classes` stayed [] while the raw package listed the class). */
const named = (list: unknown, name: string): Id | undefined => (Array.isArray(list) ? list : []).find((id: Id) => raw(id)?.name === name);

async function buildMetamodel(project: LProject): Promise<{ metamodelId: Id; classIds: Map<string, Id> }> {
    const pid = project.id as Id;
    const before = new Set<string>(raw(pid)?.metamodels ?? []);
    createM2(L(pid), MLM_LANGUAGE_NAME);
    const metamodelId = await waitUntil(() => (raw(pid)?.metamodels ?? []).find((m: Id) => !before.has(m) && (raw(m)?.packages ?? []).length === 1) as Id | undefined,
        'the language metamodel');
    const pkgId = raw(metamodelId).packages[0] as Id;
    const classIds = new Map<string, Id>();
    for (const c of LANGUAGE_CLASSES) {
        L(pkgId).addClass(c.name, false, c.abstract);
        classIds.set(c.name, await waitUntil(() => named(raw(pkgId)?.classes, c.name), `class ${c.name}`));
    }
    for (const c of LANGUAGE_CLASSES) {
        if (c.extends.length === 0) continue;
        const id = classIds.get(c.name)!;
        const supers = c.extends.map((s) => classIds.get(s)!);
        L(id).extends = supers;
        await waitUntil(() => supers.every((s) => (raw(id)?.extends ?? []).includes(s)), `${c.name} extends ${c.extends.join(', ')}`);
    }
    for (const c of LANGUAGE_CLASSES) {
        const clsId = classIds.get(c.name)!;
        for (const a of c.attributes) {
            L(clsId).addAttribute(a.name, typeIdOf(a.type, classIds));
            const attrId = await waitUntil(() => named(raw(clsId)?.attributes, a.name), `attribute ${c.name}.${a.name}`);
            L(attrId).lowerBound = a.lower;
            await waitUntil(() => raw(attrId)?.lowerBound === a.lower, `lower bound of ${c.name}.${a.name}`);
        }
        for (const r of c.references) {
            L(clsId).addReference(r.name, typeIdOf(r.type, classIds));
            const refId = await waitUntil(() => named(raw(clsId)?.references, r.name), `reference ${c.name}.${r.name}`);
            L(refId).upperBound = r.upper;
            if (r.containment) L(refId).composition = true;
            await waitUntil(() => raw(refId)?.upperBound === r.upper && (!r.containment || raw(refId)?.composition === true), `bounds of ${c.name}.${r.name}`);
        }
    }
    writeMarker(L(metamodelId), { language: MLM_LANGUAGE, version: MLM_LANGUAGE_VERSION, role: 'language' });
    await waitUntil(() => raw(metamodelId)?._state?.mlm?.role === 'language', 'the language marker');
    return { metamodelId, classIds };
}

/** The MLM viewpoint (architecture §3.3): one view per MLM_VIEWS entry, with irVersion, exclusive and the metaclass pin. */
async function buildViewpoint(project: LProject, classIds: ReadonlyMap<string, Id>): Promise<Id> {
    const vp = DViewPoint.newVP(MLM_VIEWPOINT_NAME, (d: any) => { d.isExclusiveView = true; d.viewpointType = 'syntax'; });
    await waitUntil(() => raw(vp.id), 'the MLM viewpoint');
    MLM_VIEWS.forEach((spec, i) => {
        const classId = classIds.get(spec.appliesTo)!;
        const ir = { ...(spec.ir as object), irVersion: 'ir-1.0', exclusive: true, authoringMetaclassPins: { [spec.appliesTo]: classId } } as unknown as AnyViewIR;
        const v = validateIR(`mlm-view-${i}`, ir);
        if (!v.ok) throw new Error(`MLM view ${(spec.ir as any).label} is not valid IR: ${v.error}`);
        DViewElement.new2((spec.ir as any).label, '', vp, (d: any) => {
            d.oclCondition = `context DObject inv: self.instanceof.id = '${classId}'`;
            d.appliableToClasses = ['DObject'];
            d.appliableTo = spec.kind === 'row' ? 'Field' : 'Vertex';
            d.css_MUST_RECOMPILE = true;
            d.ir = ir;
        }, true);
    });
    // activateViewpoint writes project.activeViewpoint only for the open project (lastViewpoint.ts:59); on the
    // dashboard the new project is not open, so that field is written here.
    activateViewpoint(vp.id);
    if (LProject.getProject?.()?.id !== project.id) SetFieldAction.new(project.id, 'activeViewpoint', vp.id, '', true);
    return vp.id as Id;
}

export async function buildMlmLanguage(project: LProject, deepModelName: string): Promise<MlmBuild> {
    const pid = project.id as Id;
    const { metamodelId, classIds } = await buildMetamodel(project);
    // createM2 opens the new metamodel in a tab (Navbar.tsx:90) before its marker exists; the language is not edited
    // in a tab (architecture §3.2), and the MLM tab is the only editor tab after creation (Elias, Q15.2).
    DockManager.closeTab(metamodelId);
    const before = new Set<string>(raw(pid)?.models ?? []);
    createM1(L(pid), L(metamodelId), false, deepModelName);
    const deepModelId = await waitUntil(() => (raw(pid)?.models ?? []).find((m: Id) => !before.has(m)) as Id | undefined, 'the deep model');
    writeMarker(L(deepModelId), { language: MLM_LANGUAGE, version: MLM_LANGUAGE_VERSION, role: 'deepModel' });
    await waitUntil(() => raw(deepModelId)?._state?.mlm?.role === 'deepModel', 'the deep-model marker');
    const created = createInstance(deepModelId, 'Model', null, null, { name: 'O0', level: 0 });
    if (!created.ok || !created.id) throw new Error(`O0 was not created: ${created.reason ?? 'no id'}`);
    const topLevelId = created.id as Id;
    await waitUntil(() => (raw(topLevelId)?.features ?? []).length > 0, 'the slots of O0');
    L(deepModelId).addPackage(MLM_TYPES_PACKAGE);
    const packageId = await waitUntil(() => (Object.values((store.getState() as DState).idlookup ?? {}) as any[])
        .find((d: any) => d?.className === 'DPackage' && d.father === deepModelId && d.name === MLM_TYPES_PACKAGE)?.id as Id | undefined, `package ${MLM_TYPES_PACKAGE}`);
    const viewpointId = await buildViewpoint(project, classIds);
    return { metamodelId, deepModelId, topLevelId, viewpointId, packageId };
}

// ---- The project kind -------------------------------------------------------------------------------------------

/** The pendingBuild marker of a new MLM project until its first open builds it (plan Task 15 Step 1 fallback; Elias,
 *  C15.3 and C15.4 (A'), 2026-11-30). It lives in localStorage under the project id, not in the project: a new project
 *  gets Jjodel's primitive types only when it is first opened with an empty state, and saving it from the dashboard to
 *  store a marker would give it a state without them [M]. Survives a closed tab, in the same browser. The deep model's
 *  name travels with it (Q15.1). */
const PENDING_PREFIX = 'jjodel.mlm.pendingBuild.';
interface PendingBuild { language: typeof MLM_LANGUAGE; version: number; role: 'pendingBuild'; deepModelName: string }

const dProjectIds = (): Set<string> => new Set((Object.values((store.getState() as DState).idlookup ?? {}) as any[])
    .filter((d: any) => d?.className === 'DProject').map((d: any) => d.id));

function setPending(projectId: Id, marker: PendingBuild | undefined): void {
    try {
        if (marker) localStorage.setItem(PENDING_PREFIX + projectId, JSON.stringify(marker));
        else localStorage.removeItem(PENDING_PREFIX + projectId);
    } catch { /* storage unavailable: the project opens unbuilt */ }
}

function pendingOf(projectId: Id): PendingBuild | null {
    try {
        const m = JSON.parse(localStorage.getItem(PENDING_PREFIX + projectId) || 'null');
        return m && m.language === MLM_LANGUAGE && m.role === 'pendingBuild' && typeof m.deepModelName === 'string' ? m as PendingBuild : null;
    } catch { return null; }
}

/** Creates the project as ProjectsApi.create does, records its pendingBuild marker with the deep model's name, and
 *  opens it; the first open builds it (`buildPendingProject`). Returns the project id. Offline mode is the measured path. */
export async function createMlmProject(form: ProjectForm): Promise<Id> {
    const before = dProjectIds();
    await ProjectsApi.create(form.type, form.name, [], []);
    const projectId = await waitUntil(() => [...dProjectIds()].find((id) => !before.has(id)) as Id | undefined, 'the new project');
    setPending(projectId, { language: MLM_LANGUAGE, version: MLM_LANGUAGE_VERSION, role: 'pendingBuild', deepModelName: form.name });
    R.navigate(`/project?id=${projectId}`, true);
    return projectId;
}

let building = false;
/**
 * When the open project carries the `pendingBuild` marker: clears it (one shot), builds the language and the deep
 * model, saves, and opens the deep model in its tab (Q15.2: the only editor tab). A build that fails halfway shows an
 * error and keeps the half-built project (Q15.3). Does nothing for any other project.
 */
export async function buildPendingProject(): Promise<void> {
    if (building) return;
    building = true;
    try {
        const projectId = await waitUntil(() => (!ProjectsApi.isLoading && LProject.getProject?.()?.id) as Id | undefined, 'the project to load', 30000)
            .catch(() => undefined);
        const pending = projectId ? pendingOf(projectId) : null;
        if (!projectId || !pending) return;
        setPending(projectId, undefined);
        const project = L(projectId) as LProject;
        let build: MlmBuild;
        try {
            build = await buildMlmLanguage(project, pending.deepModelName);
        } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            console.error('[mlm] the MLM language could not be built', e);
            try { await ProjectsApi.save(L(projectId), { silent: true }); } catch { /* the toast below is the message */ }
            toast.error(`The MLM language could not be built (${msg}). The project "${project.name}" was kept as it is.`, 'MLM project');
            return;
        }
        await ProjectsApi.save(L(projectId), { silent: true });
        const model = await waitUntil(() => (DockManager.dock && raw(build.deepModelId) ? L(build.deepModelId) as LModel : undefined), 'the dock', 30000);
        await DockManager.open2(model);
    } finally {
        building = false;
    }
}

if (typeof window !== 'undefined') {
    window.addEventListener(JjodelEvents.PROJECT_OPEN_CHANGED, () => { void buildPendingProject(); });
}
