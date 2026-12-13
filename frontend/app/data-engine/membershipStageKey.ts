export const CREATION_SCOPE_PREFIX = 'creation:';
export const GUARDED_CREATION_SCOPE_PREFIX = 'creation:guarded:';
export const GUARDED_MEMBERSHIP_SCOPE_PREFIX = 'membership:guarded:';

const MEMBERSHIP_STAGE = 'membership-scope';
const LEGACY_CREATION_STAGE = 'creation-scope';
// A build that does not check a particular saving stage must not capture or collect its requests.
const guardedStages = [
  { prefix: GUARDED_CREATION_SCOPE_PREFIX, stage: 'guarded-creation-scope', request: 'guarded-creation-request' },
  { prefix: GUARDED_MEMBERSHIP_SCOPE_PREFIX, stage: 'guarded-membership-scope', request: 'guarded-membership-request' },
] as const;
const guardedEditors = guardedStages.map(row => ({ ...row, editorPrefix: `["${row.prefix}` }));
export const MEMBERSHIP_STAGE_KINDS = [MEMBERSHIP_STAGE, LEGACY_CREATION_STAGE, ...guardedStages.map(row => row.stage)] as const;
export const GUARDED_MEMBERSHIP_REQUEST_KINDS = guardedStages.map(row => row.request);
export const MEMBERSHIP_SCOPE_INDEX = 'membership-owner-kind';

/** Closed receipts lack a stage kind, so they do not enter this index. */
export function initializeMembershipScopeIndex(store: IDBObjectStore): void {
  if (!store.indexNames.contains(MEMBERSHIP_SCOPE_INDEX)) {
    store.createIndex(MEMBERSHIP_SCOPE_INDEX, ['owner', 'kind']);
  }
}

const guardedStage = (scopeId: string) => guardedStages.find(row => scopeId.startsWith(row.prefix));

export function isGuardedMembershipScope(scopeId?: string): scopeId is string {
  return typeof scopeId === 'string' && Boolean(guardedStage(scopeId));
}

/** Refuse a partial capture even if it lost the pointer to its stage. */
export function guardedMembershipRequestKind({ editorId, retentionScope }: { editorId: string; retentionScope?: string }) {
  for (const row of guardedEditors) {
    if (retentionScope?.startsWith(row.prefix) || editorId.startsWith(row.editorPrefix)) return row.request;
  }
}

export function membershipStageChanged(): Error {
  return Object.assign(new Error('Membership stage changed in another session'), { code: 'membership-stage-changed' });
}

export function membershipStageKey(owner: string, scopeId: string): IDBValidKey {
  const kind = guardedStage(scopeId)?.stage ?? (scopeId.startsWith(CREATION_SCOPE_PREFIX) ? LEGACY_CREATION_STAGE : MEMBERSHIP_STAGE);
  return [kind, owner, scopeId];
}
