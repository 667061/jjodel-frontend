/**
 * The result of useMlmCheck (review S6-M4 F3): it has no `running` flag. The check runs synchronously, so a flag set
 * and cleared in the same callback is never seen as true. A type-level test: `expectTypeOf` is checked by
 * `npm run typecheck` and is a no-op under vitest. The hook itself does not import in node (joiner), so this file
 * holds no render test.
 */
import { describe, expectTypeOf, it } from 'vitest';
import type { useMlmCheck } from '../useMlmCheck';

type Result = ReturnType<typeof useMlmCheck>;

describe('useMlmCheck result (review F3)', () => {
    it('has report, lastMs and checkNow, and no running flag', () => {
        expectTypeOf<Result>().toHaveProperty('report');
        expectTypeOf<Result>().toHaveProperty('lastMs');
        expectTypeOf<Result>().toHaveProperty('checkNow');
        expectTypeOf<Result>().not.toHaveProperty('running');
    });
});
