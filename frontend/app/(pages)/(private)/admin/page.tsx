'use client';

import '@locales/i18n';
import Link from 'next/link';
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';

import { Tier, UserEntitlement } from '@/models/models';
import { useAuth } from '@/providers/AuthProvider';
import { refusalWords, sayFailure, type FailureWords } from '@/utils/actionFailureMessage';
import { apiClient } from '@/utils/apiClient';
import { PAGE_SIDE } from '@/utils/phoneWidth';
import { EMERALD_SURFACE } from '@/utils/themeColors';
import { useTranslation } from '@locales/useTranslation';

import { CATALOG_DEFAULTS, parseResponse, responseFailure, parseAdminUsersResponse, parseAdminModelDefaultsResponse, fetchAdminUsers, fetchAdminModelDefaults, deniedRead, retainedUsers, mergeUserPages, formatDateTimeLocal, resolveEffectiveTierClient, entitlementChange } from './adminData';
import { UserDrawer, AdminScreen, AdminLoading } from './AdminParts';
import { adminToken, isAdminDenial, useAdminReadAccess } from './useAdminReadAccess';
import { useAdminUserEditorClose } from './useAdminUserEditorClose';

import type { AdminSection, PromotionMode, Role, UserFilter, EntitlementPatch, AdminUser, AiModelDefaults } from './adminData';
import type { AiFunctionId, FunctionModelTarget } from '@/api/clients/ai/functionCatalog';


export default function AdminPage() {
  const { user, loading } = useAuth();
  useEffect(() => {
    if (!loading && !user) window.location.href = '/';
  }, [loading, user]);
  return user && !loading ? <AdminWorkspace key={user.uid} owner={user.uid} /> : <AdminLoading />;
}

function AdminWorkspace({ owner }: { owner: string }) {
  const { t, language: interfaceLanguage } = useTranslation();
  const { access, copy, isCurrent, keep, refuse, recheck, readOnly } = useAdminReadAccess(owner);
  const canEdit = access === 'authorized' && !readOnly;
  const [activeSection, setActiveSection] = useState<AdminSection>('users');
  const [liveUsers, setUsers] = useState<AdminUser[]>();
  const [usersLoading, setUsersLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [usersError, setUsersError] = useState(false);
  const [nextPageToken, setNextPageToken] = useState<string | undefined>();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<UserFilter>('all');
  const [selectedUid, setSelectedUid] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [targetUid, setTargetUid] = useState('');
  const [paidTier, setPaidTier] = useState<Tier | ''>('');
  const [promotionMode, setPromotionMode] = useState<PromotionMode>('unchanged');
  const [promotionDirty, setPromotionDirty] = useState(false);
  const [promotionTier, setPromotionTier] = useState<Tier>('free');
  const [promotionExpiresAt, setPromotionExpiresAt] = useState('');
  const [aiUsage, setAiUsage] = useState('');
  const [transcriptionSeconds, setTranscriptionSeconds] = useState('');
  const [audioSeconds, setAudioSeconds] = useState('');
  const [role, setRole] = useState<Role | ''>('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<FailureWords | null>(null);
  const [toastVisible, setToastVisible] = useState(false);
  const modelsEdited = useRef(false);
  const [confirmedModels, setConfirmedModels] = useState<AiModelDefaults>();
  const [modelDefaults, setModelDefaults] = useState<AiModelDefaults>(CATALOG_DEFAULTS);
  const [modelDefaultsLoading, setModelDefaultsLoading] = useState(false);
  const [modelDefaultsReady, setModelDefaultsReady] = useState(false);
  const [modelDefaultsSaving, setModelDefaultsSaving] = useState(false);
  const [modelDefaultsError, setModelDefaultsError] = useState<FailureWords | null>(null);
  const [modelDefaultsSaved, setModelDefaultsSaved] = useState(false);
  const cachedUsers = useMemo(() => parseAdminUsersResponse(copy?.users)?.users, [copy?.users]);
  const cachedModels = useMemo(() => parseAdminModelDefaultsResponse(copy?.models)?.effective, [copy?.models]);
  const offlineUsers = cachedUsers ?? liveUsers;
  const offlineModels = confirmedModels ?? cachedModels;
  const displayedUsers = readOnly ? offlineUsers : liveUsers;
  const users = useMemo(() => displayedUsers ?? [], [displayedUsers]);
  const selectedUser = useMemo(() => users.find((user) => user.uid === selectedUid) ?? null, [selectedUid, users]);
  const filteredUsers = useMemo(() => {
    const normalizedSearch = search.trim().toLowerCase();
    return users.filter((user) => {
      const searchMatches = !normalizedSearch || user.uid.toLowerCase().includes(normalizedSearch) || user.email?.toLowerCase().includes(normalizedSearch);
      if (!searchMatches) return false;
      if (filter === 'paid') return user.effectiveTier !== 'free';
      if (filter === 'unverified') return !user.emailVerified;
      return true;
    });
  }, [filter, search, users]);

  useEffect(() => {
    if (access !== 'authorized') return undefined;
    let cancelled = false;
    setUsersLoading(true);
    setUsersError(false);
    void fetchAdminUsers(owner).then(async (page) => {
      if (cancelled) return;
      const current = await keep(previous => ({ users: retainedUsers(previous?.users, page) }));
      if (current && !cancelled) { setUsers(page.users); setNextPageToken(page.nextPageToken); }
    }).catch((error: unknown) => {
      if (cancelled) return;
      if (deniedRead(error)) refuse();
      else setUsersError(true);
    }).finally(() => { if (!cancelled) setUsersLoading(false); });
    return () => { cancelled = true; };
  }, [access, keep, owner, refuse]);

  useEffect(() => {
    if (access !== 'authorized') return undefined;
    let cancelled = false;
    setModelDefaultsLoading(true);
    setModelDefaultsReady(false);
    setModelDefaultsError(null);
    void fetchAdminModelDefaults(owner)
      .then(async (response) => {
        if (cancelled) return;
        const current = await keep(() => ({ models: response }));
        if (current && !cancelled) {
          setConfirmedModels(response.effective);
          if (!modelsEdited.current) setModelDefaults(response.effective);
          setModelDefaultsReady(true);
        }
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (deniedRead(error)) refuse();
        else setModelDefaultsError({ key: 'admin.modelDefaults.loadFailed' });
      })
      .finally(() => { if (!cancelled) setModelDefaultsLoading(false); });
    return () => { cancelled = true; };
  }, [access, keep, owner, refuse]);

  useEffect(() => {
    if (access === 'unauthorized') {
      setDrawerOpen(false);
      setUsers(undefined);
      setConfirmedModels(undefined);
      setModelDefaults(CATALOG_DEFAULTS);
      modelsEdited.current = false;
    }
  }, [access]);

  useEffect(() => {
    if (!toastVisible) return undefined;
    const timeout = window.setTimeout(() => setToastVisible(false), 3_500);
    return () => window.clearTimeout(timeout);
  }, [toastVisible]);

  const editorClose = useAdminUserEditorClose({
    open: drawerOpen && access !== 'unauthorized', busy: submitting,
    fields: { targetUid, paidTier, role, promotionMode, promotionTier, promotionExpiresAt, aiUsage, transcriptionSeconds, audioSeconds },
    onClose: () => setDrawerOpen(false),
  });

  const resetEntitlementFields = () => {
    setPaidTier(''); setRole(''); setAiUsage(''); setTranscriptionSeconds(''); setAudioSeconds(''); setPromotionMode('unchanged'); setPromotionDirty(false); setPromotionTier('free'); setPromotionExpiresAt(''); setSubmitError(null);
  };

  const selectUser = (user: AdminUser) => {
    setSelectedUid(user.uid); setTargetUid(user.uid); setPaidTier(user.paidTier); setRole(user.role ?? ''); setAiUsage(String(user.usage.aiUsed)); setTranscriptionSeconds(String(user.usage.transcriptionSecondsUsed)); setAudioSeconds(String(user.usage.audioSecondsUsed));
    if (user.promotion) { setPromotionMode('unchanged'); setPromotionTier(user.promotion.tier); setPromotionExpiresAt(formatDateTimeLocal(user.promotion.expiresAt)); } else { setPromotionMode('unchanged'); setPromotionTier('free'); setPromotionExpiresAt(''); }
    setPromotionDirty(false); setSubmitError(null); setDrawerOpen(true);
  };

  const openManualEditor = () => { setSelectedUid(null); setTargetUid(''); resetEntitlementFields(); setDrawerOpen(true); };
  const handleTargetUidChange = (value: string) => {
    setTargetUid(value);
    // Security invariant: a manually changed UID must never retain another user's prefilled privileges.
    if (selectedUid && value.trim() !== selectedUid) { setSelectedUid(null); resetEntitlementFields(); }
  };

  const handleLoadMore = async () => {
    if (!canEdit || !nextPageToken || loadingMore) return;
    setLoadingMore(true); setUsersError(false);
    try {
      const page = await fetchAdminUsers(owner, nextPageToken);
      const merged = { ...page, users: mergeUserPages(users, page.users) };
      if (!await keep(previous => ({ users: retainedUsers(previous?.users, merged) }))) return;
      setUsers(merged.users);
      setNextPageToken(page.nextPageToken);
    } catch (error) {
      if (!isCurrent()) return;
      if (deniedRead(error)) refuse();
      else setUsersError(true);
    } finally { setLoadingMore(false); }
  };

  const handleModelDefaultChange = (fn: AiFunctionId, target: FunctionModelTarget) => {
    modelsEdited.current = true;
    setModelDefaults((current) => ({ ...current, [fn]: target }));
    setModelDefaultsError(null);
    setModelDefaultsSaved(false);
  };

  const handleModelDefaultsSave = async () => {
    if (!canEdit || !modelDefaultsReady) return;

    setModelDefaultsSaving(true);
    setModelDefaultsError(null);
    setModelDefaultsSaved(false);
    try {
      const token = await adminToken(owner);
      if (!isCurrent()) return;
      const response = await apiClient('/api/admin/ai-defaults', { category: 'crud', answersFromStore: true,
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(modelDefaults),
      });
      const responseBody = await parseResponse(response);
      const parsed = parseAdminModelDefaultsResponse(responseBody);
      if (!isCurrent()) return;
      if (isAdminDenial(response.status)) refuse();
      if (!response.ok || !parsed) {
        throw responseFailure(responseBody, 'admin.modelDefaults.saveFailed');
      }
      if (!await keep(() => ({ models: parsed }))) return;
      modelsEdited.current = false;
      setConfirmedModels(parsed.effective);
      setModelDefaults(parsed.effective);
      setModelDefaultsSaved(true);
    } catch (error) {
      setModelDefaultsError(refusalWords(error, 'admin.modelDefaults.saveFailed'));
    } finally {
      setModelDefaultsSaving(false);
    }
  };

  const patchSelectedUser = async (uid: string, updatedEntitlement: UserEntitlement, patch: EntitlementPatch) => {
    const patched = (currentUsers: AdminUser[]) => currentUsers.map((user) => {
      if (user.uid !== uid) return user;
      const promotion = updatedEntitlement.promotion ?? null;
      const usage = updatedEntitlement.usage
        ? {
            ...updatedEntitlement.usage,
            audioSecondsUsed: updatedEntitlement.usage.audioSecondsUsed ?? user.usage.audioSecondsUsed,
          }
        : user.usage;
      return { ...user, paidTier: updatedEntitlement.paidTier, promotion, usage, role: patch.role ?? user.role, referredBy: updatedEntitlement.referredBy ?? user.referredBy, effectiveTier: resolveEffectiveTierClient(updatedEntitlement.paidTier, promotion) };
    });
    const current = await keep(previous => {
      const retained = parseAdminUsersResponse(previous?.users);
      return retained ? { users: { ...retained, users: patched(retained.users) } } : {};
    });
    if (current) setUsers(currentUsers => patched(currentUsers ?? []));
    return current;
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canEdit || submitting) return;
    setSubmitError(null);
    const uid = targetUid.trim();
    if (!uid) { setSubmitError({ key: 'admin.targetUidRequired' }); return; }
    const change = entitlementChange({
      paidTier, role, promotionDirty, promotionMode, promotionTier, promotionExpiresAt, aiUsage, transcriptionSeconds, audioSeconds,
    });
    if ('error' in change) { setSubmitError({ key: change.error }); return; }
    const { patch } = change;
    const savedCheckpoint = editorClose.captureSubmission();
    setSubmitting(true);
    try {
      const token = await adminToken(owner);
      if (!isCurrent()) return;
      const response = await apiClient(`/api/admin/users/${encodeURIComponent(uid)}/entitlement`, { category: 'crud', answersFromStore: true, method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
      const data = await parseResponse(response);
      if (!isCurrent()) return;
      if (isAdminDenial(response.status)) refuse();
      if (!response.ok) throw responseFailure(data, 'admin.requestFailed');
      if (!await patchSelectedUser(uid, data as UserEntitlement, patch)) return;
      editorClose.confirmSaved(savedCheckpoint);
      setPromotionDirty(false); setToastVisible(true);
    } catch (error) { setSubmitError(refusalWords(error, 'admin.requestFailed')); } finally { setSubmitting(false); }
  };

  if (access === 'checking') return <AdminLoading />;
  if (access === 'unavailable' || (readOnly && !offlineUsers && !offlineModels)) {
    const title = readOnly ? 'admin.offlineUnavailableTitle' : 'admin.accessUnavailableTitle';
    const description = readOnly ? 'admin.offlineUnavailableDescription' : 'admin.accessUnavailableDescription';
    return <main className={`mx-auto max-w-3xl ${PAGE_SIDE[4]} py-10`}>
      <section className="rounded-xl border border-slate-200 bg-slate-50 p-6 dark:border-slate-700 dark:bg-slate-900">
        <h1 className="text-xl font-semibold">{t(title)}</h1>
        <p className="mt-2">{t(description)}</p>
        <button className="mt-4 font-medium underline" onClick={recheck} type="button">{t('buttons.retry')}</button>
      </section>
    </main>;
  }
  if (access === 'unauthorized') return <main className={`mx-auto max-w-3xl ${PAGE_SIDE[4]} py-10`}><section className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-rose-900 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-100"><h1 className="text-xl font-semibold">{t('admin.notAuthorizedTitle')}</h1><p className="mt-2">{t('admin.notAuthorizedDescription')}</p><Link className="mt-4 inline-block font-medium underline" href="/">{t('admin.backHome')}</Link></section></main>;

  return (
    <>
      <AdminScreen
        activeSection={activeSection}
        onSectionChange={setActiveSection}
        onManualEdit={canEdit ? openManualEditor : undefined}
        readOnly={readOnly}
        usersAvailable={Boolean(offlineUsers)}
        modelsAvailable={Boolean(offlineModels)}
        userList={{
          error: usersError ? t('admin.users.loadFailed') : '',
          filter, filteredUsers, language: interfaceLanguage,
          loading: usersLoading, loadingMore, nextPageToken,
          onFilterChange: setFilter, onLoadMore: handleLoadMore, onSearchChange: setSearch,
          onSelect: selectUser, search, selectedUid, users,
        }}
        modelSection={{
          defaults: readOnly ? offlineModels ?? CATALOG_DEFAULTS : modelDefaults,
          error: modelDefaultsError ? sayFailure(modelDefaultsError, t) : '',
          loading: modelDefaultsLoading, onChange: handleModelDefaultChange, onSave: handleModelDefaultsSave,
          ready: readOnly ? Boolean(offlineModels) : modelDefaultsReady,
          readOnly, saving: modelDefaultsSaving, success: modelDefaultsSaved,
        }}
      />
      <UserDrawer
        aiUsage={aiUsage}
        audioSeconds={audioSeconds}
        onAiUsageChange={setAiUsage}
        onAudioSecondsChange={setAudioSeconds}
        onClose={editorClose.requestClose}
        onPaidTierChange={setPaidTier}
        onPromotionExpiresAtChange={(value) => { setPromotionExpiresAt(value); setPromotionDirty(true); }}
        onPromotionModeChange={(value) => { setPromotionMode(value); setPromotionDirty(true); }}
        onPromotionTierChange={setPromotionTier}
        onRoleChange={setRole}
        onSubmit={handleSubmit}
        onTargetUidChange={handleTargetUidChange}
        onTranscriptionSecondsChange={setTranscriptionSeconds}
        open={drawerOpen && (!readOnly || Boolean(selectedUser))}
        readOnly={readOnly}
        paidTier={paidTier}
        promotionExpiresAt={promotionExpiresAt}
        promotionMode={promotionMode}
        promotionTier={promotionTier}
        role={role}
        submitError={submitError ? sayFailure(submitError, t) : ''}
        submitting={submitting}
        targetUid={targetUid}
        transcriptionSeconds={transcriptionSeconds}
        user={selectedUser}
      />
      {editorClose.discardDialog}
      {toastVisible && <div aria-live="polite" className={`pointer-events-none fixed bottom-6 left-1/2 z-[60] flex -translate-x-1/2 items-center gap-2 rounded-xl px-4 py-3 text-sm font-bold shadow-xl ${EMERALD_SURFACE}`}><span aria-hidden="true">✓</span>{t('admin.users.toastSaved')}</div>}
    </>
  );
}
