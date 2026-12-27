'use client';

import { ChevronDown, ChevronUp, Lightbulb, List, MessageCirclePlus, Sparkles } from 'lucide-react';
import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import TextareaAutosize from 'react-textarea-autosize';

import DictationInWork from '@/components/audio-recorder/DictationInWork';
import RecordingDraftBanner from '@/components/audio-recorder/RecordingDraftBanner';
import { FocusRecorderButton } from '@/components/FocusRecorderButton';
import { FormButton, useSheetViewport } from '@/components/ui/FormDialog';
import { FORM_INPUT_CLASS } from '@/components/ui/FormField';
import { useModalLayer } from '@/hooks/useModalLayer';
import { useTextDictation } from '@/hooks/useTextDictation';
import { useWindowDraft } from '@/hooks/useWindowDraft';
import { sayFailure, type FailureWords } from '@/utils/actionFailureMessage';
import { pageMatches } from '@/utils/pageWidth';
import { PLAN_EDIT_LIMIT, type PlanEdit } from '@/utils/planEdits';
import { useTranslation } from '@locales/useTranslation';

import type { PlanEditPlace } from './usePlanEdits';

const HEAD = 'flex min-h-11 min-w-0 flex-1 items-center gap-2 px-3 text-left text-sm font-semibold text-gray-800 transition-colors hover:bg-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 dark:text-gray-100 dark:hover:bg-gray-700';
const FRAME = 'overflow-hidden rounded-xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800';
const COUNT = 'rounded-full bg-gray-100 px-2 text-xs leading-5 text-gray-700 dark:bg-gray-700 dark:text-gray-200';

/** One of the two parts he keeps before his eyes: folded to its head, or scrolling inside itself. */
function Pane({ icon, name, count, open, onToggle, tools, children, scrollKey, testId }: {
  icon: ReactNode; name: string; count?: number; open: boolean; onToggle: () => void; tools?: ReactNode; children: ReactNode;
  /** Another value brings what is new (`ins`) before his eyes. */
  scrollKey?: string;
  testId: string;
}) {
  const { t } = useTranslation();
  const body = useRef<HTMLDivElement>(null);
  const bodyId = useId();
  useLayoutEffect(() => {
    const box = body.current;
    if (!box || !scrollKey) return;
    const added = box.querySelector('ins, del');
    if (!added) return;
    const [frame, line] = [box.getBoundingClientRect(), added.getBoundingClientRect()];
    if (line.top < frame.top || line.bottom > frame.bottom) box.scrollTop += line.top - frame.top - frame.height * 0.3;
  }, [scrollKey]);
  return (
    <section data-testid={testId} className={`${FRAME} flex min-h-0 min-w-0 flex-col ${open ? 'flex-1' : 'shrink-0 lg:w-56'}`}>
      <div className="flex shrink-0 items-center">
        <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={open ? bodyId : undefined} className={HEAD}>
          {icon}<span className="truncate">{name}</span>
          {count !== undefined && <span className={COUNT}>{count}</span>}
          <span className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-gray-500 dark:text-gray-400">
            {t(open ? 'plan.edits.fold' : 'plan.edits.unfold')}
            {open ? <ChevronUp className="h-4 w-4" aria-hidden="true" /> : <ChevronDown className="h-4 w-4" aria-hidden="true" />}
          </span>
        </button>
        {open && tools && <div className="flex shrink-0 items-center gap-2 pr-2">{tools}</div>}
      </div>
      {open && <div ref={body} id={bodyId} tabIndex={0} role="region" aria-label={name}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain break-words border-t border-gray-200 px-3 py-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 dark:border-gray-700">{children}</div>}
    </section>
  );
}

/** What he has said about this point so far, in order, each with the way back to the plan it gave. */
function EditHistory({ edits, atId, road, atStart, onGoTo }: {
  edits: readonly PlanEdit[]; atId?: string; road: ReadonlySet<string>;
  /** The plan before the edits is on the screen. */
  atStart: boolean;
  onGoTo: (place: PlanEditPlace) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(true);
  const list = useRef<HTMLOListElement>(null);
  const last = edits[edits.length - 1]?.id;
  useLayoutEffect(() => { if (list.current) list.current.scrollTop = list.current.scrollHeight; }, [last, open]);
  if (!edits.length) return null;
  const go = (here: boolean, place: PlanEditPlace) => (
    <button type="button" disabled={here} aria-pressed={here} onClick={() => onGoTo(place)}
      className="relative shrink-0 rounded px-1 text-[13px] font-medium text-blue-700 underline underline-offset-4 before:absolute before:-inset-x-1 before:-inset-y-2 before:content-[''] focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:text-gray-500 disabled:no-underline dark:text-blue-300 dark:disabled:text-gray-400">
      {t(here ? 'plan.edits.thisPlan' : 'plan.edits.toPlan')}
    </button>
  );
  return (
    <section className={FRAME} data-testid="plan-edits-history">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className={`${HEAD} w-full`}>
        <MessageCirclePlus className="h-4 w-4 shrink-0" aria-hidden="true" />{t('plan.edits.history')}<span className={COUNT}>{edits.length}</span>
        {open ? <ChevronUp className="ml-auto h-4 w-4 text-gray-500 dark:text-gray-400" aria-hidden="true" /> : <ChevronDown className="ml-auto h-4 w-4 text-gray-500 dark:text-gray-400" aria-hidden="true" />}
      </button>
      {open && <ol ref={list} className="max-h-24 overflow-y-auto overscroll-contain border-t border-gray-200 px-3 py-1 text-sm leading-snug text-gray-800 dark:border-gray-700 dark:text-gray-200">
        {edits[0].base && <li className="flex items-start gap-2 py-1.5">
          <span className="w-4 shrink-0" aria-hidden="true" /><span className="min-w-0 flex-1 text-gray-500 dark:text-gray-400">{t('plan.edits.before')}</span>
          {go(atStart, { id: edits[0].id, which: 'before' })}
        </li>}
        {edits.map((edit, index) => {
          const left = !road.has(edit.id);
          return <li key={edit.id} className="flex items-start gap-2 py-1.5" title={left ? t('plan.edits.left') : undefined}>
            <b className="w-4 shrink-0 tabular-nums text-amber-800 dark:text-amber-300">{index + 1}</b>
            <span className={`min-w-0 flex-1 whitespace-pre-line break-words ${left ? 'text-gray-500 dark:text-gray-400' : ''}`}>{edit.text}{left && <span className="sr-only"> — {t('plan.edits.left')}</span>}</span>
            {go(edit.id === atId, { id: edit.id, which: 'after' })}
          </li>;
        })}
      </ol>}
    </section>
  );
}

export type PlanEditsWindowProps = {
  sermonId: string;
  pointId: string;
  pointName: string;
  edits: readonly PlanEdit[];
  atId?: string;
  road: ReadonlySet<string>;
  atStart: boolean;
  /** A request of this point is on its way. */
  busy: boolean;
  /** No new request can be sent: the month's allowance is spent. */
  blocked?: string;
  /** What he said in a request that did not work out: it comes back into the field. */
  unsent?: string;
  onUnsentTaken: () => void;
  /** The rounds are still being read. */
  waiting?: boolean;
  /** `taken` is told when the request holds the words; until then the field keeps them. */
  onSend: (text: string, taken: () => void) => Promise<boolean>;
  onGoTo: (place: PlanEditPlace) => void;
  onClose: () => void;
  thoughts: ReactNode;
  thoughtCount: number;
  plan: ReactNode;
  planTools: ReactNode;
  planScrollKey?: string;
};

const added = (before: string, words: string): string => {
  const kept = before.replace(/\s+$/, '');
  return `${kept}${kept ? '\n' : ''}${words}`;
};
/** The two panes stand side by side from here on; below, one is open at a time. */
const SIDE_BY_SIDE = '(min-width: 1024px)';

/**
 * WHERE HE SAYS WHAT TO CHANGE IN THE PLAN OF A POINT (owner, 2026-12-27, window 1 of the board: «я должен видеть и саму
 * мысль с левой стороны, и сам план, чтобы под глазами было всё, что нужно»). His earlier edits, the microphone and the
 * field stand on top and never scroll away; the thoughts and the plan scroll each inside itself and fold. The window
 * stays open round after round; what is on the screen is saved by the Save beside the plan.
 */
export default function PlanEditsWindow({ sermonId, pointId, pointName, edits, atId, road, atStart, busy, blocked, waiting = false, unsent, onUnsentTaken, onSend, onGoTo, onClose, thoughts, thoughtCount, plan, planTools, planScrollKey }: PlanEditsWindowProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const [text, setText] = useState('');
  const [error, setError] = useState<FailureWords | null>(null);
  const [open, setOpen] = useState(() => ({ thoughts: pageMatches(SIDE_BY_SIDE), plan: true }));
  const toggle = (pane: 'thoughts' | 'plan') => setOpen((previous) => {
    const next = !previous[pane];
    return next && !pageMatches(SIDE_BY_SIDE) ? { thoughts: pane === 'thoughts', plan: pane === 'plan' } : { ...previous, [pane]: next };
  });
  const record = `${sermonId}:${pointId}`;
  // The words stay on the device while the window is closed: closing never throws them away and never asks.
  const draft = useWindowDraft({ place: 'plan-edit', record, value: { text }, opening: { text: '' } });
  const dictation = useTextDictation({
    recordingContext: { context: 'plan-edit', contextId: record },
    onStart: () => setError(null),
    onText: (words) => setText((previous) => added(previous, words)),
    onEmpty: () => setError({ key: 'plan.edits.empty' }),
    fallbackErrorKey: 'plan.edits.dictationError',
  });
  const speaking = dictation.isProcessing || dictation.isRecording;
  /** Closed with words in the field, their recording is done with: the words are kept on the device and wait here. */
  const close = () => {
    if (text.trim() && !speaking && !dictation.error) void Promise.resolve(dictation.accept()).catch(() => undefined);
    onClose();
  };
  const layer = useModalLayer({ onClose: close, closeDisabled: dictation.isRecording });
  const body = useRef<HTMLDivElement>(null);
  const viewport = useSheetViewport(true, body);

  useEffect(() => {
    if (!unsent) return;
    setText((previous) => (previous.includes(unsent) ? previous : added(unsent, previous).trim()));
    onUnsentTaken();
  }, [unsent, onUnsentTaken]);

  // Words left here last time come back by themselves: the field is empty, and they belong to this very point.
  const { offered, restore } = draft;
  useEffect(() => { if (offered?.text.trim()) restore((words) => setText((previous) => previous || words.text)); }, [offered, restore]);

  const [sending, setSending] = useState(false);
  const cannotSend = busy || sending || waiting || speaking || Boolean(blocked) || !text.trim() || Boolean(dictation.error);
  /** The button that began the work shows it, and keeps its colour and size. */
  const making = busy || sending;
  const send = useCallback(() => {
    if (cannotSend) return;
    const said = text.trim();
    setError(null);
    setSending(true);
    void onSend(said, () => {
      // From here the request holds the words; what did not work out brings them back (`unsent`).
      draft.saved({ text });
      // An empty field is where the next round begins, not words of his to keep.
      draft.saved({ text: '' });
      void Promise.resolve(dictation.accept()).catch(() => undefined);
      setText((now) => (now.startsWith(text) ? now.slice(text.length).trimStart() : now));
      setSending(false);
    }).finally(() => setSending(false));
  }, [cannotSend, dictation, draft, onSend, text]);

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div {...layer} style={viewport?.style} onFocus={viewport?.onFocus}
      className="fixed inset-0 z-[110] flex items-center justify-center overscroll-contain bg-black/60 lg:p-4">
      <div ref={body} role="dialog" aria-modal="true" aria-labelledby={titleId} data-testid="plan-edits-window"
        className={`flex h-full w-full max-w-6xl flex-col bg-gray-50 shadow-2xl dark:bg-gray-900 lg:max-h-[960px] lg:rounded-2xl lg:border lg:border-gray-200 lg:dark:border-gray-700 ${viewport ? 'overflow-y-auto overscroll-contain' : 'overflow-hidden'}`}>
        <div className="flex shrink-0 items-center justify-between gap-3 px-3 pt-2 sm:px-4">
          <div className="min-w-0">
            <h2 id={titleId} className="truncate text-lg font-bold text-gray-900 dark:text-gray-100">{t('plan.edits.title')}</h2>
            <p className="truncate text-sm text-gray-600 dark:text-gray-400">{pointName}</p>
          </div>
          <button type="button" onClick={close} disabled={dictation.isRecording}
            className="min-h-11 shrink-0 rounded-lg px-3 text-base font-semibold text-blue-700 transition-colors hover:bg-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50 dark:text-blue-300 dark:hover:bg-gray-800">{t('plan.edits.done')}</button>
        </div>
        <div className="shrink-0 space-y-3 border-b border-gray-200 px-3 pb-3 pt-2 dark:border-gray-700 sm:px-4">
          <EditHistory edits={edits} atId={atId} road={road} atStart={atStart} onGoTo={onGoTo} />
          {draft.dialog}
          {/* A take that has just failed is offered by the circle itself: one place for one recording. */}
          {!dictation.error && <RecordingDraftBanner context="plan-edit" contextId={record} onResend={(_blob, kept) => dictation.recover(kept)}
            excludeDraftIds={dictation.appliedDraftIds} isProcessing={speaking} resendDisabled={dictation.transcriptionBlocked} />}
          <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-3">
            <div className="relative flex h-[4.5rem] w-[4.5rem] shrink-0 items-center justify-center" title={dictation.blockedLabelKey ? t(dictation.blockedLabelKey) : undefined}>
              <FocusRecorderButton key={dictation.recordingKey} inviting inWork={dictation.inWork} onRecordingComplete={dictation.complete} failedAudio={dictation.failedAudio}
                onRecordingStateChange={dictation.setIsRecording} disabled={dictation.transcriptionBlocked}
                transcriptionError={dictation.error} onRetry={dictation.retry} onClearError={dictation.clear} onDiscardRecording={dictation.discard} onError={setError} />
            </div>
            <div className="min-w-0 flex-1">
              <TextareaAutosize value={text} onChange={(event) => setText(event.target.value)} minRows={2} maxRows={5} maxLength={PLAN_EDIT_LIMIT}
                onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); send(); } }}
                placeholder={t('plan.edits.placeholder')} aria-label={t('plan.edits.placeholder')} className={`${FORM_INPUT_CLASS} block !text-base`} />
            </div>
            <FormButton onClick={send} disabled={cannotSend} title={blocked} aria-busy={making} className={`w-full !bg-amber-700 hover:!bg-amber-800 sm:w-auto ${making ? 'disabled:!opacity-100' : ''}`}>
              {making ? <span aria-hidden="true" className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-white/40 border-t-white motion-reduce:animate-none" />
                : <Sparkles className="h-4 w-4" aria-hidden="true" />}{t('plan.edits.send')}
            </FormButton>
          </div>
          {/* The circle shows the work; here it is said aloud. */}
          <DictationInWork takes={dictation.inWork} className="sr-only" />
          {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{sayFailure(error, t)}</p>}
        </div>
        <div className={`flex min-h-0 flex-1 flex-col gap-3 p-3 sm:p-4 lg:flex-row lg:items-stretch ${viewport ? 'min-h-40' : ''}`}>
          <Pane testId="plan-edits-thoughts" icon={<Lightbulb className="h-4 w-4 shrink-0" aria-hidden="true" />} name={t('plan.columns.thoughts')} count={thoughtCount}
            open={open.thoughts} onToggle={() => toggle('thoughts')}>{thoughts}</Pane>
          <Pane testId="plan-edits-plan" icon={<List className="h-4 w-4 shrink-0" aria-hidden="true" />} name={t('plan.columns.plan')} scrollKey={planScrollKey}
            open={open.plan} onToggle={() => toggle('plan')} tools={planTools}>
            {busy && <p role="status" className="sr-only">{t('plan.edits.working')}</p>}
            <div className={busy ? 'opacity-60' : ''}>{plan}</div>
          </Pane>
        </div>
      </div>
    </div>, document.body,
  );
}
