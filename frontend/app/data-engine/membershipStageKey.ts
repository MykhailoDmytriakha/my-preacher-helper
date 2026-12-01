export const CREATION_SCOPE_PREFIX = 'creation:';
export const GUARDED_CREATION_SCOPE_PREFIX = 'creation:guarded:';

const MEMBERSHIP_STAGE = 'membership-scope';
const LEGACY_CREATION_STAGE = 'creation-scope';
const GUARDED_CREATION_STAGE = 'guarded-creation-scope';
export const MEMBERSHIP_STAGE_KINDS = [MEMBERSHIP_STAGE, LEGACY_CREATION_STAGE, GUARDED_CREATION_STAGE] as const;
export const MEMBERSHIP_SCOPE_INDEX = 'membership-owner-kind';

/** Closed receipts lack a stage kind, so they do not enter this index. */
export function initializeMembershipScopeIndex(store: IDBObjectStore): void {
  if (!store.indexNames.contains(MEMBERSHIP_SCOPE_INDEX)) {
    store.createIndex(MEMBERSHIP_SCOPE_INDEX, ['owner', 'kind']);
  }
}

export function isGuardedCreationScope(scopeId: string | undefined): scopeId is `${typeof GUARDED_CREATION_SCOPE_PREFIX}${string}` {
  return scopeId?.startsWith(GUARDED_CREATION_SCOPE_PREFIX) === true;
}

export function usesGuardedCreationStage(request: { editorId: string; retentionScope?: string }): boolean {
  return isGuardedCreationScope(request.retentionScope) || request.editorId.startsWith(`["${GUARDED_CREATION_SCOPE_PREFIX}`);
}

export function membershipStageChanged(): Error {
  return Object.assign(new Error('Membership stage changed in another session'), { code: 'membership-stage-changed' });
}

export function membershipStageKey(owner: string, scopeId: string): IDBValidKey {
  const kind = isGuardedCreationScope(scopeId) ? GUARDED_CREATION_STAGE
    : scopeId.startsWith(CREATION_SCOPE_PREFIX) ? LEGACY_CREATION_STAGE : MEMBERSHIP_STAGE;
  return [kind, owner, scopeId];
}
