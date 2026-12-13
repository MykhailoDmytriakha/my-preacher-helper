import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import en from '../../../locales/en/translation.json';
import ru from '../../../locales/ru/translation.json';
import uk from '../../../locales/uk/translation.json';
import { DataSyncStatus, STATUS_SETTLE_MS } from '../DataSyncStatus';
import { isSyncTrouble } from '../status';
import { knownRefusalCodes, refusalKey } from '@/utils/actionFailureMessage';
import { useServerUnavailable } from '@/hooks/useServerUnavailable';
import { ServerUnavailableNoticeContext } from '@/hooks/useServerUnavailableNotice';
import type { ReactElement, ReactNode } from 'react';
import { diagnosticEvents } from '@/utils/appDiagnostics';
import { __resetServerAvailabilityForTests, reportServerAvailable, reportServerUnavailable } from '@/utils/serverAvailability';
import { reloadPage } from '@/utils/reloadPage';
import { holdQuietScreen } from '@/utils/quietScreen';

import type { SyncPhase, SyncStatus } from '../status';

jest.mock('@/utils/reloadPage', () => ({ reloadPage: jest.fn() }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => {
  const dictionary = jest.requireActual('../../../locales/en/translation.json');
  return key.split('.').reduce((value, part) => value?.[part], dictionary) ?? key;
} }) }));
const status = (phase: SyncPhase, extras: Partial<SyncStatus> = {}): SyncStatus => ({ phase, freshness: 'server', checking: false, readFailed: false, hasForeignChange: false, canSave: false, canRemove: false, canAcceptRemote: false, canKeepLocal: false, ...extras });
const deferred = () => { let resolve!: () => void; let reject!: (reason: unknown) => void; const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const discardText = (en as unknown as { common?: { discardText?: { title?: string; confirm?: string; keep?: string } } }).common?.discardText;
const discardTitle = discardText?.title ?? 'common.discardText.title';
const discardConfirm = discardText?.confirm ?? 'common.discardText.confirm';
const discardKeep = discardText?.keep ?? 'common.discardText.keep';
const confirmDiscardDialog = async () => {
  await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
  fireEvent.click(screen.getByRole('button', { name: discardConfirm }));
};

describe('DataSyncStatus', () => {
  it('requires separate placement and title choices and sends them together once', async () => {
    const apply = jest.fn();
    const keep = jest.fn(), accept = jest.fn();
    const title = { id: 'point', mine: 'Words on this device', stored: 'Words on the other device', label: 'Point title' };
    const conflict = status('conflict', { canKeepLocal: true, canAcceptRemote: true });
    render(<DataSyncStatus subject="outline" status={conflict} onKeepLocal={keep} onAcceptRemote={accept}
      comparison={{ identity: 'shown-revision', title: 'Subpoint position', mine: 'Left parent', stored: 'Right parent',
        outlineReview: { titles: [title], apply } }} />);
    const position = screen.getByRole('group', { name: 'Subpoint position' });
    const titleGroup = screen.getByRole('group', { name: 'Point title' });
    const submit = screen.getByRole('button', { name: en.dataSync.applyReviewedVersions });
    expect(submit).toBeDisabled();
    fireEvent.click(within(position).getByRole('radio', { name: new RegExp('Right parent') }));
    expect(submit).toBeDisabled();
    fireEvent.click(within(titleGroup).getByRole('radio', { name: new RegExp(title.mine) }));
    fireEvent.click(submit);
    await waitFor(() => expect(apply).toHaveBeenCalledWith('remote', [{ id: title.id, mine: title.mine, stored: title.stored, side: 'local' }]));
    expect(apply).toHaveBeenCalledTimes(1);
    expect(keep).not.toHaveBeenCalled();
    expect(accept).not.toHaveBeenCalled();
  });

  it.each([false, true])('asks only about words after settled placement (can accept remote: %s)', async canAcceptRemote => {
    const apply = jest.fn();
    const note = { id: 'note:child', field: 'note' as const, mine: 'Phone notes', stored: 'Desktop notes' };
    render(<DataSyncStatus subject="outline" status={status('conflict', { canKeepLocal: true, canAcceptRemote })}
      onKeepLocal={jest.fn()} onAcceptRemote={jest.fn()}
      comparison={{ identity: 'settled-position', title: 'Subpoint position', mine: '', stored: '',
        outlineReview: { titles: [{ ...note, label: 'Point note' }], apply, placementSettled: true } }} />);
    expect(screen.queryByRole('group', { name: 'Subpoint position' })).not.toBeInTheDocument();
    const submit = screen.getByRole('button', { name: en.dataSync.applyReviewedVersions });
    expect(submit).toBeDisabled();
    fireEvent.click(within(screen.getByRole('group', { name: 'Point note' })).getByRole('radio', { name: /Phone notes/ }));
    fireEvent.click(submit);
    await waitFor(() => expect(apply).toHaveBeenCalledWith(canAcceptRemote ? 'remote' : 'local', [{ ...note, side: 'local' }]));
  });

  it('withholds unavailable placement directions and resets choices when a different revision is shown', () => {
    const apply = jest.fn();
    const conflict = status('conflict', { canKeepLocal: true, canAcceptRemote: false });
    const field = { id: 'point', mine: 'Local words', stored: 'Saved words', label: 'Point title' };
    const view = (identity: string) => <DataSyncStatus subject="outline" status={conflict} onKeepLocal={jest.fn()} onAcceptRemote={jest.fn()}
      comparison={{ identity, title: 'Subpoint position', mine: 'Left parent', stored: 'Right parent', outlineReview: { titles: [field], apply } }} />;
    const { rerender } = render(view('old'));
    expect(screen.getByRole('radio', { name: /Right parent/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('radio', { name: /Left parent/ }));
    fireEvent.click(screen.getByRole('radio', { name: /Saved words/ }));
    expect(screen.getByRole('button', { name: en.dataSync.applyReviewedVersions })).toBeEnabled();
    rerender(view('new'));
    expect(screen.getByRole('button', { name: en.dataSync.applyReviewedVersions })).toBeDisabled();
    expect(apply).not.toHaveBeenCalled();
  });

  it.each(['conflict', 'refused'] as const)('names a %s deletion honestly and keeps the record without discarding text', async phase => {
    const keep = jest.fn(), accept = jest.fn();
    const deletion = { ...status(phase, { canKeepLocal: true, canAcceptRemote: true }), deleting: true };
    render(<DataSyncStatus subject="delete" status={deletion} onKeepLocal={keep} onAcceptRemote={accept} />);
    expect(screen.queryByRole('button', { name: en.freshness.conflictKeepMine })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: phase === 'refused' ? en.dataSync.retryDelete : en.dataSync.deleteAnyway })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: en.dataSync.keepRecord }));
    await waitFor(() => expect(accept).toHaveBeenCalledTimes(1));
    expect(keep).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('keeps selected-field corrections as ordinary text choices', async () => {
    const keep = jest.fn();
    const manual = { ...status('conflict', { canKeepLocal: true, canAcceptRemote: true }), deleting: false };
    render(<DataSyncStatus subject="form" status={manual} onKeepLocal={keep} onAcceptRemote={jest.fn()} />);
    expect(screen.queryByRole('button', { name: en.dataSync.deleteAnyway })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: en.freshness.conflictKeepMine }));
    await waitFor(() => expect(keep).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('asks before repeating a deletion and withdraws it when that decision is no longer available', async () => {
    const keep = jest.fn(), accept = jest.fn();
    const deletion = { ...status('conflict', { canKeepLocal: true, canAcceptRemote: true }), deleting: true };
    const { rerender } = render(<DataSyncStatus subject="delete" status={deletion} onKeepLocal={keep} onAcceptRemote={accept} />);
    fireEvent.click(screen.getByRole('button', { name: en.dataSync.deleteAnyway }));
    const first = await screen.findByRole('dialog');
    fireEvent.click(within(first).getByRole('button', { name: en.common.cancel }));
    await waitFor(() => expect(screen.getByRole('button', { name: en.dataSync.deleteAnyway })).toBeEnabled());
    expect(keep).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: en.dataSync.deleteAnyway }));
    await screen.findByRole('dialog');
    rerender(<DataSyncStatus subject="delete" status={status('saved')} onKeepLocal={keep} onAcceptRemote={accept} />);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(keep).not.toHaveBeenCalled();
    rerender(<DataSyncStatus subject="delete" status={deletion} onKeepLocal={keep} onAcceptRemote={accept} />);
    fireEvent.click(screen.getByRole('button', { name: en.dataSync.deleteAnyway }));
    const final = await screen.findByRole('dialog');
    fireEvent.click(within(final).getByRole('button', { name: en.common.delete }));
    await waitFor(() => expect(keep).toHaveBeenCalledTimes(1));
    expect(accept).not.toHaveBeenCalled();
  });

  it('makes earlier unfinished drafts visible beside an otherwise saved document', () => {
    render(<DataSyncStatus subject="doc" status={status('saved')} recoveryChoices={[{ id: 'earlier', title: 'Unfinished draft' }]} />);
    expect(screen.getByRole('status')).toHaveTextContent(en.dataSync.unfinishedWork);
    expect(screen.queryByText(en.dataSync.phase.saved)).not.toBeInTheDocument();
  });
  const phases = Object.keys(en.dataSync.phase) as SyncPhase[];
  it.each(phases.filter(isSyncTrouble))('renders the trouble phase %s with translated copy', phase => {
    render(<DataSyncStatus subject="doc" status={status(phase)} />);
    expect(screen.getByRole('status')).toHaveTextContent(en.dataSync.phase[phase]);
    for (const locale of [en, ru, uk]) expect(locale.dataSync.phase[phase]).toBeTruthy();
  });
  /*
   * WHEN EVERYTHING GOES AS EXPECTED, NOTHING IS SHOWN (owner, 2026-09-29): "Saved." sat above every
   * engine screen and the line came and went with each keystroke, moving the page.
   */
  it.each(phases.filter(phase => !isSyncTrouble(phase)))('says nothing in the ordinary %s phase', phase => {
    const { container } = render(<DataSyncStatus subject="doc" status={status(phase)} onRetry={jest.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('never offers discard or overwrite actions for an unknown pending command or a deleted resource', () => {
    const keep = jest.fn(), accept = jest.fn(), retry = jest.fn();
    const { rerender } = render(<DataSyncStatus subject="doc" status={status('unknown')} onKeepLocal={keep} onAcceptRemote={accept} onRetry={retry} />);
    expect(screen.queryByText(en.dataSync.keepLocal)).not.toBeInTheDocument();
    expect(screen.queryByText(en.dataSync.acceptRemote)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.dataSync.retry })).toBeEnabled();
    rerender(<DataSyncStatus subject="doc" status={status('deleted', { canAcceptRemote: true })} onKeepLocal={keep} onAcceptRemote={accept} />);
    expect(screen.queryByText(en.dataSync.keepLocal)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.dataSync.acceptRemote })).toBeEnabled();
    expect(keep).not.toHaveBeenCalled(); expect(accept).not.toHaveBeenCalled();
  });

  it('reuses the conflict banner when both explicit resolutions are allowed and prevents duplicate actions', async () => {
    const waiting = deferred(), keep = jest.fn(() => waiting.promise), accept = jest.fn();
    render(<DataSyncStatus subject="doc" status={status('conflict', { canKeepLocal: true, canAcceptRemote: true })} onKeepLocal={keep} onAcceptRemote={accept} />);
    expect(screen.getByRole('alert')).toHaveTextContent(en.freshness.conflictTitle);
    const button = screen.getByRole('button', { name: en.freshness.conflictKeepMine });
    fireEvent.click(button); fireEvent.click(button);
    await act(async () => { await Promise.resolve(); });
    expect(keep).toHaveBeenCalledTimes(1); expect(button).toBeDisabled();
    await act(async () => waiting.resolve());
    await waitFor(() => expect(screen.getByRole('button', { name: en.freshness.conflictTakeTheirs })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: en.freshness.conflictTakeTheirs }));
    await confirmDiscardDialog();
    await act(async () => { await Promise.resolve(); }); expect(accept).toHaveBeenCalledTimes(1);
  });

  it('asks before taking the stored copy from the conflict banner', async () => {
    const accept = jest.fn();
    render(<DataSyncStatus subject="doc" status={status('conflict', { canKeepLocal: true, canAcceptRemote: true })} onKeepLocal={jest.fn()} onAcceptRemote={accept} />);

    fireEvent.click(screen.getByRole('button', { name: en.freshness.conflictTakeTheirs }));
    await act(async () => { await Promise.resolve(); });
    expect(accept).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toHaveTextContent(discardTitle);

    fireEvent.click(screen.getByRole('button', { name: discardKeep }));
    expect(accept).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: en.freshness.conflictTakeTheirs })).toBeEnabled());

    fireEvent.click(screen.getByRole('button', { name: en.freshness.conflictTakeTheirs }));
    await confirmDiscardDialog();
    await act(async () => { await Promise.resolve(); });
    expect(accept).toHaveBeenCalledTimes(1);
  });

  it('does the action that was clicked even when the screen re-renders before it starts', async () => {
    // Screens pass fresh callbacks on every render. A re-render between the click and the start
    // of the action (the engine still reporting while the person clicks) used to drop the click.
    const conflict = status('conflict', { canKeepLocal: true, canAcceptRemote: true });
    const keep = jest.fn(), accept = jest.fn(), keepNext = jest.fn(), acceptNext = jest.fn();
    const { rerender } = render(<DataSyncStatus subject="doc" status={conflict} onKeepLocal={keep} onAcceptRemote={accept} />);
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: en.freshness.conflictKeepMine }));
      rerender(<DataSyncStatus subject="doc" status={conflict} onKeepLocal={keepNext} onAcceptRemote={acceptNext} />);
    });
    await act(async () => { await Promise.resolve(); });
    expect(keep).toHaveBeenCalledTimes(1); expect(keepNext).not.toHaveBeenCalled();
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: en.freshness.conflictTakeTheirs }));
      rerender(<DataSyncStatus subject="doc" status={conflict} onKeepLocal={keep} onAcceptRemote={accept} />);
    });
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await confirmDiscardDialog();
    await act(async () => { await Promise.resolve(); });
    expect(acceptNext).toHaveBeenCalledTimes(1); expect(accept).not.toHaveBeenCalled();
  });

  /** BUG-20261003-sync-actions-unlock-on-rerender: the lock belongs to the subject, not to the callbacks. */
  it('keeps every action locked while one runs, even when the screen passes fresh callbacks', async () => {
    const conflict = status('conflict', { canKeepLocal: true, canAcceptRemote: true });
    const waiting = deferred(), keep = jest.fn(() => waiting.promise), acceptNext = jest.fn();
    const { rerender } = render(<DataSyncStatus subject="sermon-1" status={conflict} onKeepLocal={keep} onAcceptRemote={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: en.freshness.conflictKeepMine }));
    await act(async () => { await Promise.resolve(); });
    rerender(<DataSyncStatus subject="sermon-1" status={conflict} onKeepLocal={jest.fn()} onAcceptRemote={acceptNext} />);
    const theirs = screen.getByRole('button', { name: en.freshness.conflictTakeTheirs });
    expect(theirs).toBeDisabled();
    fireEvent.click(theirs); await act(async () => { await Promise.resolve(); });
    expect(acceptNext).not.toHaveBeenCalled();
    await act(async () => waiting.resolve());
    expect(theirs).toBeEnabled();
    fireEvent.click(theirs); await confirmDiscardDialog(); await act(async () => { await Promise.resolve(); });
    expect(acceptNext).toHaveBeenCalledTimes(1);
  });

  it('frees the actions of another subject at once, whatever still hangs for the previous one', async () => {
    const conflict = status('conflict', { canKeepLocal: true, canAcceptRemote: true });
    const hanging = deferred(), acceptOther = jest.fn();
    const { rerender } = render(<DataSyncStatus subject="sermon-1" status={conflict} onKeepLocal={() => hanging.promise} onAcceptRemote={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: en.freshness.conflictKeepMine }));
    await act(async () => { await Promise.resolve(); });
    rerender(<DataSyncStatus subject="sermon-2" status={conflict} onKeepLocal={jest.fn()} onAcceptRemote={acceptOther} />);
    const theirs = screen.getByRole('button', { name: en.freshness.conflictTakeTheirs });
    expect(theirs).toBeEnabled();
    fireEvent.click(theirs); await act(async () => { await Promise.resolve(); });
    expect(acceptOther).not.toHaveBeenCalled();
    await confirmDiscardDialog(); await act(async () => { await Promise.resolve(); });
    expect(acceptOther).toHaveBeenCalledTimes(1);
    // The previous subject's late failure is not this one's.
    await act(async () => hanging.reject(new Error('Old sermon failure')));
    expect(screen.queryByRole('alert', { name: /Old sermon/ })).not.toBeInTheDocument();
    expect(screen.queryByText(en.dataSync.actionFailed)).not.toBeInTheDocument();
  });

  it('keeps a subject locked when the block comes back to it while its action still runs', async () => {
    const conflict = status('conflict', { canKeepLocal: true, canAcceptRemote: true });
    const hanging = deferred(), accept = jest.fn();
    const view = (subject: string) => <DataSyncStatus subject={subject} status={conflict} onKeepLocal={() => hanging.promise} onAcceptRemote={accept} />;
    const { rerender } = render(view('sermon-1'));
    fireEvent.click(screen.getByRole('button', { name: en.freshness.conflictKeepMine }));
    await act(async () => { await Promise.resolve(); });
    rerender(view('sermon-2'));
    rerender(view('sermon-1'));
    expect(screen.getByRole('button', { name: en.freshness.conflictTakeTheirs })).toBeDisabled();
    await act(async () => hanging.resolve());
    expect(screen.getByRole('button', { name: en.freshness.conflictTakeTheirs })).toBeEnabled();
  });

  /** BUG-20261003-date-form-accepts-impossible-day: "keep mine" sends the form, so the form's checks come first. */
  it('keeps mine only when the surrounding form passes its own checks', async () => {
    const conflict = status('conflict', { canKeepLocal: true, canAcceptRemote: true });
    const keep = jest.fn();
    const Form = ({ noValidate = false, valid }: { noValidate?: boolean; valid: boolean }) => <form noValidate={noValidate}>
      <input aria-label="date" ref={input => input?.setCustomValidity(valid ? '' : 'There is no such day in the calendar')} />
      <DataSyncStatus subject="doc" status={conflict} onKeepLocal={keep} onAcceptRemote={jest.fn()} />
    </form>;
    const { rerender } = render(<Form valid={false} />);
    fireEvent.click(screen.getByRole('button', { name: en.freshness.conflictKeepMine }));
    await act(async () => { await Promise.resolve(); });
    expect(keep).not.toHaveBeenCalled();
    rerender(<Form valid />);
    fireEvent.click(screen.getByRole('button', { name: en.freshness.conflictKeepMine }));
    await act(async () => { await Promise.resolve(); });
    expect(keep).toHaveBeenCalledTimes(1);
    // A form that checks itself is left to its own checks.
    rerender(<Form noValidate valid={false} />);
    fireEvent.click(screen.getByRole('button', { name: en.freshness.conflictKeepMine }));
    await act(async () => { await Promise.resolve(); });
    expect(keep).toHaveBeenCalledTimes(2);
  });

  /** BUG-20261003-document-retry-error-hidden: the failure stays said across the re-render it causes. */
  it('keeps saying that a retry failed when the screen re-renders with fresh callbacks', async () => {
    const trouble = status('unknown');
    const { rerender } = render(<DataSyncStatus subject="sermon-1" status={trouble} onRetry={jest.fn().mockRejectedValue(new Error('Queue unreadable'))} />);
    fireEvent.click(screen.getByRole('button', { name: en.dataSync.retry }));
    rerender(<DataSyncStatus subject="sermon-1" status={trouble} onRetry={jest.fn()} />);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(screen.getByRole('alert')).toHaveTextContent('Queue unreadable');
  });

  it('keeps refusal correction and remote acceptance separate from conflict detection', async () => {
    const keep = jest.fn(), accept = jest.fn();
    const { rerender } = render(<DataSyncStatus subject="doc" status={status('refused', { canKeepLocal: true })} onKeepLocal={keep} />);
    fireEvent.click(screen.getByRole('button', { name: en.dataSync.keepLocal }));
    await act(async () => { await Promise.resolve(); }); expect(keep).toHaveBeenCalledTimes(1);
    rerender(<DataSyncStatus subject="doc" status={status('remoteChanged', { canAcceptRemote: true })} onAcceptRemote={accept} />);
    fireEvent.click(screen.getByRole('button', { name: en.dataSync.acceptRemote }));
    await confirmDiscardDialog();
    await act(async () => { await Promise.resolve(); }); expect(accept).toHaveBeenCalledTimes(1);
  });

  it('withdraws an acceptance question when its subject changes', async () => {
    const accept = jest.fn();
    const { rerender } = render(<DataSyncStatus subject="note-1" status={status('refused', { canAcceptRemote: true })} onAcceptRemote={accept} />);
    fireEvent.click(screen.getByRole('button', { name: en.dataSync.acceptRemote }));
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    rerender(<DataSyncStatus subject="note-2" status={status('refused', { canAcceptRemote: true })} onAcceptRemote={accept} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(accept).not.toHaveBeenCalled();
  });

  it('says why a save too large for one piece was refused, under the refusal itself', () => {
    render(<DataSyncStatus subject="doc" status={status('refused', { canKeepLocal: true, refusalCode: 'resource-exhausted' })} onKeepLocal={jest.fn()} />);
    expect(screen.getByText(en.dataSync.phase.refused)).toBeInTheDocument();
    expect(screen.getByText(en.dataSync.failure.tooLargeToSave)).toBeInTheDocument();
  });

  it('explains a locked point and only offers the stored position', () => {
    render(<DataSyncStatus subject="sermon" status={status('refused', { canAcceptRemote: true, refusalCode: 'outline-point-locked' })}
      onKeepLocal={jest.fn()} onAcceptRemote={jest.fn()} onRetry={jest.fn()} />);
    expect(screen.getByText(en.structure.pointLocked)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.dataSync.acceptRemote })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.dataSync.keepLocal })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.dataSync.retry })).not.toBeInTheDocument();
  });

  it.each(knownRefusalCodes())('says a refusal reason only for listed Save failures: %s', code => {
    const key = refusalKey(code)!;
    const sentence = key.split('.').reduce<unknown>((value, part) => (value as Record<string, unknown>)?.[part], en) as string;
    const view = render(<DataSyncStatus subject="doc" status={status('refused', { canKeepLocal: true, refusalCode: code })} onKeepLocal={jest.fn()} />);
    expect(screen.getByText(en.dataSync.phase.refused)).toBeInTheDocument();
    if (code === 'resource-exhausted' || code === 'outline-point-locked') expect(screen.getByText(sentence)).toBeInTheDocument();
    else expect(screen.queryByText(sentence)).not.toBeInTheDocument();
    view.unmount();
  });

  it('asks before accepting the stored copy from a non-conflict refusal', async () => {
    const accept = jest.fn();
    render(<DataSyncStatus subject="doc" status={status('refused', { canAcceptRemote: true })} onAcceptRemote={accept} />);

    fireEvent.click(screen.getByRole('button', { name: en.dataSync.acceptRemote }));
    await act(async () => { await Promise.resolve(); });
    expect(accept).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toHaveTextContent(discardTitle);

    fireEvent.click(screen.getByRole('button', { name: discardKeep }));
    expect(accept).not.toHaveBeenCalled();
    expect(screen.getByText(en.dataSync.phase.refused)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: en.dataSync.acceptRemote })).toBeEnabled());

    fireEvent.click(screen.getByRole('button', { name: en.dataSync.acceptRemote }));
    await confirmDiscardDialog();
    await act(async () => { await Promise.resolve(); });
    expect(accept).toHaveBeenCalledTimes(1);
  });

  it('reports local storage and read failures, and surfaces a failed retry without claiming a save', async () => {
    jest.useFakeTimers();
    const retry = jest.fn().mockRejectedValue(new Error('Storage full'));
    render(<DataSyncStatus subject="doc" status={status('localFailure', { freshness: 'cache', checking: true, readFailed: true })} error="Draft not durable" onRetry={retry} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Draft not durable');
    // Freshness and read trouble are said once they last, not on every passing check.
    act(() => { jest.advanceTimersByTime(STATUS_SETTLE_MS); });
    jest.useRealTimers();
    expect(screen.getByRole('status')).toHaveTextContent(en.dataSync.freshness.cache);
    expect(screen.queryByText(en.dataSync.checking)).not.toBeInTheDocument(); expect(screen.getByText(en.dataSync.readFailed)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: en.dataSync.retry }));
    await act(async () => { await Promise.resolve(); }); expect(retry).toHaveBeenCalledTimes(1);
  });

  it('requires an explicit human-labeled recovery choice and never selects a draft by itself', async () => {
    const recover = jest.fn();
    const choices = [{ id: 'first', title: 'Yesterday’s sermon', preview: 'A recognizable opening' }, { id: 'second', title: 'This morning’s draft' }];
    const { rerender } = render(<DataSyncStatus subject="doc" status={status('draft')} recoveryChoices={choices} onRecover={recover} />);
    expect(recover).not.toHaveBeenCalled();
    const button = screen.getByRole('button', { name: en.dataSync.recover }); expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText(en.dataSync.recoveryLabel), { target: { value: 'first' } });
    expect(screen.getByText('A recognizable opening')).toBeInTheDocument();
    fireEvent.click(button); await act(async () => { await Promise.resolve(); }); expect(recover).toHaveBeenCalledWith('first');
    rerender(<DataSyncStatus subject="doc" status={status('draft')} recoveryChoices={[choices[1]]} onRecover={recover} recoveryLoading recoveryError="Could not read another draft" />);
    expect(screen.getByRole('button', { name: en.dataSync.recover })).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('Could not read another draft');
  });

  // BUG-20261202-settled-series-action-still-offered: the owner, 02.12 — «если у нас есть правильная
  // версия на сервере, почему iPad не предлагает выбрать правильную версию сервера».
  it('offers the server version in one press only for a copy the server already holds', async () => {
    const keepServer = jest.fn(async () => undefined);
    const { rerender } = render(<DataSyncStatus subject="series" status={null} selectSingleChoice onRecover={jest.fn()}
      recoveryChoices={[{ id: 'funerals', title: 'Funerals', preview: 'Adding items to a series', keepServer }]} />);
    expect(screen.getByText(en.dataSync.serverAlreadyHolds)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: en.dataSync.keepServerVersion }));
    await act(async () => { await Promise.resolve(); });
    expect(keepServer).toHaveBeenCalledTimes(1);
    rerender(<DataSyncStatus subject="series" status={null} selectSingleChoice onRecover={jest.fn()}
      recoveryChoices={[{ id: 'funerals', title: 'Funerals', preview: 'Adding items to a series' }]} />);
    expect(screen.queryByText(en.dataSync.serverAlreadyHolds)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.dataSync.keepServerVersion })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.dataSync.recover })).toBeEnabled();
    expect(ru.dataSync.keepServerVersion).toBe('Оставить как на сервере'); expect(uk.dataSync.keepServerVersion).toBeTruthy();
  });

  it('shows a sole confirmed result without labeling it an unsaved change', async () => {
    const keepServer = jest.fn(async () => undefined);
    const confirmed = { id: 'church', title: 'Sermon', preview: 'Church not specified', canOpen: false, keepServer };
    const draft = { id: 'draft', title: 'A new draft', preview: 'Later words' };
    const recover = jest.fn();
    const { rerender } = render(<DataSyncStatus subject="sermon" status={null} selectSingleChoice onRecover={recover}
      recoveryChoices={[confirmed]} />);
    expect(screen.getByText(confirmed.preview)).toBeInTheDocument();
    expect(screen.getByText(en.dataSync.serverAlreadyHolds)).toBeInTheDocument();
    expect(screen.queryByLabelText(en.dataSync.recoveryLabel)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: en.dataSync.keepServerVersion }));
    await act(async () => { await Promise.resolve(); });
    expect(keepServer).toHaveBeenCalledTimes(1);

    rerender(<DataSyncStatus subject="sermon" status={null} selectSingleChoice onRecover={recover}
      recoveryChoices={[confirmed, draft]} />);
    const choices = screen.getByLabelText(en.dataSync.recoveryLabel);
    fireEvent.change(choices, { target: { value: draft.id } });
    expect(screen.getByText(draft.preview)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: en.dataSync.recover }));
    await act(async () => { await Promise.resolve(); });
    expect(recover).toHaveBeenCalledWith(draft.id);
  });

  /*
   * Drafts are discovered by `useRecoveryDiscovery` when a screen opens, so a "Find saved drafts"
   * button only repeated that search and sat on every engine screen as an unexplained control
   * (owner, 2026-09-29: "непонятная кнопка … везде показывается").
   */
  it('offers no button to search for drafts; found drafts appear on their own', () => {
    const { container, rerender } = render(<DataSyncStatus subject="doc" status={status('saved')} />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(container).toBeEmptyDOMElement();
    rerender(<DataSyncStatus subject="doc" status={status('saved')} recoveryChoices={[{ id: 'earlier', title: 'Unfinished draft' }]} />);
    expect(screen.getByRole('status')).toHaveTextContent(en.dataSync.unfinishedWork);
    expect(screen.getByRole('option', { name: 'Unfinished draft' })).toBeInTheDocument();
  });

  it('stays quiet while a change travels as expected, and speaks as soon as the app cannot resolve it', () => {
    const retry = jest.fn();
    const { rerender } = render(<DataSyncStatus subject="doc" status={status('draft')} onRetry={retry} />);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.dataSync.retry })).not.toBeInTheDocument();
    rerender(<DataSyncStatus subject="doc" status={status('unknown')} onRetry={retry} />);
    expect(screen.getByRole('status')).toHaveTextContent(en.dataSync.phase.unknown);
    expect(screen.getByRole('button', { name: en.dataSync.retry })).toBeInTheDocument();
    rerender(<DataSyncStatus subject="doc" status={status('saved')} error="Disk full" />);
    expect(screen.getByRole('alert')).toHaveTextContent('Disk full');
  });

  it('names its subject only together with something worth saying', () => {
    const { container, rerender } = render(<DataSyncStatus subject="doc" title="Settings" status={status('saved', { freshness: 'cache' })} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<DataSyncStatus subject="doc" title="Settings" status={status('refused')} />);
    expect(screen.getByRole('region', { name: 'Settings' })).toHaveTextContent('Settings');
    expect(screen.getByRole('status')).toHaveTextContent(en.dataSync.phase.refused);
  });

  it('reports action errors, ignores late errors of a subject no longer shown, and renders nothing without information', async () => {
    const { container, rerender, unmount } = render(<DataSyncStatus subject="doc" status={null} />); expect(container).toBeEmptyDOMElement();
    const old = deferred(), retry = jest.fn(() => old.promise);
    rerender(<DataSyncStatus subject="old-account" status={status('unknown', { freshness: 'unknown' })} onRetry={retry} />);
    fireEvent.click(screen.getByRole('button', { name: en.dataSync.retry })); await act(async () => { await Promise.resolve(); });
    const fresh = jest.fn().mockRejectedValue(undefined);
    rerender(<DataSyncStatus subject="new-account" status={status('unknown')} onRetry={fresh} />);
    await act(async () => old.reject(new Error('Old account failure'))); expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: en.dataSync.retry })); await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole('alert')).toHaveTextContent(en.dataSync.actionFailed);
    unmount();
  });
});

/*
 * THE PAGE DOES NOT JUMP ON A BACKGROUND CHECK. Measured live on a council 2026-09-27: after two
 * quiet minutes the engine checks the server every ~16 s, and every check inserted "Checking for
 * updates…" under "Saved." for a tenth of a second — the whole council moved down 20 px and back.
 * The owner read it as the page jumping every thirty seconds while he was only reading.
 */
describe('background checks leave the page still', () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });

  it('says nothing about a routine check', () => {
    const { container, rerender } = render(<DataSyncStatus subject="doc" status={status('saved')} />);
    const still = container.textContent;
    rerender(<DataSyncStatus subject="doc" status={status('saved', { checking: true })} />);
    expect(container.textContent).toBe(still);
  });

  it('does not flash freshness or read trouble that passes within the check', () => {
    const { container, rerender } = render(<DataSyncStatus subject="doc" status={status('saved')} onRetry={jest.fn()} />);
    const still = container.textContent;
    rerender(<DataSyncStatus subject="doc" status={status('saved', { freshness: 'unknown', checking: true, readFailed: true })} onRetry={jest.fn()} />);
    expect(container.textContent).toBe(still);
    act(() => { jest.advanceTimersByTime(STATUS_SETTLE_MS - 1); });
    rerender(<DataSyncStatus subject="doc" status={status('saved')} onRetry={jest.fn()} />);
    act(() => { jest.advanceTimersByTime(STATUS_SETTLE_MS); });
    expect(container.textContent).toBe(still);
  });

  it('does not announce an unconfirmed copy while the app is still checking without a failure', () => {
    const { container } = render(<DataSyncStatus subject="doc" status={status('saved', { freshness: 'unknown' })} onRetry={jest.fn()} />);
    act(() => { jest.advanceTimersByTime(STATUS_SETTLE_MS * 3); });
    expect(container).toBeEmptyDOMElement();
  });

  it('keeps the independent read failure and Retry when another panel covers the refused Save', async () => {
    const retry = jest.fn();
    const refused = status('refused', { freshness: 'cache', readFailed: true, canKeepLocal: true, canAcceptRemote: true });
    render(<DataSyncStatus subject="doc" status={refused} deliveryCovered onRetry={retry}
      onKeepLocal={jest.fn()} onAcceptRemote={jest.fn()} />);
    act(() => { jest.advanceTimersByTime(STATUS_SETTLE_MS); });
    expect(screen.queryByText(en.dataSync.phase.refused)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.dataSync.keepLocal })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.dataSync.acceptRemote })).not.toBeInTheDocument();
    expect(screen.getByText(en.dataSync.freshness.cache)).toBeInTheDocument();
    expect(screen.getByText(en.dataSync.readFailed)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: en.dataSync.retry }));
    await act(async () => { await Promise.resolve(); });
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('says so once the device copy or a failed check lasts', () => {
    const retry = jest.fn();
    render(<DataSyncStatus subject="doc" status={status('saved', { freshness: 'cache', readFailed: true })} onRetry={retry} />);
    act(() => { jest.advanceTimersByTime(STATUS_SETTLE_MS); });
    expect(screen.getByText(en.dataSync.freshness.cache)).toBeInTheDocument();
    expect(screen.getByText(en.dataSync.readFailed)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.dataSync.retry })).toBeInTheDocument();
  });
});


// What the person was shown goes into the technical report's path (owner, 2026-10-10).
it('puts a trouble the person was shown into the technical report, and nothing for a calm save', () => {
  // Earlier tests in this file leave their lines in the module's memory: count what this one adds.
  // Some of them run on a clock moved forward, so the newest line by time may not be ours.
  const lines = () => diagnosticEvents().filter(event => event.name === 'sync-trouble');
  const conflicts = () => lines().filter(event => event.data.code === 'conflict').length;
  const before = lines().length, conflictsBefore = conflicts();
  const { rerender } = render(<DataSyncStatus subject="doc" status={status('saved')} />);
  expect(lines()).toHaveLength(before);
  rerender(<DataSyncStatus subject="doc" status={status('conflict')} />);
  expect(lines()).toHaveLength(before + 1);
  expect(conflicts()).toBe(conflictsBefore + 1);
});

/*
 * WHILE THE SERVER CANNOT GIVE THE PERSON'S DATA, ONE LINE SAYS IT FOR THE WHOLE APP
 * (BUG-20261019-outage-said-as-two-check-lines). The owner read two technical lines above the Bible
 * and another pair under "Settings" as "the app is offline"; the app-wide line (OfflineBanner) says
 * what happens and what becomes of the changes, so a block does not repeat it in its own words.
 */
// Unit fixture for an already-visible app notice; the real delayed transition is tested with
// OfflineBanner and ServerUnavailableNoticeProvider in UserSettingsOutageRead.test.tsx.
function SharedNotice({ children }: { children: ReactNode }) {
  const shown = useServerUnavailable();
  return <ServerUnavailableNoticeContext.Provider value={shown}>{children}</ServerUnavailableNoticeContext.Provider>;
}
const renderWithNotice = (ui: ReactElement) => render(ui, { wrapper: SharedNotice });

describe('while the server answers that it cannot give data', () => {
  beforeEach(() => { jest.useFakeTimers(); __resetServerAvailabilityForTests(); });
  afterEach(() => { jest.useRealTimers(); __resetServerAvailabilityForTests(); });

  it('leaves a failed check and an unanswered delivery to the app-wide line', () => {
    act(() => { reportServerUnavailable(1); });
    const { container, rerender } = renderWithNotice(<DataSyncStatus subject="doc" status={status('saved', { freshness: 'unknown', readFailed: true })} onRetry={jest.fn()} />);
    act(() => { jest.advanceTimersByTime(STATUS_SETTLE_MS * 2); });
    expect(container).toBeEmptyDOMElement();
    rerender(<DataSyncStatus subject="doc" status={status('unknown')} onRetry={jest.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('still asks the person to choose in a conflict and still says a refusal', () => {
    act(() => { reportServerUnavailable(1); });
    const { rerender } = renderWithNotice(<DataSyncStatus subject="doc" status={status('conflict', { canKeepLocal: true, canAcceptRemote: true })} onKeepLocal={jest.fn()} onAcceptRemote={jest.fn()} />);
    expect(screen.getByRole('alert')).toHaveTextContent(en.freshness.conflictTitle);
    rerender(<DataSyncStatus subject="doc" status={status('refused')} />);
    expect(screen.getByRole('status')).toHaveTextContent(en.dataSync.phase.refused);
  });

  it('speaks again about a failed check once the server gives data again', () => {
    act(() => { reportServerUnavailable(1); });
    renderWithNotice(<DataSyncStatus subject="doc" status={status('saved', { freshness: 'unknown', readFailed: true })} onRetry={jest.fn()} />);
    act(() => { reportServerAvailable(2); });
    act(() => { jest.advanceTimersByTime(STATUS_SETTLE_MS); });
    expect(screen.getByText(en.dataSync.readFailed)).toBeInTheDocument();
  });
});

// BUG-20261019-unavailable-refusal-in-english: "Retry" against a server that cannot answer showed
// the transport's English sentence.
it('says a retry that the server could not answer in the person\'s words', async () => {
  const unavailable = Object.assign(new Error('Data engine request failed'), { code: 'unavailable' });
  render(<DataSyncStatus subject="doc" status={status('unknown')} onRetry={jest.fn().mockRejectedValue(unavailable)} />);
  fireEvent.click(screen.getByRole('button', { name: en.dataSync.retry }));
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  expect(screen.getByRole('alert')).toHaveTextContent(en.dataSync.failure.serverUnavailable);
  expect(screen.queryByText(/Data engine/)).not.toBeInTheDocument();
});


it.each([
  ['saved label', 'Use saved version'],
  ['comparison without guessing where the other version was saved', 'A different version of this field is already saved. Compare the versions above and choose which to keep.'],
])('names the field comparison with a clear %s', (_case, text) => {
  render(<DataSyncStatus subject="field-choice" status={status('conflict', { canKeepLocal: true, canAcceptRemote: true })}
    comparison={{ identity: 'copy-b', mine: 'Earlier words', stored: 'Later words' }} onKeepLocal={jest.fn()} onAcceptRemote={jest.fn()} />);
  expect(screen.getByText(text)).toBeInTheDocument();
});

it('offers only the two version choices for a healthy field comparison', () => {
  render(<DataSyncStatus subject="field-choice" status={status('conflict', { canKeepLocal: true, canAcceptRemote: true })}
    comparison={{ identity: 'copy-b', mine: 'Earlier words', stored: 'Later words' }} onKeepLocal={jest.fn()} onAcceptRemote={jest.fn()} onRetry={jest.fn()} />);
  expect(screen.queryByRole('button', { name: en.dataSync.retry })).not.toBeInTheDocument();
});


it('still offers retry when the field comparison has an actual action failure', () => {
  render(<DataSyncStatus subject="field-choice" status={status('conflict', { canKeepLocal: true, canAcceptRemote: true })}
    comparison={{ identity: 'copy-b', mine: 'Earlier words', stored: 'Later words' }} error="Action failed"
    onKeepLocal={jest.fn()} onAcceptRemote={jest.fn()} onRetry={jest.fn()} />);
  expect(screen.getByRole('button', { name: en.dataSync.retry })).toBeInTheDocument();
});

/**
 * BUG-20261107-outdated-tab-refusal-unexplained. A tab left open across a deploy keeps the old code; when the
 * server's rules moved on, every change it sends is refused, and "changes refused" with keep/take buttons sent
 * the person round in circles (eight refused edits in the owner's report of 07.11). A refusal on a tab whose
 * build differs from the one the server serves says the way out: reload, the draft stays on the device.
 */
describe('a refusal on a tab older than the server', () => {
  const originalVersion = process.env.NEXT_PUBLIC_APP_VERSION;
  const originalFetch = global.fetch;
  const serverServes = (version: string) => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ version }) }) as unknown as typeof fetch;
  };
  beforeEach(() => { process.env.NEXT_PUBLIC_APP_VERSION = '391f890'; jest.mocked(reloadPage).mockClear(); });
  afterEach(() => { process.env.NEXT_PUBLIC_APP_VERSION = originalVersion; global.fetch = originalFetch; });

  it('says the app was updated and reloads the page when asked', async () => {
    serverServes('9eac14b');
    render(<DataSyncStatus subject="analysis" status={status('refused', { canKeepLocal: true, canAcceptRemote: true })}
      onKeepLocal={jest.fn()} onAcceptRemote={jest.fn()} onRetry={jest.fn()} />);
    expect(await screen.findByText(en.dataSync.outdatedTab.body)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: en.dataSync.outdatedTab.action }));
    expect(reloadPage).toHaveBeenCalledTimes(1);
    // The person's other choices stay where they were: the notice adds the way out, it takes nothing away.
    expect(screen.getByRole('button', { name: en.dataSync.keepLocal })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.dataSync.acceptRemote })).toBeInTheDocument();
    expect(diagnosticEvents().some(event => event.name === 'sync-trouble' && event.data.code === 'outdated-build')).toBe(true);
  });

  it('still offers Reload when another panel covers the refused Save', async () => {
    serverServes('9eac14b');
    render(<DataSyncStatus subject="series" status={status('refused')} deliveryCovered />);
    expect(await screen.findByText(en.dataSync.outdatedTab.body)).toBeInTheDocument();
    expect(screen.queryByText(en.dataSync.phase.refused)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: en.dataSync.outdatedTab.action }));
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  it('stays silent when the tab runs the build the server serves', async () => {
    serverServes('391f890');
    render(<DataSyncStatus subject="analysis" status={status('refused', { canKeepLocal: true })} onKeepLocal={jest.fn()} />);
    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByText(en.dataSync.outdatedTab.body)).not.toBeInTheDocument();
  });

  it('does not ask about the build for a conflict, which is a matter of the data', async () => {
    serverServes('9eac14b');
    render(<DataSyncStatus subject="analysis" status={status('conflict', { canKeepLocal: true, canAcceptRemote: true })}
      onKeepLocal={jest.fn()} onAcceptRemote={jest.fn()} />);
    await act(async () => { await Promise.resolve(); });
    expect(global.fetch).not.toHaveBeenCalled();
    expect(screen.queryByText(en.dataSync.outdatedTab.body)).not.toBeInTheDocument();
  });

  it('claims nothing when the server cannot be asked', async () => {
    global.fetch = jest.fn().mockRejectedValue(new TypeError('Failed to fetch')) as unknown as typeof fetch;
    render(<DataSyncStatus subject="analysis" status={status('refused', { canKeepLocal: true })} onKeepLocal={jest.fn()} />);
    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByText(en.dataSync.outdatedTab.body)).not.toBeInTheDocument();
  });
});

// BUG-20261117-preaching-screen-shows-sync-notice: in the preaching mode the plan's own status block
// said «Server version not checked yet. Could not check for updates. Retry» over the sermon text.
// While a screen holds the app quiet, a status waits; it speaks again as soon as the hold ends.
describe('while a screen holds the app quiet', () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });

  it('says nothing over the preached sermon and speaks again once preaching ends', () => {
    let release: () => void = () => undefined;
    act(() => { release = holdQuietScreen(); });
    const { container } = render(<DataSyncStatus subject="doc" status={status('saved', { freshness: 'unknown', readFailed: true })} onRetry={jest.fn()} />);
    act(() => { jest.advanceTimersByTime(STATUS_SETTLE_MS * 2); });
    expect(container).toBeEmptyDOMElement();
    act(() => { release(); });
    act(() => { jest.advanceTimersByTime(STATUS_SETTLE_MS * 2); });
    expect(screen.getByText(en.dataSync.readFailed)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.dataSync.retry })).toBeInTheDocument();
  });

  it('keeps even a choice for later: the conflict is asked once preaching ends', () => {
    let release: () => void = () => undefined;
    act(() => { release = holdQuietScreen(); });
    const { container } = render(<DataSyncStatus subject="doc" status={status('conflict', { canKeepLocal: true, canAcceptRemote: true })}
      onKeepLocal={jest.fn()} onAcceptRemote={jest.fn()} />);
    expect(container).toBeEmptyDOMElement();
    act(() => { release(); });
    expect(screen.getByRole('alert')).toHaveTextContent(en.freshness.conflictTitle);
  });
});
