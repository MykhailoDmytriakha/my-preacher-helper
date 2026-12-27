import { aiFunctionIds, getFunctionDefault, isFunctionCatalogTarget, withCurrentModelName } from '@/api/clients/ai/functionCatalog';
import { TIER_VALUES, Tier } from '@/models/models';
import { saidError } from '@/utils/actionFailureMessage';
import { apiClient } from '@/utils/apiClient';

import { adminToken, isAdminDenial } from './useAdminReadAccess';

import type { AiFunctionId, FunctionModelTarget } from '@/api/clients/ai/functionCatalog';

/** WHAT THE ADMIN PAGE READS AND SENDS: the shapes of the answers, how they are checked, and the change made from the form. */

export type AdminSection = 'users' | 'modelDefaults';
export type PromotionMode = 'unchanged' | 'set' | 'clear';
export type Role = 'user' | 'admin' | 'superuser';
export type UserFilter = 'all' | 'paid' | 'unverified';

export type EntitlementPatch = {
  paidTier?: Tier;
  promotion?: { tier: Tier; expiresAt: string } | null;
  usage?: { aiUsed?: number; transcriptionSecondsUsed?: number; audioSecondsUsed?: number };
  role?: Role;
};

export type AdminUser = {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  disabled: boolean;
  lastSignInTime: string | null;
  lastSeenAt: string | null;
  creationTime: string | null;
  paidTier: Tier;
  effectiveTier: Tier;
  promotion: { tier: Tier; expiresAt: string } | null;
  usage: {
    aiUsed: number;
    transcriptionSecondsUsed: number;
    audioSecondsUsed: number;
    periodStart: string;
  };
  role: Role | null;
  referredBy: string | null;
  referralCount: number;
  /** F6: set by the third referral for a human look; the promotion keeps accruing. */
  referralWarning?: { at: string; referralCount: number } | null;
};

type AdminUsersResponse = {
  users: AdminUser[];
  nextPageToken?: string;
};

export type AiModelDefaults = Record<AiFunctionId, FunctionModelTarget>;

type AdminModelDefaultsResponse = {
  stored: Partial<AiModelDefaults>;
  effective: AiModelDefaults;
};

export const CATALOG_DEFAULTS = Object.fromEntries(aiFunctionIds.map((fn) => {
  const { providerId, modelId } = getFunctionDefault(fn);
  return [fn, { providerId, modelId }];
})) as AiModelDefaults;

export const parseResponse = async (response: Response): Promise<unknown> => {
  try {
    return await response.json();
  } catch {
    return null;
  }
};

/** The server's own words when it sent some; otherwise this screen's, kept as a key and said when shown. */
export const responseFailure = (responseBody: unknown, fallbackKey: string): Error =>
  responseBody && typeof responseBody === 'object' && 'error' in responseBody
    ? new Error(String(responseBody.error))
    : saidError(fallbackKey);

const parseNonNegativeNumber = (value: string): number | undefined => {
  if (!value.trim()) return undefined;
  const numberValue = Number(value);
  return Number.isFinite(numberValue) && numberValue >= 0 ? numberValue : undefined;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isTier = (value: unknown): value is Tier =>
  typeof value === 'string' && TIER_VALUES.includes(value as Tier);

const isNullableString = (value: unknown): value is string | null =>
  value === null || typeof value === 'string';

const isRole = (value: unknown): value is Role =>
  value === 'user' || value === 'admin' || value === 'superuser';

const isAdminUser = (value: unknown): value is AdminUser => {
  if (!isRecord(value) || !isRecord(value.usage)) return false;
  const promotionIsValid = value.promotion === null || (
    isRecord(value.promotion)
    && isTier(value.promotion.tier)
    && typeof value.promotion.expiresAt === 'string'
  );
  const referralWarningIsValid = value.referralWarning === undefined || value.referralWarning === null || (
    isRecord(value.referralWarning)
    && typeof value.referralWarning.at === 'string'
    && !Number.isNaN(Date.parse(value.referralWarning.at))
    && Number.isInteger(value.referralWarning.referralCount)
    && (value.referralWarning.referralCount as number) >= 1
  );

  return typeof value.uid === 'string'
    && isNullableString(value.email)
    && typeof value.emailVerified === 'boolean'
    && typeof value.disabled === 'boolean'
    && isNullableString(value.lastSignInTime)
    && isNullableString(value.lastSeenAt)
    && isNullableString(value.creationTime)
    && isTier(value.paidTier)
    && isTier(value.effectiveTier)
    && promotionIsValid
    && typeof value.usage.aiUsed === 'number'
    && typeof value.usage.transcriptionSecondsUsed === 'number'
    && typeof value.usage.audioSecondsUsed === 'number'
    && typeof value.usage.periodStart === 'string'
    && (value.role === null || isRole(value.role))
    && isNullableString(value.referredBy)
    && typeof value.referralCount === 'number'
    && Number.isInteger(value.referralCount)
    && value.referralCount >= 0
    && referralWarningIsValid;
};

export const parseAdminUsersResponse = (value: unknown): AdminUsersResponse | null => {
  if (!isRecord(value) || !Array.isArray(value.users) || !value.users.every(isAdminUser)) return null;
  if (value.nextPageToken !== undefined && typeof value.nextPageToken !== 'string') return null;

  return {
    users: value.users,
    ...(typeof value.nextPageToken === 'string' ? { nextPageToken: value.nextPageToken } : {}),
  };
};

/** A model of the catalog; an answer kept on this device may still carry a model's old name. */
const readModelTarget = (fn: AiFunctionId, value: unknown): FunctionModelTarget | null => {
  if (!isRecord(value) || typeof value.providerId !== 'string' || typeof value.modelId !== 'string') return null;
  const target = withCurrentModelName({
    providerId: value.providerId as FunctionModelTarget['providerId'],
    modelId: value.modelId,
  });
  return isFunctionCatalogTarget(fn, target) ? target : null;
};

export const parseAdminModelDefaultsResponse = (value: unknown): AdminModelDefaultsResponse | null => {
  if (!isRecord(value) || !isRecord(value.effective) || !isRecord(value.stored)) return null;
  const stored: Partial<AiModelDefaults> = {};
  const effective: Partial<AiModelDefaults> = {};
  for (const fn of aiFunctionIds) {
    const effectiveTarget = readModelTarget(fn, value.effective[fn]);
    const storedTarget = readModelTarget(fn, value.stored[fn]);
    if (!effectiveTarget || (value.stored[fn] !== undefined && !storedTarget)) return null;
    effective[fn] = effectiveTarget;
    if (storedTarget) stored[fn] = storedTarget;
  }

  return { stored, effective: effective as AiModelDefaults };
};

export const fetchAdminUsers = async (owner: string, pageToken?: string): Promise<AdminUsersResponse> => {
  const token = await adminToken(owner);
  const url = pageToken
    ? `/api/admin/users?${new URLSearchParams({ pageToken }).toString()}`
    : '/api/admin/users';
  const response = await apiClient(url, { category: 'detail', answersFromStore: true, headers: { Authorization: `Bearer ${token}` } });
  const responseBody = await parseResponse(response);
  const parsed = parseAdminUsersResponse(responseBody);
  if (!response.ok || !parsed) throw Object.assign(new Error('Could not load users'), { status: response.status });
  return parsed;
};

export const fetchAdminModelDefaults = async (owner: string): Promise<AdminModelDefaultsResponse> => {
  const token = await adminToken(owner);
  const response = await apiClient('/api/admin/ai-defaults', { category: 'metadata', answersFromStore: true,
    headers: { Authorization: `Bearer ${token}` },
  });
  const responseBody = await parseResponse(response);
  const parsed = parseAdminModelDefaultsResponse(responseBody);
  if (!response.ok || !parsed) throw Object.assign(new Error('Could not load model defaults'), { status: response.status });
  return parsed;
};

export const deniedRead = (error: unknown): boolean =>
  isRecord(error) && typeof error.status === 'number' && isAdminDenial(error.status);

export function retainedUsers(previous: unknown, page: AdminUsersResponse): AdminUsersResponse {
  const prior = parseAdminUsersResponse(previous);
  return prior && page.nextPageToken ? { ...page, users: mergeUserPages(prior.users, page.users) } : page;
}

export const timestampValue = (value: string | null): number => {
  if (!value) return 0;
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? 0 : timestamp;
};

export const mergeUserPages = (current: AdminUser[], incoming: AdminUser[]): AdminUser[] => {
  const usersByUid = new Map(current.map((user) => [user.uid, user]));
  incoming.forEach((user) => usersByUid.set(user.uid, user));
  return [...usersByUid.values()].sort((left, right) =>
    timestampValue(right.lastSignInTime) - timestampValue(left.lastSignInTime));
};

export const formatDate = (value: string | null, fallback: string, language?: string): string => {
  if (!value) return fallback;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return fallback;
  return new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
};

export const formatDateTimeLocal = (value: string): string => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return localDate.toISOString().slice(0, 16);
};

export const formatRelativeTime = (value: string | null, language: string, fallback: string): string => {
  const timestamp = timestampValue(value);
  if (!timestamp) return fallback;
  const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1_000));
  const formatter = new Intl.RelativeTimeFormat(language, { numeric: 'always' });
  if (seconds < 60) return formatter.format(-seconds, 'second');
  if (seconds < 3_600) return formatter.format(-Math.round(seconds / 60), 'minute');
  if (seconds < 86_400) return formatter.format(-Math.round(seconds / 3_600), 'hour');
  return formatter.format(-Math.round(seconds / 86_400), 'day');
};

export const resolveLastSeenAt = (user: AdminUser): string | null =>
  user.lastSeenAt ?? user.lastSignInTime;

export const resolveEffectiveTierClient = (paidTier: Tier, promotion: AdminUser['promotion']): Tier => {
  if (promotion && new Date(promotion.expiresAt) > new Date()
    && TIER_VALUES.indexOf(promotion.tier) > TIER_VALUES.indexOf(paidTier)) {
    return promotion.tier;
  }
  return paidTier;
};

type EntitlementDraft = {
  paidTier: Tier | '';
  role: Role | '';
  promotionDirty: boolean;
  promotionMode: PromotionMode;
  promotionTier: Tier;
  promotionExpiresAt: string;
  aiUsage: string;
  transcriptionSeconds: string;
  audioSeconds: string;
};

export function entitlementChange(draft: EntitlementDraft): { patch: EntitlementPatch } | { error: string } {
  const usage = {
    aiUsed: parseNonNegativeNumber(draft.aiUsage),
    transcriptionSecondsUsed: parseNonNegativeNumber(draft.transcriptionSeconds),
    audioSecondsUsed: parseNonNegativeNumber(draft.audioSeconds),
  };
  if ((draft.aiUsage.trim() && usage.aiUsed === undefined) ||
      (draft.transcriptionSeconds.trim() && usage.transcriptionSecondsUsed === undefined) ||
      (draft.audioSeconds.trim() && usage.audioSecondsUsed === undefined)) {
    return { error: 'admin.invalidUsage' };
  }
  const patch: EntitlementPatch = {};
  if (draft.paidTier) patch.paidTier = draft.paidTier;
  // A prefilled promotion is sent only after an explicit edit.
  if (draft.promotionDirty && draft.promotionMode === 'clear') patch.promotion = null;
  else if (draft.promotionDirty && draft.promotionMode === 'set') {
    const expiresAt = new Date(draft.promotionExpiresAt);
    if (!draft.promotionExpiresAt || Number.isNaN(expiresAt.getTime())) return { error: 'admin.invalidPromotion' };
    patch.promotion = { tier: draft.promotionTier, expiresAt: expiresAt.toISOString() };
  }
  if (Object.values(usage).some(value => value !== undefined)) patch.usage = usage;
  if (draft.role) patch.role = draft.role;
  return Object.keys(patch).length ? { patch } : { error: 'admin.noChanges' };
}
