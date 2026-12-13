import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { toast } from 'sonner';

import StructurePage from '@/(pages)/(private)/sermons/[id]/structure/page';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { manualChoiceRecoveryIdentity } from '@/data-engine/editorIdentity';
import { captureOutlinePointPlacement } from '@/data-engine/outlinePointPlacement';
import { planOutlinePointPlacement } from '@/data-engine/outlinePointPlacement.server';
import { replaceResourceOutline } from '@/data-engine/outlinePlacementResource';
import { advanceResourceSnapshot, applyCommand } from '@/data-engine/protocol';
import { DataEngineProvider } from '@/data-engine/react.client';
import { DataSession } from '@/data-engine/session';
import { documentEngineHarness, settleEngine } from '@test-utils/documentEngineHarness';
import { TestProviders } from '@test-utils/test-providers';

jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' }, loading: false }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));
jest.mock('@/hooks/useRouteId', () => ({ useRouteId: () => 'sermon' }));
jest.mock('@/hooks/useAiUsage', () => ({ useAiUsage: () => require('@test-utils/aiUsage').aiUsageStub() }));
jest.mock('@/hooks/useTextDictation', () => ({ useTextDictation: () => ({}) }));
jest.mock('@/components/thought/ThoughtTextHeader', () => ({ ThoughtTextHeader: () => null }));
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), prefetch: jest.fn() }),
  useSearchParams: () => new URLSearchParams('mode=focus&section=main'),
  usePathname: () => '/sermons/sermon/structure',
}));
jest.mock('@/components/ExportButtons', () => ({ __esModule: true, default: () => null }));

const actions = [
  { kind: 'point', success: 'structure.movePointMoved' },
  { kind: 'nest', success: 'structure.movePointNested' },
  { kind: 'promote', success: 'structure.moveSubPointPromoted' },
  { kind: 'sketch', success: 'structure.moveSketchMoved' },
] as const;
const parent = { id: 'opening', text: 'Original parent', subPoints: [{ id: 'child', text: 'Child', position: 1000 }] };
const destination = { id: 'receiving', text: 'Receiving parent' };
const scratch = [{ id: 'sketch', text: 'Note on opening', section: 'main', outlinePointId: parent.id, createdAt: '2026-11-07T10:00:00Z' }];
const outline = { introduction: [], main: [parent, destination], conclusion: [] };
const resource = { collection: 'sermons', id: 'sermon' };
const row = (id: string) => {
  const element = document.querySelector<HTMLElement>('[data-mover-item="' + id + '"]');
  if (!element) throw new Error('Waiting for ' + id);
  return element;
};
async function move(kind: typeof actions[number]['kind']) {
  const item = kind === 'sketch' ? await screen.findByTestId('node-sketch-sketch')
    : await waitFor(() => row(kind === 'promote' ? 'child' : 'opening'));
  const button = within(item).getAllByRole('button', { name: 'structure.movePoint' })[0];
  fireEvent.click(button);
  const dialog = within(await screen.findByRole('dialog'));
  if (kind === 'point') {
    const section = within(dialog.getByRole('region', { name: 'structure.introduction' }));
    fireEvent.click(section.getByRole('button', { name: 'structure.movePointIntoSection' }));
  } else if (kind === 'promote') {
    const section = within(dialog.getByRole('region', { name: 'structure.mainPart' }));
    fireEvent.click(section.getByRole('button', { name: 'structure.moveSubPointPromoteToStart' }));
  } else {
    const group = within(dialog.getByRole('group', { name: kind === 'nest' ? 'structure.movePointNestUnder' : destination.text }));
    fireEvent.click(group.getByRole('button', { name: 'structure.moveSubPointIntoPoint' }));
  }
}

function setup(refuse: boolean | 'elsewhere' = false) {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const harness = documentEngineHarness({
    resource, metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false },
    value: { userId: 'owner', title: 'Test sermon', verse: '', date: '2026-11-07', thoughts: [], scratch, outline },
  }, { apply: async (command, saved) => {
    await held;
    if (refuse === 'elsewhere') return { kind: 'acknowledged', operationId: command.operationId,
      snapshot: advanceResourceSnapshot(saved, saved.value!, command.operationId, ['outline']) };
    if (refuse) return { kind: 'refused', operationId: command.operationId, code: 'invalid-document' };
    if (command.kind !== 'update' || !command.outlinePointPlacement || !saved.value) return applyCommand(command, saved);
    const planned = planOutlinePointPlacement(command, saved, 'outline', saved.value);
    if ('conflict' in planned) return { kind: 'conflict', operationId: command.operationId, snapshot: saved, conflicts: [planned.conflict] };
    const placed = replaceResourceOutline('sermons', saved.value, planned.outline);
    return { kind: 'acknowledged', operationId: command.operationId,
      snapshot: advanceResourceSnapshot(saved, placed, command.operationId, ['outline']) };
  } });
  jest.mocked(createBrowserDataEngine).mockImplementation(() => harness.createBrowser({ withCollections: true }));
  const pending = jest.spyOn(toast, 'message').mockReturnValue('pending-move');
  const success = jest.spyOn(toast, 'success').mockReturnValue('confirmed-move');
  const dismiss = jest.spyOn(toast, 'dismiss');
  const view = render(<TestProviders><DataEngineProvider><StructurePage /></DataEngineProvider></TestProviders>);
  return { harness, pending, success, dismiss,
    answer: () => act(async () => { release(); await settleEngine(); }),
    close: () => { release(); view.unmount(); pending.mockRestore(); success.mockRestore(); dismiss.mockRestore(); },
  };
}

it.each(actions.flatMap(action => [true, false].map(refuse => ({ ...action, refuse }))))(
  'waits for the saved destination of $kind (refused $refuse)', async ({ kind, success, refuse }) => {
    const test = setup(refuse);
    try {
      await move(kind);
      await waitFor(() => expect(test.harness.transport.send).toHaveBeenCalledTimes(1), { timeout: 3000 });
      expect(test.success).not.toHaveBeenCalled();
      await waitFor(() => expect(test.pending).toHaveBeenCalledWith('structure.movePending', expect.objectContaining({
        action: expect.objectContaining({ label: 'structure.undo' }),
      })));
      await test.answer();
      if (refuse) {
        await waitFor(() => expect(test.dismiss).toHaveBeenCalledWith('pending-move'));
        expect(test.success).not.toHaveBeenCalled();
        expect(test.harness.server.metadata?.revision).toBe(1);
      } else {
        await waitFor(() => expect(test.success).toHaveBeenCalledWith(success, expect.objectContaining({ id: 'pending-move' })));
        expect(test.harness.server.metadata?.revision).toBe(2);
      }
    } finally { test.close(); }
  });

it.each(actions)('keeps Undo available while $kind waits for the server', async ({ kind, success }) => {
  const test = setup();
  try {
    await move(kind);
    await waitFor(() => expect(test.harness.transport.send).toHaveBeenCalledTimes(1), { timeout: 3000 });
    await waitFor(() => expect(test.pending).toHaveBeenCalledTimes(1));
    if (kind === 'point') expect(document.querySelector('[data-mover-item="opening"]')).toBeNull();
    const offered = test.pending.mock.calls[0][1] as { action: { label: string; onClick: () => void } };
    expect(offered.action.label).toBe('structure.undo');
    await act(async () => { offered.action.onClick(); await settleEngine(); });
    expect(test.dismiss).toHaveBeenCalledWith('pending-move');
    expect(test.success).not.toHaveBeenCalled();
    await test.answer();
    await waitFor(() => expect(test.harness.server.metadata?.revision).toBe(3), { timeout: 3000 });
    expect(test.harness.server.value?.outline).toEqual(outline);
    expect(test.harness.server.value?.scratch).toMatchObject(scratch);
    if (kind !== 'point') expect(test.success.mock.calls.some(([text]) => text === success)).toBe(false);
    await waitFor(() => expect(test.success).toHaveBeenCalledTimes(1));
  } finally { test.close(); }
});

it.each(actions)('hides the old destination when the saved $kind stands elsewhere', async ({ kind }) => {
  const test = setup('elsewhere');
  try {
    await move(kind);
    await waitFor(() => expect(test.harness.transport.send).toHaveBeenCalledTimes(1), { timeout: 3000 });
    await waitFor(() => expect(test.pending).toHaveBeenCalledTimes(1));
    await test.answer();
    await waitFor(() => expect(test.dismiss).toHaveBeenCalledWith('pending-move'));
    expect(test.success).not.toHaveBeenCalled();
    expect(test.harness.server.metadata?.revision).toBe(2);
  } finally { test.close(); }
});

it('names each unsaved point move before the person chooses which to open', async () => {
  const value = { userId: 'owner', title: 'Test sermon', verse: '', date: '2026-11-07', thoughts: [], outline };
  const harness = documentEngineHarness({ resource, metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false }, value });
  const reversed = { ...outline, main: [destination, parent] };
  for (const moved of [parent, destination]) {
    const editorId = manualChoiceRecoveryIdentity('refused', moved.id);
    const session = new DataSession(harness.server);
    session.edit({ ...value, outline: reversed });
    const placement = captureOutlinePointPlacement(outline, reversed, moved.id, 'g1', 1, null)!;
    await harness.checkpoints.create({ owner: 'owner', editorId, checkpoint: session.checkpoint(), prepared: null, unfinalized: [],
      retainedManualChoice: { base: value, outlinePointPlacement: placement } });
  }
  jest.mocked(createBrowserDataEngine).mockImplementation(() => harness.createBrowser({ withCollections: true }));
  const view = render(<TestProviders><DataEngineProvider><StructurePage /></DataEngineProvider></TestProviders>);
  try {
    const select = await screen.findByRole('combobox', { name: 'dataSync.recoveryLabel' });
    expect(within(select).getByRole('option', { name: /Original parent.*pointPlacement.after/ })).toBeInTheDocument();
    expect(within(select).getByRole('option', { name: /Receiving parent.*pointPlacement.before/ })).toBeInTheDocument();
  } finally { view.unmount(); }
});
