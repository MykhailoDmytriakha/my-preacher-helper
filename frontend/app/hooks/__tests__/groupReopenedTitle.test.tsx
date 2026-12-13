import { act, renderHook, waitFor } from '@testing-library/react';

import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { DataEngineProvider } from '@/data-engine/react.client';
import { useGroupPageEditor } from '@/hooks/useGroupPageEditor';
import { documentEngineHarness, settleEngine } from '@test-utils/documentEngineHarness';

jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' } }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));
jest.mock('@locales/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));

const resource = { collection: 'groups', id: 'group-1' };
const stored = { userId: 'owner', title: 'Original', status: 'draft', createdAt: 'c', updatedAt: 'u', meetingDates: [], templates: [], flow: [] };
afterEach(() => { jest.mocked(createBrowserDataEngine).mockReset(); });

it('does not offer the earlier group title while a later save of the reopened page continues it', async () => {
  const harness = documentEngineHarness({ resource, value: stored, metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
  jest.mocked(createBrowserDataEngine).mockImplementation(options => { const browser = harness.createBrowser(options); browser.engine.setOnline(false); return browser; });
  const wrapper = ({ children }: { children: React.ReactNode }) => <DataEngineProvider>{children}</DataEngineProvider>;
  const read = (view: any) => ({ title: view.result.current.title, phase: view.result.current.feedback.props.status?.phase,
    choices: (view.result.current.feedback.props.recoveryChoices ?? []).map((c: any) => ({ title: c.title, preview: c.preview })) });
  const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise(r => setTimeout(r, 400)); await settleEngine(); }); };
  let view = renderHook(() => useGroupPageEditor(resource.id), { wrapper });
  await waitFor(() => expect(view.result.current.title).toBe('Original'));
  await act(async () => { view.result.current.setTitle('Title one'); });
  await settle();
  expect(read(view)).toMatchObject({ title: 'Title one', phase: 'queued', choices: [] });
  view.unmount(); await act(async () => { await settleEngine(); });
  view = renderHook(() => useGroupPageEditor(resource.id), { wrapper });
  await waitFor(() => expect(view.result.current.title).toBe('Title one'));
  await settle();
  expect(read(view)).toMatchObject({ title: 'Title one', phase: 'queued', choices: [] });
  await act(async () => { view.result.current.setTitle('Title two'); });
  await settle();
  expect(read(view)).toMatchObject({ title: 'Title two', phase: 'queued', choices: [] });
  await act(async () => { harness.engine.setOnline(true); await settleEngine(); });
  await settle();
  expect(harness.server.value?.title).toBe('Title two');
  expect(read(view)).toMatchObject({ title: 'Title two', phase: 'saved', choices: [] });
  view.unmount();
});
