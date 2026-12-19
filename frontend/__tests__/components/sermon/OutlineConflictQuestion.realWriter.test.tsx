import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';

import { createEngineStructureWriter } from '@/(pages)/(private)/sermons/[id]/structure/useEngineStructureWriter';
import { useOutlineConflict, type OutlineConflictPayload } from '@/components/plan-editor/useOutlineConflict';
import { OutlineConflictQuestion } from '@/components/sermon/OutlineConflictQuestion';
import { draftKey, findDraftCopies, saveDraft } from '@/utils/durableDraft';

import type { StructureWriter } from '@/components/sermon/structureWriter';
import type { DocumentData } from '@/data-engine/types';
import type { PersistedConflict } from '@/hooks/usePersistedConflict';
import type { Sermon, SermonOutline } from '@/models/models';

/**
 * «KEEP MINE» DECIDES ONLY THE POINT IT WAS ASKED ABOUT — on the page's question, with the production writer.
 * (BUG-20261011-keep-mine-overwrites-other-points; these cases stood on the «Редактор структуры» window until it
 * left on 2026-12-07.) The answer is written over the version that was SHOWN: a point the other device deleted or
 * rewrote since must not come back or be overwritten — the write is refused again and the person is asked again.
 * Only the document's storage boundary is held here; the merge and the refusal are the writer's own.
 */
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn() } }));
jest.mock('@/data-engine/react.client', () => ({ ...jest.requireActual('@/data-engine/react.client'), discoverLegacyRecovery: () => [] }));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' } }) }));

const OWNER = 'owner';
let ID = 'sermon', cases = 0;
const plan = (p1: string, p2: string): SermonOutline => ({ introduction: [], main: [{ id: 'p1', text: p1 }, { id: 'p2', text: p2 }], conclusion: [] });
// The laptop opened «Grace · Mercy» and rewrote p1; the phone had rewritten both before the laptop saved.
const opened = plan('Grace', 'Mercy');
const laptop = plan('Grace, on the laptop', 'Mercy');
let server: SermonOutline;
let writer: StructureWriter;
const sermon = () => ({ id: ID, userId: OWNER, title: 'Sermon', verse: '', date: '2026-07-01', thoughts: [], outline: server }) as unknown as Sermon;
const plant = (payload: OutlineConflictPayload) =>
  saveDraft<PersistedConflict<OutlineConflictPayload>>(draftKey(OWNER, ID, 'conflict:outlineConflict'), { payload, actualRevision: 0 });
const kept = () => findDraftCopies<PersistedConflict<OutlineConflictPayload>>(OWNER, ID, 'conflict:outlineConflict').map(copy => copy.value.payload);
const words = () => server.main.map(point => point.text);

function Page() {
  const recovery = useOutlineConflict(OWNER, ID);
  return <OutlineConflictQuestion sermonId={ID} writer={writer} recovery={recovery} engineQuestionOpen={false} />;
}
const review = async () => fireEvent.click(await screen.findByRole('button', { name: 'freshness.reviewAction' }));
const press = async (name: string) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); };
/** Asked again: one question with the choice on offer — not the notice that only offers to send the old answer once more. */
const expectAskedAgain = async (answer = 'freshness.conflictKeepMine') => {
  await waitFor(() => expect(screen.getByText('freshness.conflictTitle')).toBeVisible());
  expect(screen.queryByText('structure.planQuestion.notWritten')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'dataSync.retry' })).not.toBeInTheDocument();
  if (!screen.queryByRole('button', { name: answer })) await review();
  expect(screen.getByRole('button', { name: answer })).toBeEnabled();
  expect(kept()).toHaveLength(1);
};

beforeEach(() => {
  ID = `real-writer-${cases += 1}`;
  localStorage.clear();
  server = plan('Grace, on the phone', 'Mercy, on the phone');
  writer = createEngineStructureWriter({ update: async apply => {
    const next = apply({ ...sermon() } as unknown as DocumentData) as unknown as Sermon;
    server = next.outline!;
  } }, OWNER);
});
afterEach(() => localStorage.clear());

describe('a question about one point, answered «keep mine» on the page', () => {
  beforeEach(() => plant({ outline: laptop, baseOutline: opened, serverOutline: server }));

  it("keeps this screen's p1 and the phone's p2", async () => {
    render(<Page />);
    await review();
    await press('freshness.conflictKeepMine');

    await waitFor(() => expect(words()).toEqual(['Grace, on the laptop', 'Mercy, on the phone']));
    await waitFor(() => expect(kept()).toEqual([]));
  });

  it('does not bring back a point deleted after both titles were shown, and asks again', async () => {
    render(<Page />);
    await review();
    expect(screen.getByLabelText('dataSync.yourVersion')).toHaveTextContent('Grace, on the laptop');
    expect(screen.getByLabelText('dataSync.storedVersion')).toHaveTextContent('Grace, on the phone');

    server = { ...server, main: server.main.filter(point => point.id !== 'p1') };
    await press('freshness.conflictKeepMine');

    await expectAskedAgain('planEditor.useWholeLocalStructure');
    expect(words()).toEqual(['Mercy, on the phone']);
  });

  it('asks again, rather than overwrite, when the phone rewrote another point of mine while the question was open', async () => {
    // The laptop had rewritten both points; the phone only p1. The question is about p1.
    localStorage.clear();
    server = plan('Grace, on the phone', 'Mercy');
    plant({ outline: plan('Grace, on the laptop', 'Mercy, on the laptop'), baseOutline: opened, serverOutline: server });
    render(<Page />);
    await review();

    server = plan('Grace, on the phone', 'Mercy, rewritten on the phone later');
    await press('freshness.conflictKeepMine');

    // «Keep mine» is offered again, against the plan as it is now; the phone's later words are untouched.
    await expectAskedAgain();
    expect(words()[1]).toBe('Mercy, rewritten on the phone later');
  });

  it('answers the same after the page was left during the question and opened again', async () => {
    const first = render(<Page />);
    await review();
    first.unmount();

    // A real unmount: the refusal and the version it was made on are read back from the device.
    render(<Page />);
    await review();
    expect(screen.getByLabelText('dataSync.yourVersion')).toHaveTextContent('Grace, on the laptop');
    expect(screen.getByLabelText('dataSync.storedVersion')).toHaveTextContent('Grace, on the phone');
    await press('freshness.conflictKeepMine');

    await waitFor(() => expect(words()).toEqual(['Grace, on the laptop', 'Mercy, on the phone']));
    await waitFor(() => expect(kept()).toEqual([]));
  });
});

it('does not bring back a deleted point when it resumes an answer chosen before the page was closed', async () => {
  // «Mine» was chosen for p1 against the copy shown then; the write did not go. Since then the phone deleted p1.
  const compared = server;
  plant({ outline: plan('Grace, on the laptop', 'Mercy, on the phone'), baseOutline: compared, serverOutline: compared, resolution: 'local',
    titleChoice: { target: { kind: 'point', id: 'p1' }, text: 'Grace, on the phone' } });
  server = { ...server, main: server.main.filter(point => point.id !== 'p1') };

  render(<Page />);

  // This browser has no Web Locks. Confirm resuming the answer on this page.
  await screen.findByRole('button', { name: 'buttons.save' });
  await press('buttons.save');
  // The kept answer is sent once, is refused, and becomes a question again — the point stays deleted,
  // and nothing more is written until the person has looked at the two plans and chosen.
  await waitFor(() => expect(screen.getByText('freshness.conflictTitle')).toBeVisible());
  expect(screen.queryByRole('button', { name: 'planEditor.useWholeLocalStructure' })).not.toBeInTheDocument();
  await expectAskedAgain('planEditor.useWholeLocalStructure');
  expect(words()).toEqual(['Mercy, on the phone']);
});

it('asks to choose a whole plan when the two cannot be told apart point by point, and writes nothing before the choice', async () => {
  // This side nested «One» under «Two»; the other side gave «One» a new sub-point. No point-by-point answer exists.
  const base: SermonOutline = { introduction: [], conclusion: [],
    main: [{ id: 'p1', text: 'One', subPoints: [{ id: 's', text: 'Original child', position: 1 }] }, { id: 'p2', text: 'Two' }] };
  const local: SermonOutline = { introduction: [], conclusion: [], main: [{ id: 'p2', text: 'Two', subPoints: [{ id: 'p1', text: 'One', position: 1 }] }] };
  server = { ...base, main: [{ ...base.main[0], subPoints: [...base.main[0].subPoints!, { id: 'new', text: 'New child from phone', position: 2 }] }, base.main[1]] };
  plant({ outline: local, baseOutline: base, serverOutline: server });

  render(<Page />);
  // Nothing can be answered before the two plans are looked at.
  expect(await screen.findByRole('button', { name: 'freshness.reviewAction' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'planEditor.useWholeLocalStructure' })).not.toBeInTheDocument();
  await review();

  // Not «keep mine» for one point: the two plans, whole, side by side, and a choice between them.
  expect(screen.queryByRole('button', { name: 'freshness.conflictKeepMine' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'planEditor.useWholeLocalStructure' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'dataSync.useStoredVersion' })).toBeEnabled();
  expect(screen.getByText('structure.planQuestion.wholeDescription')).toBeVisible();
  expect(screen.getByLabelText('dataSync.storedVersion')).toHaveTextContent('New child from phone');
  expect(screen.getByLabelText('dataSync.storedVersion')).toHaveTextContent('Original child');
  // This side's plan as it would be saved: «One» stands under «Two».
  expect(screen.getByLabelText('dataSync.yourVersion')).toHaveTextContent('Two');
  expect(screen.getByLabelText('dataSync.yourVersion')).not.toHaveTextContent('New child from phone');
  expect(server.main[0].subPoints?.map(item => item.id)).toEqual(['s', 'new']);
  expect(kept()).toHaveLength(1);
});

it('leaves the restored title alone until a kept answer is confirmed, even with a free browser lock', async () => {
  // A closed tab could read this answer but could not replace or remove it after the person
  // took the saved plan. Restoring p1 on the phone made the stale answer applicable again.
  plant({ outline: plan('Grace, on the laptop', 'Mercy, on the phone'), baseOutline: server, serverOutline: server,
    resolution: 'local', titleChoice: { target: { kind: 'point', id: 'p1' }, text: 'Grace, on the phone' } });
  const previous = Object.getOwnPropertyDescriptor(navigator, 'locks');
  Object.defineProperty(navigator, 'locks', { configurable: true, value: {
    request: async (_: string, _options: LockOptions, callback: LockGrantedCallback) => callback({} as Lock),
  } });
  try {
    await act(async () => { render(<Page />); });
    expect(words()).toEqual(['Grace, on the phone', 'Mercy, on the phone']);
    expect(screen.getByRole('alert')).toHaveTextContent('Grace, on the laptop');
    await press('structure.planQuestion.removeCopy');
    expect(words()).toEqual(['Grace, on the phone', 'Mercy, on the phone']);
    expect(kept()).toEqual([]);
  } finally {
    if (previous) Object.defineProperty(navigator, 'locks', previous);
    else Reflect.deleteProperty(navigator, 'locks');
  }
});
