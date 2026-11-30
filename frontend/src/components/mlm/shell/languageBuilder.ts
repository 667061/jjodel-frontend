/**
 * The MLM language and the MLM project kind (architecture §3.1, §3.2; plan Task 15).
 *
 * `buildMlmLanguage` runs in an OPEN project. Task 15's probe measured that it cannot run on the dashboard: the
 * dashboard's store holds no primitive types and no EObject, and a project saved from the dashboard opens without its
 * M3 layer [M]. So `createMlmProject` creates the project as `ProjectsApi.create` does, keeps its id, leaves a
 * localStorage flag (it survives a closed tab, in the same browser) and enters the project (a page reload); the build
 * runs on that first open (Elias, choices C1-C3 of run S3-M0; localStorage from run S3-M3, C15.4).
 *
 * `buildMlmLanguage` creates the MLM metamodel from `LANGUAGE_CLASSES` with the L-API, marks it `language`,
 * creates the deep model with createM1 and marks it `deepModel`, creates O0 (a Model with level 0, no type, no
 * potency; FR-1.1), the `mlmTypes` package (E1) and the viewpoint `MLM` with one view per `MLM_VIEWS` entry, and
 * activates it. Classes and features are looked up by name (ids differ on every build, T2.1 §9); every step waits
 * until the store shows its result (settle.ts).
 */
import { DModel, DViewElement, DViewPoint, LModel as LModelClass, LPointerTargetable, LProject as LProjectClass, R, Selectors, SetFieldAction, store } from '../../../joiner';
import { JjodelEvents } from '../../../events/registry';
import type { LModel, LProject } from '../../../joiner';
import { ProjectsApi } from '../../../api/persistance';
import { createM1 } from '../../../pages/components/Navbar';
import { createInstance } from '../../editor-v2/hooks/createAdapter';
import { validateIR } from '../../editor-v2/viewpoint/ir/irValidate';
import { toast } from '../../Toast/toastDispatch';
import { activateViewpoint } from '../../../utils/lastViewpoint';
import { LANGUAGE_CLASSES, MLM_LANGUAGE, MLM_LANGUAGE_NAME, MLM_LANGUAGE_VERSION, MLM_TYPES_PACKAGE } from '../../../model/mlm/languageSpec';
import { MLM_VIEWPOINT_NAME, MLM_VIEWS } from '../../../model/mlm/viewpointSpec';
import type { Id } from '../../../model/mlm/types';
import { writeMarker } from './mlmMarker';
import { waitFor } from './settle';

/** localStorage key: { projectId, name } of a new MLM project whose language is built on its first open (C2, C3).
 *  Written by `createMlmProject`, read by the first-open handler, removed only after the built project was saved. */
export const MLM_OPEN_ON_LOAD_KEY = 'jjodel.mlm.openOnLoad';

/** The top level's name (BC1: O0). */
const TOP_LEVEL_NAME = 'O0';
/** The build waits longer than a single slot wait: a class with its features is several commits. */
const STEP_MS = 15000;

type Raw = Record<string, any>;
const idl = (): Record<string, Raw> => (store.getState() as unknown as { idlookup: Record<string, Raw> }).idlookup;
const L = <T>(id: Id): T => LPointerTargetable.fromPointer(id as never) as unknown as T;
const ids = (p: unknown): string[] => (Array.isArray(p) ? (p as string[]) : []);
const named = (list: unknown, name: string): Raw | undefined => ids(list).map((x) => idl()[x]).find((d) => d?.name === name);

/** Creates the project as ProjectsApi.create does and returns its id: the one DProject record it added. Not looked up
 *  by name: DProject.new renames a taken name (e.g. "Bicycle2"; review finding 1 of run S3-M0). */
async function createProjectKeepId(form: { name: string; type: 'private' | 'public' | 'collaborative' }): Promise<Id> {
    const listed = () => (Object.values(idl()) as Raw[]).filter((d) => d?.className === 'DProject').map((d) => d.id as string);
    const known = new Set(listed());
    await ProjectsApi.create(form.type, form.name, [], [], undefined);
    const added = await waitFor('the new project in the store', () => {
        const fresh = listed().filter((id) => !known.has(id));
        return fresh.length > 0 ? fresh : undefined;
    }, STEP_MS);
    if (added.length !== 1) throw new Error(`createMlmProject: expected one new project, found ${added.length}`);
    return added[0];
}

/** The Jjodel classifier of a ClassSpec type name that is not a language class: a primitive, or EObject. Throws
 *  when Jjodel has none, instead of failing later on an undefined id (run S3-M3). */
function classifierId(type: string): Id {
    const d = (type === 'EObject' ? Selectors.getDefaultEcoreClass('EObject' as never) : Selectors.getPrimitiveType(type as never)) as unknown as Raw | undefined;
    const id = d?.id as Id | undefined;
    if (!id) throw new Error(`buildMlmLanguage: no Jjodel classifier for type ${type}`);
    return id;
}

/** Adds the classes, then their features, supertypes and abstract flags, of LANGUAGE_CLASSES to the package. */
async function buildClasses(pkgId: Id): Promise<Map<string, Id>> {
    const cls = new Map<string, Id>();
    for (const c of LANGUAGE_CLASSES) {
        L<{ addClass: (n: string) => unknown }>(pkgId).addClass(c.name);
        cls.set(c.name, (await waitFor(`class ${c.name}`, () => named(idl()[pkgId]?.classes, c.name), STEP_MS)).id);
    }
    for (const c of LANGUAGE_CLASSES) {
        const id = cls.get(c.name)!;
        const lc = L<Raw>(id);
        for (const a of c.attributes) {
            lc.addAttribute(a.name, cls.get(a.type) ?? classifierId(a.type));
            const d = await waitFor(`attribute ${c.name}.${a.name}`, () => named(idl()[id]?.attributes, a.name), STEP_MS);
            const la = L<Raw>(d.id);
            la.lowerBound = a.lower;
            la.upperBound = 1;
        }
        for (const r of c.references) {
            lc.addReference(r.name, cls.get(r.type) ?? classifierId(r.type));
            const d = await waitFor(`reference ${c.name}.${r.name}`, () => named(idl()[id]?.references, r.name), STEP_MS);
            const lr = L<Raw>(d.id);
            lr.lowerBound = 0;
            lr.upperBound = r.upper;
            if (r.containment) lr.composition = true;
        }
        if (c.abstract) lc.abstract = true;
        if (c.extends.length) lc.extends = c.extends.map((s) => cls.get(s)!);
    }
    // Every write has landed: bounds, containment, supertypes and abstract flags read back from the store.
    await waitFor('the language classes settled', () => LANGUAGE_CLASSES.every((c) => {
        const d = idl()[cls.get(c.name)!];
        if (!d || !!d.abstract !== c.abstract) return false;
        if (ids(d.extends).length !== c.extends.length) return false;
        return c.references.every((r) => {
            const dr = named(d.references, r.name);
            return dr && dr.upperBound === r.upper && (!r.containment || dr.composition === true || dr.containment === true);
        }) && c.attributes.every((a) => named(d.attributes, a.name)?.lowerBound === a.lower);
    }), STEP_MS);
    return cls;
}

/** The viewpoint MLM, a syntax viewpoint, with one view per MLM_VIEWS entry pinned to the language's classes; attached
 *  to the project. Each view is set up as `createViewInWorkbench` sets up an IR view of a class
 *  (utils/lastViewpoint.ts): an OCL condition on the class, `css_MUST_RECOMPILE`, and no JSX template, since the view
 *  renders through its IR. Its `appliableTo` follows its IR kind (a row is a 'Field', view.tsx appliableToForIRKind). */
async function buildViewpoint(projectId: Id, cls: Map<string, Id>): Promise<Id> {
    const viewpoints = () => (Object.values(idl()) as Raw[]).filter((d) => d?.className === 'DViewPoint');
    const before = new Set(viewpoints().map((d) => d.id as string));
    DViewPoint.newVP(MLM_VIEWPOINT_NAME, (d) => {
        (d as unknown as Raw).isExclusiveView = true;
        (d as unknown as Raw).viewpointType = 'syntax';
    }, true);
    const vpId = await waitFor('the MLM viewpoint', () => viewpoints().find((d) => !before.has(d.id) && d.name === MLM_VIEWPOINT_NAME)?.id as Id | undefined, STEP_MS);
    // DViewPoint.newVP attaches the viewpoint to LProject.getProject() (joiner/classes.ts Constructors.DViewPoint). The
    // build runs in the open project, so this is a guard only: attach it when it is missing.
    if (!ids(idl()[projectId]?.viewpoints).includes(vpId)) SetFieldAction.new(projectId as never, 'viewpoints', vpId, '+=', true);
    const father = await waitFor('the MLM viewpoint record', () => idl()[vpId], STEP_MS);
    MLM_VIEWS.forEach((spec, i) => {
        const base = spec.ir as Raw;
        const classId = cls.get(spec.appliesTo)!;
        const ir = {
            ...base,
            irVersion: spec.kind === 'row' ? 'ir-1.0' : 'ir-1.2',
            ...(spec.kind === 'vertex' ? { exclusive: true } : {}),
            authoringMetaclassPins: { [spec.appliesTo]: classId },
        };
        const v = validateIR(`mlm-view-${i}`, ir as never);
        if (!v.ok) throw new Error(`buildMlmLanguage: the MLM view '${base.label}' is not valid IR: ${v.error}`);
        DViewElement.new2(String(base.label ?? `MLM ${spec.appliesTo}`), '', father as never, (d) => {
            const r = d as unknown as Raw;
            r.oclCondition = `context DObject inv: self.instanceof.id = '${classId}'`;
            r.appliableToClasses = ['DObject'];
            r.appliableTo = spec.kind === 'row' ? 'Field' : 'Vertex';
            r.css_MUST_RECOMPILE = true;
            r.ir = ir;
        }, true);
    });
    await waitFor('the MLM views', () => (Object.values(idl()) as Raw[]).filter((d) => d?.className === 'DViewElement' && d.viewpoint === vpId && d.id !== vpId && d.ir).length === MLM_VIEWS.length
        && ids(idl()[projectId]?.viewpoints).includes(vpId), STEP_MS);
    return vpId;
}

/** createM2 (pages/components/Navbar.tsx) without its open2 and activity log: the language metamodel opens no tab (§3.2). */
function createLanguageMetamodel(pid: Id): void {
    const project = L<Raw>(pid);
    const dModel = DModel.new(MLM_LANGUAGE_NAME, undefined, true);
    const lModel = LModelClass.fromD(dModel) as unknown as Raw;
    project.metamodels = [...project.metamodels, lModel];
    project.graphs = [...project.graphs, lModel.node];
    const dPackage = lModel.addChild('package');
    L<Raw>((dPackage as Raw).id).name = 'default';
}

/** Builds the MLM language, the deep model and its viewpoint into `project`, which must be the open project (§3.2 step 2). */
export async function buildMlmLanguage(project: LProject, deepModelName: string): Promise<{ metamodelId: Id; deepModelId: Id; topLevelId: Id; viewpointId: Id; packageId: Id }> {
    const pid = project.id as Id;
    const mmBefore = new Set(ids(idl()[pid]?.metamodels));
    createLanguageMetamodel(pid);
    const metamodelId = await waitFor('the MLM metamodel', () => ids(idl()[pid]?.metamodels).find((m) => !mmBefore.has(m) && ids(idl()[m]?.packages).length === 1), STEP_MS);
    writeMarker(L<LModel>(metamodelId), { language: MLM_LANGUAGE, version: MLM_LANGUAGE_VERSION, role: 'language' });
    const cls = await buildClasses(ids(idl()[metamodelId].packages)[0]);

    const mBefore = new Set(ids(idl()[pid]?.models));
    createM1(L<LProject>(pid), L<LModel>(metamodelId), false, deepModelName);
    const deepModelId = await waitFor('the deep model', () => ids(idl()[pid]?.models).find((m) => !mBefore.has(m)), STEP_MS);
    writeMarker(L<LModel>(deepModelId), { language: MLM_LANGUAGE, version: MLM_LANGUAGE_VERSION, role: 'deepModel' });

    const created = createInstance(deepModelId, 'Model', null, null, { name: TOP_LEVEL_NAME, level: 0 }) as { ok: boolean; reason?: string };
    if (!created.ok) throw new Error(`buildMlmLanguage: O0 was not created: ${created.reason}`);
    const topLevelId = await waitFor('O0', () => {
        const o = named(idl()[deepModelId]?.objects, TOP_LEVEL_NAME);
        const level = o && ids(o.features).map((v) => idl()[v]).find((v) => idl()[v?.instanceof]?.name === 'level');
        return level && (level.values ?? []).length === 1 ? (o!.id as Id) : undefined;
    }, STEP_MS);

    L<{ addPackage: (n: string) => unknown }>(deepModelId).addPackage(MLM_TYPES_PACKAGE);
    const packageId = (await waitFor('the mlmTypes package', () => named(idl()[deepModelId]?.packages, MLM_TYPES_PACKAGE), STEP_MS)).id as Id;

    const viewpointId = await buildViewpoint(pid, cls);
    activateViewpoint(viewpointId);
    await waitFor('the active viewpoint', () => idl()[pid]?.activeViewpoint === viewpointId && (store.getState() as unknown as Raw).viewpoint === viewpointId, STEP_MS);
    // Both markers read back from the store.
    await waitFor('the markers', () => idl()[metamodelId]?._state?.mlm?.role === 'language' && idl()[deepModelId]?._state?.mlm?.role === 'deepModel', STEP_MS);
    return { metamodelId, deepModelId, topLevelId, viewpointId, packageId };
}

let autoOpenInstalled = false;
let autoOpenRunning = false;

/** The flag of a new MLM project, or null when there is none or it is not well-formed. */
function readOpenOnLoad(): { projectId: string; name?: string } | null {
    try {
        const f = JSON.parse(localStorage.getItem(MLM_OPEN_ON_LOAD_KEY) || 'null') as { projectId?: unknown; name?: unknown } | null;
        if (!f || typeof f.projectId !== 'string' || !f.projectId) return null;
        return { projectId: f.projectId, name: typeof f.name === 'string' ? f.name : undefined };
    } catch { return null; }
}

/** The first open of a new MLM project (choices C1-C3): when the project named by the localStorage flag has
 *  loaded, build the language into it, save it (silent), clear the flag, and open the deep model with `open`.
 *  The flag is cleared only after the save, so a build that fails or is cut off by a reload is retried on the next
 *  open of the project, from its persisted state, which is still the empty project (review finding 2 of run S3-M0). */
async function runAutoOpen(open: (model: LModel) => unknown): Promise<void> {
    const flag = readOpenOnLoad();
    if (!flag) return; // the common case: no new MLM project, nothing is read from the store
    if (autoOpenRunning || ProjectsApi.isLoading || ProjectsApi.loadError) return;
    const project = LProjectClass.getProject();
    if (!project || project.id !== flag.projectId) return;
    autoOpenRunning = true;
    try {
        const built = await buildMlmLanguage(project, flag.name || String(project.name || 'Deep model'));
        await ProjectsApi.save(L<LProject>(flag.projectId), { silent: true });
        try { localStorage.removeItem(MLM_OPEN_ON_LOAD_KEY); } catch { /* storage blocked: the next open finds the language built */ }
        await open(L<LModel>(built.deepModelId));
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        console.error('[mlm] building the MLM language on the first open failed', e);
        toast.error(`The MLM language could not be built (${msg}). Reopen the project "${String(project.name ?? '')}" without saving it to build it again.`, 'MLM project');
    } finally {
        autoOpenRunning = false;
    }
}

/** Installs the first-open handler once (called by DockManager.tsx, which passes its `open2`). */
export function installMlmAutoOpen(open: (model: LModel) => unknown): void {
    if (autoOpenInstalled || typeof window === 'undefined') return;
    autoOpenInstalled = true;
    // PROJECT_OPEN_CHANGED is dispatched from inside a store transaction (redux/reducer/reducer.ts stateInitializer,
    // checkLoaded), where reading the store throws: run after it.
    const later = () => { setTimeout(() => { void runAutoOpen(open); }, 0); };
    window.addEventListener(JjodelEvents.PROJECT_OPEN_CHANGED, later);
    later();
}

/** Creates the project of an MLM project as ProjectsApi.create does, flags it for the build on its first open, and
 *  enters it (FR-1.1; the page reloads). Resolves with the project id. */
export async function createMlmProject(form: { name: string; description: string; type: 'private' | 'public' | 'collaborative' }): Promise<Id> {
    const pid = await createProjectKeepId(form);
    try {
        localStorage.setItem(MLM_OPEN_ON_LOAD_KEY, JSON.stringify({ projectId: pid, name: form.name }));
    } catch { /* storage blocked: the project opens as an empty project */ }
    R.navigate(`/project?id=${pid}`, true);
    return pid;
}
