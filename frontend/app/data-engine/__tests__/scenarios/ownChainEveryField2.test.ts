/** @jest-environment node */
import { registerOwnChain } from '@test-utils/ownChainEveryField';

// One quarter of the fields of `test-utils/ownChainEveryField.ts`, so that a run of a file stays short.
registerOwnChain(1, 4);
