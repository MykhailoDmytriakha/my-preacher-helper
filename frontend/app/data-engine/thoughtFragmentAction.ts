import { isAuthoredStringList } from './authoredStringList';
import { THOUGHT_TEXT_POLICY } from './thoughtTextAction';

import type { RowDetailPolicy } from './rowDetailAction';

/** The key fragments marked in a thought. Every fragment is there or not by the last action about it; the others are none of its business. */
export const THOUGHT_FRAGMENTS_POLICY: RowDetailPolicy<'keyFragments', string[]> = {
  collection: 'sermons', fields: ['keyFragments'], birth: THOUGHT_TEXT_POLICY.birth,
  target: () => ({ field: 'thoughts', leaf: 'keyFragments', accepts: isAuthoredStringList, missing: [], items: true }),
  proofs: 'thoughtFragmentProofs', actions: 'thoughtFragmentActions', history: '', repeatedFields: ['keyFragments'], allowUnclocked: true,
};
