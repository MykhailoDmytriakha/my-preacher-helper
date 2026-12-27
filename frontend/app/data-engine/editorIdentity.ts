import { HARD_QUESTION_GROUP_TITLE_CAPABILITY } from './hardQuestionEvidence';
import { HARD_QUESTION_GROUP_CREATE } from './hardQuestionGroupCreation';
import { HARD_QUESTION_REORDER } from './hardQuestionRankOrder';

import type { ResourceRef } from './types';

/** Reserved for transient document actions that have no answering screen. */
export const ACTION_SLOT = 'action';

/**
 * AN EDITOR'S IDENTITY — which tab opened it, for which document, under which slot, with a fresh
 * suffix per opening. Built and read here only, so what kind of editor left a checkpoint is never
 * guessed from a string shape somewhere else.
 */
export function editorIdentity(tabId: string, resource: ResourceRef, slot: string, suffix: string): string {
  return JSON.stringify([tabId, resource.collection, resource.id, slot, suffix]);
}

const RETIRABLE_TAB = 'retirable-v1:';
export const HARD_QUESTION_THEME_REVIEW_SLOT = 'hard-question-theme-review-v1';
const GROUP_TITLE_FALLBACK_TAB = 'hard-question-group-title-v1:';
const TAG_ACTION_TAB = RETIRABLE_TAB + 'tag-';
const PLAN_TEMPLATE_ACTION_TAB = RETIRABLE_TAB + 'plan-template-';
const PRAYER_ACTION_TAB = RETIRABLE_TAB + 'prayer-';
const OCCASION_WORD_ACTION_TAB = RETIRABLE_TAB + 'occasion-word-';
const OCCASION_TOPIC_ACTION_TAB = RETIRABLE_TAB + 'occasion-topic-';
const OCCASION_PLACE_ACTION_TAB = RETIRABLE_TAB + 'occasion-place-';
const BIBLE_OWN_WORD_ACTION_TAB = RETIRABLE_TAB + 'bible-own-word-';
const BIBLE_THOUGHT_ACTION_TAB = RETIRABLE_TAB + 'bible-thought-';
const PLAN_EDIT_ACTION_TAB = RETIRABLE_TAB + 'plan-edit-';
const SERVICE_ORDER_ACTION_TAB = RETIRABLE_TAB + 'service-order-';
const HARD_QUESTION_THEME_ACTION_TAB = RETIRABLE_TAB + 'hard-question-theme-';
const HARD_QUESTION_ITEM_ACTION_TAB = RETIRABLE_TAB + 'hard-question-item-';
const COUNCIL_ACTION_TAB = RETIRABLE_TAB + 'council-';
const SERMON_ACTION_TAB = RETIRABLE_TAB + 'sermon-';
const STUDY_NOTE_ACTION_TAB = RETIRABLE_TAB + 'study-note-';
export type TrackedActionOpening = 'create' | 'update' | 'delete' | 'tag-color' | 'sermon-source-note-links' | typeof HARD_QUESTION_GROUP_TITLE_CAPABILITY;
export type ExistingActionOpening = Exclude<TrackedActionOpening, 'create'>;
const CREATE_ACTION_SUFFIX = 'create-v1:';
const UPDATE_ACTION_SUFFIX = 'update-v1:';
const DELETE_ACTION_SUFFIX = 'delete-v1:';
const actionTabs = {
  tags: { create: TAG_ACTION_TAB + CREATE_ACTION_SUFFIX, 'tag-color': TAG_ACTION_TAB + 'color-v1:', delete: TAG_ACTION_TAB + DELETE_ACTION_SUFFIX },
  planTemplates: { create: PLAN_TEMPLATE_ACTION_TAB + CREATE_ACTION_SUFFIX, update: PLAN_TEMPLATE_ACTION_TAB + UPDATE_ACTION_SUFFIX,
    delete: PLAN_TEMPLATE_ACTION_TAB + DELETE_ACTION_SUFFIX },
  prayerRequests: { create: PRAYER_ACTION_TAB + CREATE_ACTION_SUFFIX, update: PRAYER_ACTION_TAB + UPDATE_ACTION_SUFFIX,
    delete: PRAYER_ACTION_TAB + DELETE_ACTION_SUFFIX },
  occasionWords: { create: OCCASION_WORD_ACTION_TAB + CREATE_ACTION_SUFFIX },
  occasionTopics: { create: OCCASION_TOPIC_ACTION_TAB + CREATE_ACTION_SUFFIX, update: OCCASION_TOPIC_ACTION_TAB + UPDATE_ACTION_SUFFIX },
  occasionPlaces: { create: OCCASION_PLACE_ACTION_TAB + CREATE_ACTION_SUFFIX, update: OCCASION_PLACE_ACTION_TAB + UPDATE_ACTION_SUFFIX,
    delete: OCCASION_PLACE_ACTION_TAB + DELETE_ACTION_SUFFIX },
  bibleOwnWords: { create: BIBLE_OWN_WORD_ACTION_TAB + CREATE_ACTION_SUFFIX, delete: BIBLE_OWN_WORD_ACTION_TAB + DELETE_ACTION_SUFFIX },
  bibleThoughts: { create: BIBLE_THOUGHT_ACTION_TAB + CREATE_ACTION_SUFFIX, delete: BIBLE_THOUGHT_ACTION_TAB + DELETE_ACTION_SUFFIX },
  planEdits: { create: PLAN_EDIT_ACTION_TAB + CREATE_ACTION_SUFFIX, delete: PLAN_EDIT_ACTION_TAB + DELETE_ACTION_SUFFIX },
  serviceOrders: { create: SERVICE_ORDER_ACTION_TAB + CREATE_ACTION_SUFFIX, update: SERVICE_ORDER_ACTION_TAB + UPDATE_ACTION_SUFFIX,
    delete: SERVICE_ORDER_ACTION_TAB + DELETE_ACTION_SUFFIX },
  hardQuestionThemes: { create: HARD_QUESTION_THEME_ACTION_TAB + CREATE_ACTION_SUFFIX, update: HARD_QUESTION_THEME_ACTION_TAB + UPDATE_ACTION_SUFFIX,
    delete: HARD_QUESTION_THEME_ACTION_TAB + DELETE_ACTION_SUFFIX,
    [HARD_QUESTION_GROUP_TITLE_CAPABILITY]: HARD_QUESTION_THEME_ACTION_TAB + 'group-title-v1:' },
  hardQuestions: { create: HARD_QUESTION_ITEM_ACTION_TAB + CREATE_ACTION_SUFFIX, update: HARD_QUESTION_ITEM_ACTION_TAB + UPDATE_ACTION_SUFFIX,
    delete: HARD_QUESTION_ITEM_ACTION_TAB + DELETE_ACTION_SUFFIX },
  councils: { update: COUNCIL_ACTION_TAB + UPDATE_ACTION_SUFFIX },
  sermons: { create: SERMON_ACTION_TAB + CREATE_ACTION_SUFFIX, update: SERMON_ACTION_TAB + UPDATE_ACTION_SUFFIX,
    delete: SERMON_ACTION_TAB + DELETE_ACTION_SUFFIX,
    'sermon-source-note-links': SERMON_ACTION_TAB + 'source-note-links-v1:' },
  studyNotes: { create: STUDY_NOTE_ACTION_TAB + CREATE_ACTION_SUFFIX, update: STUDY_NOTE_ACTION_TAB + UPDATE_ACTION_SUFFIX,
    delete: STUDY_NOTE_ACTION_TAB + DELETE_ACTION_SUFFIX },
} satisfies Record<string, Partial<Record<TrackedActionOpening, string>>>;
export const RETIRABLE_EDITOR_PREFIX = JSON.stringify([RETIRABLE_TAB]).slice(0, -2);
export const RETIRABLE_ACTION_EDITOR_PREFIXES = [TAG_ACTION_TAB, PLAN_TEMPLATE_ACTION_TAB, PRAYER_ACTION_TAB,
  OCCASION_WORD_ACTION_TAB, OCCASION_TOPIC_ACTION_TAB, OCCASION_PLACE_ACTION_TAB, BIBLE_OWN_WORD_ACTION_TAB, BIBLE_THOUGHT_ACTION_TAB, PLAN_EDIT_ACTION_TAB, SERVICE_ORDER_ACTION_TAB,
  HARD_QUESTION_THEME_ACTION_TAB, HARD_QUESTION_ITEM_ACTION_TAB, COUNCIL_ACTION_TAB, SERMON_ACTION_TAB, STUDY_NOTE_ACTION_TAB]
  .map(prefix => JSON.stringify([prefix]).slice(0, -2));

export function retirableEditorIdentity(tabId: string, resource: ResourceRef, slot: string, suffix: string): string {
  return editorIdentity(RETIRABLE_TAB + tabId, resource, slot, suffix);
}

function trackedActionTabs(collection: string): Partial<Record<TrackedActionOpening, string>> | undefined {
  if (collection === 'tags' || collection === 'planTemplates' || collection === 'prayerRequests'
    || collection === 'occasionWords' || collection === 'occasionTopics' || collection === 'occasionPlaces' || collection === 'bibleOwnWords' || collection === 'bibleThoughts' || collection === 'planEdits'
    || collection === 'serviceOrders' || collection === 'hardQuestionThemes' || collection === 'hardQuestions'
    || collection === 'councils' || collection === 'sermons' || collection === 'studyNotes') return actionTabs[collection];
}

export function tracksActionOpening(collection: string, opening: TrackedActionOpening): boolean {
  return trackedActionTabs(collection)?.[opening] !== undefined;
}

export function actionEditorIdentity(tabId: string, resource: ResourceRef, suffix: string, opening: TrackedActionOpening): string {
  const prefix = trackedActionTabs(resource.collection)?.[opening] ?? '';
  return editorIdentity(prefix + tabId, resource, ACTION_SLOT, suffix);
}

export function groupTitleFallbackEditorIdentity(tabId: string, resource: ResourceRef, suffix: string): string {
  return editorIdentity(GROUP_TITLE_FALLBACK_TAB + tabId, resource, ACTION_SLOT, suffix);
}

export function isHardQuestionGroupTitleEditor(editorId: string): boolean {
  if (readRetirableActionEditor(editorId)?.opening === HARD_QUESTION_GROUP_TITLE_CAPABILITY) return true;
  try {
    const parts: unknown = JSON.parse(openingEditorId(editorId));
    return Array.isArray(parts) && parts[1] === 'hardQuestionThemes' && (
      parts[3] === HARD_QUESTION_THEME_REVIEW_SLOT || (parts[3] === ACTION_SLOT
        && typeof parts[0] === 'string' && parts[0].startsWith(GROUP_TITLE_FALLBACK_TAB))
    );
  } catch { return false; }
}

function retirableEditorParts(editorId: string): string[] | undefined {
  try {
    const parts: unknown = JSON.parse(openingEditorId(editorId));
    if (Array.isArray(parts) && parts.length === 5
      && parts.every(part => typeof part === 'string' && part.length > 0)
      && parts[0].startsWith(RETIRABLE_TAB)) return parts;
  } catch { /* A foreign identity does not own a retirement record. */ }
}

export function readRetirableActionEditor(editorId: string): { resource: ResourceRef; opening: TrackedActionOpening } | undefined {
  if (!RETIRABLE_ACTION_EDITOR_PREFIXES.some(prefix => editorId.startsWith(prefix))) return;
  const parts = retirableEditorParts(editorId);
  if (parts?.[3] !== ACTION_SLOT) return;
  const resource = { collection: parts[1], id: parts[2] };
  if (editorId !== editorIdentity(parts[0], resource, ACTION_SLOT, parts[4])) return;
  const tabs = trackedActionTabs(resource.collection);
  if (!tabs) return;
  for (const opening of Object.keys(tabs) as TrackedActionOpening[]) {
    const prefix = tabs[opening];
    if (prefix && parts[0].startsWith(prefix) && parts[0].length > prefix.length) return { resource, opening };
  }
}

/** Keep the five-part identity readable by older bundles. Recovery forks have their own IDs. */
export function isRetirableOrdinaryEditor(editorId: string): boolean {
  const parts = retirableEditorParts(editorId);
  return Boolean(parts && (parts[3] !== ACTION_SLOT || readRetirableActionEditor(editorId)));
}

const leasedAtomicPrefixes = { 'analysis-reshape': 'reshape-lease-v1:', 'council-carry': 'carry-lease-v1:',
  [HARD_QUESTION_GROUP_CREATE]: 'question-group-lease-v1:', [HARD_QUESTION_REORDER]: 'question-rank-lease-v1:' } as const;
export type LeasedAtomicAction = keyof typeof leasedAtomicPrefixes;
export const LEASED_ATOMIC_EDITOR_PREFIXES = Object.values(leasedAtomicPrefixes).map(prefix => JSON.stringify([prefix]).slice(0, -2));

export function leasedAtomicEditorId(kind: LeasedAtomicAction, leaseId: string, participantId: string): string {
  return JSON.stringify([leasedAtomicPrefixes[kind] + leaseId, kind, participantId]);
}

/** These three-part identities belong to one native batch in a new client. */
export function readLeasedAtomicAction(editorId: string): { kind: LeasedAtomicAction; leaseId: string } | null {
  if (!LEASED_ATOMIC_EDITOR_PREFIXES.some(prefix => editorId.startsWith(prefix))) return null;
  try {
    const parts: unknown = JSON.parse(editorId);
    if (!Array.isArray(parts) || parts.length !== 3 || (parts[1] !== 'analysis-reshape' && parts[1] !== 'council-carry' && parts[1] !== HARD_QUESTION_GROUP_CREATE && parts[1] !== HARD_QUESTION_REORDER)
      || typeof parts[2] !== 'string' || !parts[2] || typeof parts[0] !== 'string'
      || JSON.stringify(parts) !== editorId) return null;
    const kind: LeasedAtomicAction = parts[1];
    const prefix = leasedAtomicPrefixes[kind];
    if (!parts[0].startsWith(prefix)) return null;
    const leaseId = parts[0].slice(prefix.length);
    return /^[a-z0-9-]{1,80}$/i.test(leaseId) ? { kind, leaseId } : null;
  } catch {
    return null;
  }
}

/** The screen slot is the same for a fresh opening and its recovery forks. */
export function editorSlot(editorId: string): string | null {
  try {
    const parts: unknown = JSON.parse(openingEditorId(editorId));
    if (!Array.isArray(parts) || typeof parts[3] !== 'string' || (parts.length === 4 && parts[1] === 'manual')) return null;
    return parts[3];
  } catch {
    return null;
  }
}

const MANUAL_CHOICE_RECOVERY = 'manual-choice-recovery';
const SERMON_NOTE_CHOICE_RECOVERY = 'sermon-note-choice-recovery';
const protectedSermonRecoveries = {
  'sermon-header': { choice: 'sermon-header-choice-recovery', fork: ':sermon-header-recovery' },
  'sermon-church': { choice: 'sermon-church-choice-recovery', fork: ':sermon-church-recovery' },
  'sermon-preparation-check': { choice: 'sermon-preparation-check-choice-recovery', fork: ':sermon-preparation-check-recovery' },
  'sermon-scratch-text': { choice: 'sermon-scratch-text-choice-recovery', fork: ':sermon-scratch-text-recovery' },
  'sermon-scratch-removal': { choice: 'sermon-scratch-removal-choice-recovery', fork: ':sermon-scratch-removal-recovery' },
  'sermon-placed-sketch': { choice: 'sermon-placed-sketch-choice-recovery', fork: ':sermon-placed-sketch-recovery' },
  'sermon-amended-sketch': { choice: 'sermon-amended-sketch-choice-recovery', fork: ':sermon-amended-sketch-recovery' },
  'sermon-thought-lock': { choice: 'sermon-thought-lock-choice-recovery', fork: ':sermon-thought-lock-recovery' },
  'sermon-thought-removal': { choice: 'sermon-thought-removal-choice-recovery', fork: ':sermon-thought-removal-recovery' },
  'sermon-thought-placement': { choice: 'sermon-thought-placement-choice-recovery', fork: ':sermon-thought-placement-recovery' },
} as const;
type ProtectedSermonRecoveryKind = keyof typeof protectedSermonRecoveries;
const protectedKinds = Object.keys(protectedSermonRecoveries) as ProtectedSermonRecoveryKind[];
const choicePrefix = (choice: string) => JSON.stringify([choice]).slice(0, -1) + ',';
export const SERMON_NOTE_CHOICE_RECOVERY_PREFIX = choicePrefix(SERMON_NOTE_CHOICE_RECOVERY);
export const MANUAL_CHOICE_RECOVERY_PREFIX = choicePrefix(MANUAL_CHOICE_RECOVERY);

export function manualChoiceRecoveryIdentity(chosenId: string, laterId: string, kind?: 'sermon-note' | ProtectedSermonRecoveryKind): string {
  const name = kind === 'sermon-note' ? SERMON_NOTE_CHOICE_RECOVERY
    : kind ? protectedSermonRecoveries[kind].choice : MANUAL_CHOICE_RECOVERY;
  return JSON.stringify([name, chosenId, laterId]);
}

export function protectedSermonRecoveryKind(editorId: string): ProtectedSermonRecoveryKind | undefined {
  return protectedKinds.find(kind => {
    const protection = protectedSermonRecoveries[kind];
    return editorId.endsWith(protection.fork) || editorId.startsWith(choicePrefix(protection.choice));
  });
}

export function isSermonChoiceRecoveryIdentity(editorId: string, kind: ProtectedSermonRecoveryKind): boolean {
  return editorId.startsWith(choicePrefix(protectedSermonRecoveries[kind].choice)) && isManualChoiceRecoveryIdentity(editorId);
}

export function protectSermonRecoveryEditor(editorId: string, kind: ProtectedSermonRecoveryKind): string {
  const suffix = protectedSermonRecoveries[kind].fork;
  return editorId.endsWith(suffix) ? editorId : editorId + suffix;
}

export function isManualChoiceRecoveryIdentity(editorId: string): boolean {
  const kind = protectedSermonRecoveryKind(editorId);
  if (kind && editorId.endsWith(protectedSermonRecoveries[kind].fork)) return true;
  try {
    const parts: unknown = JSON.parse(editorId);
    return Array.isArray(parts) && parts.length === 3
      && (parts[0] === MANUAL_CHOICE_RECOVERY || parts[0] === SERMON_NOTE_CHOICE_RECOVERY
        || (kind !== undefined && parts[0] === protectedSermonRecoveries[kind].choice))
      && parts.slice(1).every(part => typeof part === 'string' && part.length > 0);
  } catch {
    return false;
  }
}

const RECOVERY_SUFFIX = ':recovery:';

export function recoveryEditorIdentity(editorId: string, suffix: string): string {
  const kind = protectedSermonRecoveryKind(editorId);
  const root = kind ? openingEditorId(editorId) : editorId;
  const fork = `${root}${RECOVERY_SUFFIX}${suffix}`;
  return kind ? protectSermonRecoveryEditor(fork, kind) : fork;
}

function openingEditorId(editorId: string): string {
  const protection = protectedSermonRecoveryKind(editorId);
  const suffix = protection ? protectedSermonRecoveries[protection].fork : undefined;
  const base = suffix && editorId.endsWith(suffix) ? editorId.slice(0, -suffix.length) : editorId;
  const split = base.lastIndexOf(RECOVERY_SUFFIX);
  return split > 0 && /^[a-z0-9-]+$/i.test(base.slice(split + RECOVERY_SUFFIX.length)) ? base.slice(0, split) : base;
}

/** Manual Saves may belong to an explicitly recovered, still resource-bound parent. */
export function areDifferentTabManualParents(sourceId: string, recipientId: string, resource: ResourceRef): boolean {
  return areDifferentTabEditors(openingEditorId(sourceId), openingEditorId(recipientId), resource);
}

export function areSameTabManualParents(sourceId: string, recipientId: string, resource: ResourceRef): boolean {
  const tab = tabForEditor(openingEditorId(sourceId), resource);
  return tab !== null && tab === tabForEditor(openingEditorId(recipientId), resource);
}

export function manualScopeIdentity(parentEditorId: string, slot: string, suffix?: string): string {
  return JSON.stringify(suffix === undefined ? [parentEditorId, 'manual', slot] : [parentEditorId, 'manual', slot, suffix]);
}

const RETIRABLE_MANUAL_SUFFIX = 'retirable-manual-v1:';
export const RETIRABLE_MANUAL_SCOPE_PREFIX = JSON.stringify([RETIRABLE_EDITOR_PREFIX]).slice(0, -2);

export function manualScopeParentPrefix(parentEditorId: string): string {
  return JSON.stringify([parentEditorId, 'manual']).slice(0, -1) + ',';
}

export function retirableManualScopeIdentity(parentEditorId: string, slot: string, suffix = ''): string {
  return manualScopeIdentity(parentEditorId, slot, RETIRABLE_MANUAL_SUFFIX + suffix);
}

function manualScopeParts(scopeId: string): [string, 'manual', string, string?] | null {
  try {
    const parts: unknown = JSON.parse(scopeId);
    if (!Array.isArray(parts) || (parts.length !== 3 && parts.length !== 4) || parts[1] !== 'manual'
      || !parts.every(part => typeof part === 'string' && part.length > 0)
      || scopeId !== manualScopeIdentity(parts[0], parts[2], parts[3])) return null;
    return [parts[0], 'manual', parts[2], parts[3]];
  } catch {
    return null;
  }
}

export function readManualScopeIdentity(scopeId: string): { parentEditorId: string; slot: string } | null {
  const parts = manualScopeParts(scopeId);
  return parts && { parentEditorId: parts[0], slot: parts[2] };
}

/** New forms with a tracked parent share its durable admission for live edits. */
export function retirableManualParent(scopeId: string): string | null {
  const parts = manualScopeParts(scopeId);
  return parts && parts[3]?.startsWith(RETIRABLE_MANUAL_SUFFIX) && isRetirableOrdinaryEditor(parts[0]) ? parts[0] : null;
}

export function captureLifetimeEditor(editorId: string): string | null {
  return isRetirableOrdinaryEditor(editorId) ? editorId : retirableManualParent(editorId);
}

function resourceEditorParts(editorId: string): [string, string, string, string, string] | undefined {
  try {
    const parts: unknown = JSON.parse(editorId);
    if (Array.isArray(parts) && parts.length === 5 && parts.every(part => typeof part === 'string' && part.length > 0)) {
      return parts as [string, string, string, string, string];
    }
  } catch { /* A legacy opaque identity has no resource in its key. */ }
}

/** A canonical document editor and its own manual or recovery scope have the same address. */
export function editorResourceFromIdentity(editorId: string): ResourceRef | undefined {
  const opening = openingEditorId(readManualScopeIdentity(editorId)?.parentEditorId ?? editorId);
  const parts = resourceEditorParts(opening);
  if (!parts) return;
  const [tab, collection, id, slot, suffix] = parts;
  const resource = { collection, id };
  return editorIdentity(tab, resource, slot, suffix) === opening ? resource : undefined;
}

function tabForEditor(editorId: string, resource: ResourceRef, oneShot = false): string | null {
  const parts = resourceEditorParts(editorId);
  return parts && parts[1] === resource.collection && parts[2] === resource.id && (parts[3] === ACTION_SLOT) === oneShot
    ? parts[0] : null;
}

export function isResourceActionEditor(editorId: string, resource: ResourceRef): boolean {
  return tabForEditor(openingEditorId(editorId), resource, true) !== null;
}

export function isDocumentEditor(editorId: string, resource: ResourceRef): boolean {
  return tabForEditor(openingEditorId(editorId), resource) !== null;
}

/** A one-shot editor behind a button of a list: it captures one action and closes. */
export const isListActionEditor = (editorId: string, resource: ResourceRef): boolean =>
  isResourceActionEditor(editorId, resource) && !isDocumentEditor(editorId, resource);

export function isDocumentEditorSlot(editorId: string, resource: ResourceRef, slot: string): boolean {
  const opening = openingEditorId(editorId);
  return tabForEditor(opening, resource) !== null && editorSlot(opening) === slot;
}

/** An editor and its manual forms or explicit recovery retain the same original opening. */
export function sharesEditorOpening(first: string, second: string): boolean {
  const root = (id: string) => openingEditorId(readManualScopeIdentity(id)?.parentEditorId ?? id);
  return root(first) === root(second);
}

/** A button of this page saves through a one-shot editor of its own. The tab behind both is the same. */
export function isActionOfSameTab(actionId: string, pageId: string, resource: ResourceRef): boolean {
  const tabId = (tab: string | null) => tab?.slice(tab.lastIndexOf(':') + 1);
  const action = tabId(tabForEditor(openingEditorId(actionId), resource, true));
  return Boolean(action) && action === tabId(tabForEditor(openingEditorId(pageId), resource));
}

/** A cross-tab continuation needs two ordinary, fully resource-bound editor identities. */
export function areDifferentTabEditors(sourceId: string, recipientId: string, resource: ResourceRef): boolean {
  const source = tabForEditor(sourceId, resource), recipient = tabForEditor(recipientId, resource);
  return source !== null && recipient !== null && source !== recipient;
}
