/**
 * Pure parts of the Selection section's inputs and forms (thesis plan Task 21; architecture §5.3, §6.2; Review Focus 4;
 * FR-7.3; FR-6.5): how a typed value is written, which widget a
 * value gets, and the data-type list of "+ attribute". The widgets and forms are checked in the browser by
 * scripts/smoke/mlm/s6Panel.ts.
 *
 * InstantiateForm.tsx imports the shell (executor), which reaches the store; the store (joiner) and the modules that
 * do not load in node vitest are replaced by stub modules, as in shell/__tests__/edits.test.ts.
 */
import { describe, expect, it, vi } from 'vitest';
import { bc1, id, mutate, PRIM } from '../../../model/mlm/__tests__/fixtures/bc1';
import { MLM_PRIMITIVES } from '../../../model/mlm/values';

const stubs = vi.hoisted(() => ({
    make: (): Record<string, unknown> => new Proxy({} as Record<string | symbol, unknown>, {
        get(t, k) {
            if (typeof k === 'symbol' || k === 'then' || k === '__esModule') return undefined;
            if (!(k in t)) t[k] = vi.fn();
            return t[k];
        },
        has: () => true,
    }) as Record<string, unknown>,
}));
vi.mock('../../../joiner', () => stubs.make());
vi.mock('../../../redux/store', () => stubs.make());
vi.mock('../../../common/U', () => stubs.make());
vi.mock('../../editor-v2/hooks/createAdapter', () => stubs.make());
vi.mock('../../editor-v2/sync/canvasToJjom', () => stubs.make());
vi.mock('../shell/settle', () => stubs.make());

import { dataTypeChoices, normaliseValue, valueWidget } from '../sections/InstantiateForm';

describe('normaliseValue (Review Focus 4: the value editor trims and writes null for an empty field)', () => {
    it('basic: surrounding spaces are trimmed', () => expect(normaliseValue(' 920.0 ')).toBe('920.0'));
    it('edge: an empty field is null', () => expect(normaliseValue('')).toBeNull());
    it('edge: only spaces is null', () => expect(normaliseValue('   ')).toBeNull());
    it('edge: nothing else is changed (no decimal-comma or case fix; the checker judges the string)', () => {
        expect(normaliseValue('920,0')).toBe('920,0');
        expect(normaliseValue('TRUE')).toBe('TRUE');
    });
});

describe('valueWidget (architecture §6.2: text, a true/false select for EBoolean, the literals of an enumeration)', () => {
    it('basic: an enumeration -> a select of the empty choice and its literals, no free text (FR-7.3)', () =>
        expect(valueWidget({ kind: 'enum', id: 'e', name: 'FrameMaterial', literals: ['steel', 'aluminum', 'carbon'] })).toEqual({ kind: 'select', options: ['', 'steel', 'aluminum', 'carbon'] }));
    it('basic: EBoolean -> a select of empty, true, false', () =>
        expect(valueWidget({ kind: 'primitive', id: PRIM.EBoolean, name: 'EBoolean' })).toEqual({ kind: 'select', options: ['', 'true', 'false'] }));
    it('edge: EDouble -> text', () => expect(valueWidget({ kind: 'primitive', id: PRIM.EDouble, name: 'EDouble' })).toEqual({ kind: 'text' }));
    it('edge: no data type, or an unresolved one -> text', () => {
        expect(valueWidget(null)).toEqual({ kind: 'text' });
        expect(valueWidget({ kind: 'unresolved', id: 'x' })).toEqual({ kind: 'text' });
    });
});

describe('dataTypeChoices (architecture §6.2: MLM_PRIMITIVES plus the enumerations of the clabject\'s level and the levels above it)', () => {
    const m = bc1();
    const primId = (n: string) => `Pointer_${n.toUpperCase()}`;

    it('basic: RocketA1XL (O2) -> the ten primitives, then FrameMaterial (O0)', () =>
        expect(dataTypeChoices(m, id('O2/RocketA1XL'), primId).map((c) => c.name)).toEqual([...MLM_PRIMITIVES, 'FrameMaterial']));

    it('basic: the ids are the primitive classifiers and the enumerator', () => {
        const c = dataTypeChoices(m, id('O2/RocketA1XL'), primId);
        expect(c[0]).toEqual({ id: 'Pointer_ESTRING', name: 'EString' });
        expect(c[c.length - 1]).toEqual({ id: 'enum/FrameMaterial', name: 'FrameMaterial' });
    });

    it('edge: an enumeration of a level below is not offered (FrameMaterial moved to O3 -> not for RocketA1XL on O2)', () => {
        const moved = mutate(m, (els) => {
            els.set('O0', { ...els.get('O0'), ownedEnumerations: [] });
            els.set('O3', { ...els.get('O3'), ownedEnumerations: ['enum/FrameMaterial'] });
        });
        expect(dataTypeChoices(moved, id('O2/RocketA1XL'), primId).map((c) => c.name)).toEqual([...MLM_PRIMITIVES]);
        expect(dataTypeChoices(moved, id('O3/Frame134123'), primId).map((c) => c.name)).toEqual([...MLM_PRIMITIVES, 'FrameMaterial']);
    });

    it('edge: a primitive Jjodel does not have is left out', () =>
        expect(dataTypeChoices(m, id('O2/RocketA1XL'), (n) => (n === 'EDate' ? null : primId(n))).map((c) => c.name)).not.toContain('EDate'));
});
