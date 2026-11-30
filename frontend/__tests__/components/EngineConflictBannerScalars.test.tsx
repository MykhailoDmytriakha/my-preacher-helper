import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React, { useEffect } from 'react';

import { EngineConflictBanner } from '@/components/EngineConflictBanner';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { editorIdentity } from '@/data-engine/editorIdentity';
import { DataEngineProvider, useDocumentActions } from '@/data-engine/react.client';
import { documentEngineHarness, settleEngine } from '@test-utils/documentEngineHarness';

import type { DocumentData } from '@/data-engine/types';

jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' } }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));
jest.mock('next/navigation', () => ({ usePathname: () => '/dashboard' }));
const mockTranslate = (key: string) => key;
jest.mock('@locales/useTranslation', () => ({ useTranslation: () => ({ t: mockTranslate, language: 'en' }) }));

let actions: ReturnType<typeof useDocumentActions> | null = null;
function Actions() { const current = useDocumentActions(); useEffect(() => { actions = current; }); return null; }
const at = '2026-09-01T00:00:00.000Z';
const step = { id: 'changed-step', templateId: 'private-template', order: 1, durationMin: 5, instanceTitle: 'Opening step', instanceNotes: 'Keep the accepted note.' };
const group = { userId: 'owner', title: 'Home group', description: '', status: 'active', templates: [], flow: [step], meetingDates: [], createdAt: at, updatedAt: at };

async function preview(collection: string, field: string, value: DocumentData, local: DocumentData[string], remote: DocumentData[string], screenOwned = false) {
  const resource = { collection, id: 'scalar-choice' };
  const harness = documentEngineHarness({ resource, value, metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  render(<DataEngineProvider><Actions /><EngineConflictBanner pollMs={25} /></DataEngineProvider>);
  await waitFor(() => expect(actions?.ready).toBe(true));
  harness.silentRemote({ [field]: remote });
  const editor = screenOwned ? await harness.engine.openEditor(resource, editorIdentity('test-tab', resource, 'default', 'scalar-page')) : null;
  await act(async () => {
    if (editor) { await editor.edit({ ...value, [field]: local }); await editor.save(); }
    else await actions!.commit(resource, current => ({ ...current!, [field]: local }));
    await settleEngine(); await settleEngine();
  });
  editor?.close({ flush: false });
  await screen.findByText(screenOwned ? 'dataSync.screenDraftBody' : 'freshness.conflictTitle');
  const labels = field === 'steps' ? ['steps', 'legacyRecovery.field.steps'] : [`legacyRecovery.field.${field}`];
  const shown = (screenOwned ? screen.getByText(content => labels.some(label => content.startsWith(`${label}: `)))
    : screen.getByLabelText('dataSync.yourVersion')).textContent ?? '';
  expect(shown).toContain('Opening step');
  expect(shown).not.toMatch(/changed-step|private-template|order:|updatedAt/);
  expect(harness.server.value?.[field]).toEqual(remote);
  expect(harness.server.value?.title).toBe(value.title);
  return shown;
}

const durationPreview = (durationMin: number | null, screenOwned = false) => preview('groups', 'flow', group, [{ ...step, durationMin }], [{ ...step, durationMin: 8 }], screenOwned);

describe('authored scalar values in saved-version choices', () => {
  beforeEach(() => { process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS = 'groups,councils,serviceOrders'; actions = null; });
  afterEach(() => { delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS; });

  it.each([12, 0])('shows a changed duration of %s with its step, label and unit', async duration => {
    expect(await durationPreview(duration)).toBe(`legacyRecovery.field.flow: Opening step\nlegacyRecovery.field.duration: ${duration} groupFlow.minutesShort`);
  });

  it('makes an explicitly cleared duration identifiable', async () => {
    expect(await durationPreview(null)).toContain('Opening step\nlegacyRecovery.field.duration: legacyRecovery.absent');
  });

  it('shows duration decisions owned by a screen after that screen is closed', async () => {
    expect(await durationPreview(12, true)).toContain('legacyRecovery.field.duration: 12 groupFlow.minutesShort');
  });

  it('copies the same labelled duration that the person reviewed', async () => {
    const previous = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const secure = Object.getOwnPropertyDescriptor(window, 'isSecureContext');
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
    try {
      const shown = await durationPreview(null, true);
      expect(shown).toContain('legacyRecovery.field.duration: legacyRecovery.absent');
      fireEvent.click(screen.getByText('freshness.copyTextAction'));
      await waitFor(() => expect(writeText).toHaveBeenCalledWith(shown));
    } finally {
      if (previous) Object.defineProperty(navigator, 'clipboard', previous); else Reflect.deleteProperty(navigator, 'clipboard');
      if (secure) Object.defineProperty(window, 'isSecureContext', secure); else Reflect.deleteProperty(window, 'isSecureContext');
    }
  });

  it.each([false, true])('keeps a step flag decision scoped to what is shown (also edited words: %s)', async withWords => {
    const resource = { collection: 'serviceOrders', id: 'flag-versions' };
    const item = { id: 'flag-step', title: 'Opening step', body: 'Keep these words.' };
    const value = { userId: 'owner', title: 'Sunday service', steps: [item], rank: 1, createdAt: at, updatedAt: at };
    const harness = documentEngineHarness({ resource, value, metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
    jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
    render(<DataEngineProvider><Actions /><EngineConflictBanner pollMs={25} /></DataEngineProvider>);
    await waitFor(() => expect(actions?.ready).toBe(true));
    harness.silentRemote({ steps: [{ ...item, flagged: false }] });
    await act(async () => { await actions!.commit(resource, current => ({ ...current!, steps: [{ ...item, flagged: true,
      ...(withWords && { body: 'A private local paragraph' }) }] })); await settleEngine(); });
    if (withWords) {
      const comparison = await screen.findByRole('region', { name: 'dataSync.versionComparison' });
      expect(within(comparison).getByLabelText('dataSync.yourVersion')).toHaveTextContent('A private local paragraph');
      expect(within(comparison).getByLabelText('dataSync.storedVersion')).toHaveTextContent('Keep these words.');
      expect(screen.getByRole('button', { name: 'freshness.conflictKeepMine' })).toBeVisible();
      expect(screen.queryByRole('button', { name: 'dataSync.useLocalVersion' })).not.toBeInTheDocument();
      return;
    }
    const panel = await screen.findByRole('region', { name: 'dataSync.versionComparison' });
    expect(within(panel).getByLabelText('dataSync.yourVersion')).toHaveTextContent('serviceOrders.flagHistory.marked');
    expect(within(panel).getByLabelText('dataSync.storedVersion')).toHaveTextContent('serviceOrders.flagHistory.unmarked');
    expect(screen.getByRole('button', { name: 'dataSync.useLocalVersion' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'dataSync.useStoredVersion' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'freshness.conflictKeepMine' })).not.toBeInTheDocument();
    expect(screen.queryByText('Keep these words.')).not.toBeInTheDocument();
    jest.spyOn(harness.engine, 'takeStoredVersion').mockRejectedValue(new Error('An exact field choice needs its shown checkpoint'));
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      fireEvent.click(screen.getByRole('button', { name: 'dataSync.useStoredVersion' }));
      fireEvent.click(await screen.findByRole('button', { name: 'dataSync.confirmStoredField.confirm' }));
      await waitFor(() => expect(panel).not.toBeInTheDocument());
      expect(harness.server.value?.steps).toEqual([{ ...item, flagged: false }]);
    } finally { error.mockRestore(); }
  });

  it.each([
    { label: 'choose saved and keep authored words', rowId: 'step', local: false },
    { label: 'choose local on a long legacy step ID', rowId: 'x'.repeat(129), local: true },
  ])('settles the service step Scripture comparison: $label', async ({ rowId, local }) => {
    const resource = { collection: 'serviceOrders', id: 'scripture-versions' };
    const item = { id: rowId, title: 'Reading', body: 'Original words', scriptureRefs: ['John 3:16'] };
    const value = { userId: 'owner', title: 'Sunday service', steps: [item], rank: 1, createdAt: at, updatedAt: at };
    const harness = documentEngineHarness({ resource, value, metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
    jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
    render(<DataEngineProvider><Actions /><EngineConflictBanner pollMs={25} /></DataEngineProvider>);
    await waitFor(() => expect(actions?.ready).toBe(true));
    harness.silentRemote({ steps: [{ ...item, scriptureRefs: ['John 3:18'] }] });
    await act(async () => {
      await actions!.commit(resource, current => ({ ...current!, steps: [{ ...item, body: 'Independently authored words', scriptureRefs: ['John 3:17'] }] }));
      await settleEngine();
    });
    const panel = await screen.findByRole('region', { name: 'dataSync.versionComparison' });
    expect(within(panel).getByLabelText('dataSync.yourVersion')).toHaveTextContent('John 3:17');
    expect(within(panel).getByLabelText('dataSync.storedVersion')).toHaveTextContent('John 3:18');
    fireEvent.click(screen.getByRole('button', { name: local ? 'dataSync.useLocalVersion' : 'dataSync.useStoredVersion' }));
    if (!local) fireEvent.click(await screen.findByRole('button', { name: 'dataSync.confirmStoredField.confirm' }));
    await waitFor(() => expect(harness.server.value?.steps).toEqual([
      { ...item, body: 'Independently authored words', scriptureRefs: [local ? 'John 3:17' : 'John 3:18'] },
    ]));
  });

  it('shows both versions of the same step title without showing unrelated text', async () => {
    const resource = { collection: 'serviceOrders', id: 'step-title-versions' };
    const item = { id: 'step', title: 'Opening step', body: 'Keep these words.' };
    const value = { userId: 'owner', title: 'Sunday service', steps: [item], rank: 1, createdAt: at, updatedAt: at };
    const harness = documentEngineHarness({ resource, value, metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
    jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
    render(<DataEngineProvider><Actions /><EngineConflictBanner pollMs={25} /></DataEngineProvider>);
    await waitFor(() => expect(actions?.ready).toBe(true));
    harness.silentRemote({ steps: [{ ...item, title: '' }] });
    await act(async () => {
      await actions!.commit(resource, current => ({ ...current!, steps: [{ ...item, title: 'Opening from phone' }] }));
      await settleEngine();
    });
    const panel = await screen.findByRole('region', { name: 'dataSync.versionComparison' });
    expect(within(panel).getByLabelText('dataSync.yourVersion')).toHaveTextContent('Opening from phone');
    expect(within(panel).getByLabelText('dataSync.storedVersion')).toHaveTextContent('serviceOrders.flagHistory.untitled');
    expect(screen.queryByText('Keep these words.')).not.toBeInTheDocument();
  });

  it.each([true, false])('names a changed service-order mark when it becomes %s', async flagged => {
    const item = { id: 'changed-step', title: 'Opening step', body: 'Keep these words.', flagged: !flagged };
    const value = { userId: 'owner', title: 'Sunday service', steps: [item], rank: 1, createdAt: at, updatedAt: at };
    const shown = await preview('serviceOrders', 'steps', value, [{ ...item, flagged }], []);
    expect(shown).toContain(`Opening step\nserviceOrders.flag: legacyRecovery.${flagged ? 'valueOn' : 'valueOff'}`);
    expect(shown).toContain('legacyRecovery.field.steps: Opening step');
    expect(shown).not.toContain('Keep these words.');
  });

  it.each([true, false])('names the council assembly choice when it becomes %s', async forAssembly => {
    const item = { id: 'changed-step', title: 'Opening step', summary: 'Keep these words.', questions: [], options: [], forAssembly: !forAssembly };
    const value = { userId: 'owner', title: 'Council', status: 'preparing', topics: [item], createdAt: at, updatedAt: at };
    const shown = await preview('councils', 'topics', value, [{ ...item, forAssembly }], []);
    expect(shown).toContain(`Opening step\ncouncil.topic.forAssembly: legacyRecovery.${forAssembly ? 'valueOn' : 'valueOff'}`);
  });

  it('keeps an unchanged duration quiet when only the leader note changed', async () => {
    const shown = await preview('groups', 'flow', group, [{ ...step, instanceNotes: 'Newly authored note.' }], []);
    expect(shown).toContain('Opening step\nNewly authored note.');
    expect(shown).not.toContain('groupFlow.minutesShort');
  });
});
