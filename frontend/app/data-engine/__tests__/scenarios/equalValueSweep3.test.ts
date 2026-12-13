/** @jest-environment node */
import { registerEqualValueSweep } from '@test-utils/equalValueSweep';

// One third of the fields of `test-utils/equalValueSweep.ts`, so that a run of a file stays short.
registerEqualValueSweep(2, 3);
