import { hasPrivateSermonPointMove, type useDataDocument } from '@/data-engine/react.client';

/** Both outline views wait for an actual decision, never for an intermediate receipt of our own moves. */
export function structureChoicePending(document: Pick<ReturnType<typeof useDataDocument>, 'state' | 'status' | 'readOnly'>) {
  const { state, status } = document;
  return !document.readOnly && status?.phase === 'conflict' && Boolean(
    status.canAcceptRemote || status.canKeepLocal || state?.result?.kind === 'conflict'
    || (state?.checkpoint && hasPrivateSermonPointMove(state.checkpoint)));
}
