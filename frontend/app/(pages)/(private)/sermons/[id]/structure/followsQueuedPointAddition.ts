import { findSubPointParent, hasOutlinePointOrder, outlinePointOrder, SECTION_KEYS } from '@/utils/outlineDnd';

import type { SessionCheckpoint } from '@/data-engine/session';
import type { SermonOutline } from '@/models/models';

/**
 * A point absent from the saved plan may have just been added on this device.
 * Its first appearance must survive through every later Save up to the plan in hand.
 * A promotion, a reused number or a different opening cannot supply this evidence.
 */
export function followsQueuedPointAddition(stored: SermonOutline, shown: SermonOutline | undefined, pointId: string,
  pending: SessionCheckpoint['pending'] | undefined): boolean {
  if (!shown || !pending || findSubPointParent(stored, pointId)) return false;
  const saves = Object.values(pending).sort((a, b) => a.generation - b.generation);
  let added = false;
  for (const save of saves) {
    const plan = save.value?.outline as unknown as SermonOutline | undefined;
    if (!plan || findSubPointParent(plan, pointId)) return false;
    const matches = SECTION_KEYS.flatMap(section => plan[section] ?? []).filter(point => point.id === pointId);
    if (matches.length > 1 || (added && !matches.length)) return false;
    added = matches.length === 1;
  }
  return added && hasOutlinePointOrder(saves.at(-1)?.value?.outline, outlinePointOrder(shown));
}
