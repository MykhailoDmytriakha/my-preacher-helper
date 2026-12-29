'use client';

import { ArrowLeft, ArrowRight, ArrowUp, Check, X } from 'lucide-react';
import React, { useCallback, useId, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import TextareaAutosize from 'react-textarea-autosize';

import DictationInWork from '@/components/audio-recorder/DictationInWork';
import RecordingDraftBanner from '@/components/audio-recorder/RecordingDraftBanner';
import { FocusRecorderButton } from '@/components/FocusRecorderButton';
import { FormButton, useSheetViewport } from '@/components/ui/FormDialog';
import { useModalLayer } from '@/hooks/useModalLayer';
import { useTextDictation } from '@/hooks/useTextDictation';
import { sayFailure } from '@/utils/actionFailureMessage';
import { withDictatedWords } from '@/utils/dictatedWords';
import { cleanStructure, STRUCTURE_EDIT_LIMIT, STRUCTURE_NAME_LIMIT, type StructurePoint } from '@/utils/sermonStructure';
import { SERMON_SECTION_COLORS } from '@/utils/themeColors';
import { useTranslation } from '@locales/useTranslation';

import SermonStructureRounds from './SermonStructureRounds';

import type { NamePlace, SermonStructureWork } from './useSermonStructure';
import type { SectionKey } from '@/utils/outlineDnd';

const TURN = 'inline-flex h-11 w-11 items-center justify-center rounded-lg text-blue-700 transition-colors hover:bg-gray-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:text-gray-300 disabled:hover:bg-transparent dark:text-blue-300 dark:hover:bg-gray-700 dark:disabled:text-gray-600';
/** One part of the sermon is one row: its number, its name, and what stands inside. On a phone the inside goes under the name. */
const ROW = 'grid flex-1 grid-cols-[1.9rem_minmax(0,1fr)] content-center items-center border-t border-gray-200 py-1.5 dark:border-gray-700 sm:grid-cols-[3.25rem_minmax(0,1.15fr)_minmax(0,1fr)] sm:py-3';
const INSIDE = 'text-base leading-snug sm:text-lg sm:leading-snug xl:text-xl xl:leading-snug';
/** The box of a name, the same for the field and for the mark laid over it: the mark stands right after the last word. */
const NAME_BOX = 'block w-full resize-none overflow-hidden break-words rounded-md border border-transparent py-0.5 pl-1.5 pr-5 sm:py-1';
/** The talk's side of the window: beside the structure on a wide screen, under it on a narrow one. */
const TALK = 'bg-gray-50 dark:bg-gray-800/60 lg:col-start-3 lg:border-l lg:border-gray-200 lg:dark:border-gray-700';

/** A name in its place: it reads as text, and one word is put right by typing over it. */
function Name({ value, label, fresh, disabled, onChange, className }: {
  value: string; label: string; fresh: boolean; disabled: boolean; onChange: (name: string) => void; className: string;
}) {
  const oneLine = (event: KeyboardEvent<HTMLTextAreaElement>) => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } };
  return (
    <div className="relative -ml-[7px]">
      <TextareaAutosize value={value} aria-label={label} readOnly={disabled} maxLength={STRUCTURE_NAME_LIMIT} onKeyDown={oneLine} data-fresh={fresh || undefined}
        onChange={event => onChange(event.target.value.replace(/\n/g, ' '))}
        className={`${NAME_BOX} bg-transparent transition-colors hover:border-blue-300 focus:border-blue-500 focus:outline-none dark:hover:border-blue-600 ${className}`} />
      {fresh && (
        <div aria-hidden="true" className={`${NAME_BOX} pointer-events-none invisible absolute inset-0 whitespace-pre-wrap ${className}`}>
          {value}<span className="visible absolute ml-2 mt-[0.45em] h-2 w-2 rounded-full bg-amber-500 dark:bg-amber-400" />
        </div>
      )}
    </div>
  );
}

interface SermonStructureWindowProps {
  sermonId: string;
  title: string;
  work: SermonStructureWork;
  /** Something of his lies under the points by now: the talk is still here, but a new structure cannot take their place. */
  inUse: boolean;
  /** The structure is being written into the sermon. */
  accepting: boolean;
  onAccept: () => void;
  onClose: () => void;
}

/**
 * THE WHOLE STRUCTURE OF A SERMON AT ONE GLANCE (owner, 2026-12-28: «ты открываешь, и тебе говорят: исходя из того, что вижу,
 * сейчас вот такая структура, и суть этой структуры, чтобы она запомнилась»). Only names, read from top to bottom, and beside
 * them the talk about them: everything he asked, each with the structure it gave (his choice of five, 2026-12-29). He says
 * what is wrong and sees it rebuilt, puts a word right by hand, and accepts it: then the points and sub-points stand in the
 * sermon. His thoughts are read and never moved.
 */
export default function SermonStructureWindow({ sermonId, title, work, inUse, accepting, onAccept, onClose }: SermonStructureWindowProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const { rounds, index, round, text, setText, asking, error, setError, ask, goTo, rename, dialog } = work;
  const dictation = useTextDictation({
    recordingContext: { context: 'structure-edit', contextId: sermonId },
    onStart: () => setError(null),
    onText: words => setText(previous => withDictatedWords(previous, words)),
    onEmpty: () => setError({ key: 'structure.overview.notHeard' }),
    fallbackErrorKey: 'structure.overview.dictationError',
  });
  const speaking = dictation.isProcessing || dictation.isRecording;
  /** The words wait here with the rounds, so their recording is done with. */
  const close = () => {
    if (text.trim() && !speaking && !dictation.error) void Promise.resolve(dictation.accept()).catch(() => undefined);
    onClose();
  };
  /** Closing would lose what is being said, or a take the device could not keep. */
  const cannotClose = dictation.isRecording || dictation.onlyHere || accepting;
  const layer = useModalLayer({ onClose: close, closeDisabled: cannotClose });
  const body = useRef<HTMLDivElement>(null);
  const viewport = useSheetViewport(true, body);
  const held = asking || accepting;
  const tooLong = text.trim().length > STRUCTURE_EDIT_LIMIT;
  const cannotSend = held || speaking || tooLong || !round || !text.trim() || Boolean(dictation.error);
  const [wholeWords, setWholeWords] = useState(false);
  const send = useCallback(() => {
    if (cannotSend) return;
    void Promise.resolve(dictation.accept()).catch(() => undefined);
    void ask(text.trim());
  }, [ask, cannotSend, dictation, text]);

  if (typeof document === 'undefined') return null;

  const fresh = new Set(round?.fresh ?? []);
  const name = (place: NamePlace, value: string, label: string, className: string) => (
    <Name key={`${place.section}-${place.point}-${place.sub ?? 'point'}`} value={value} label={label} fresh={fresh.has(value)} disabled={held}
      onChange={words => rename(place, words)} className={className} />
  );
  const subPoints = (section: SectionKey, own: StructurePoint, point: number) => own.subPoints.map((sub, at) =>
    name({ section, point, sub: at }, sub, t('structure.overview.subPointName'), `${INSIDE} text-gray-800 dark:text-gray-200`));
  const main = round?.structure.main ?? [];
  /** Names wiped by hand are not points: without one in the main part there is nothing to accept. */
  const named = Boolean(round && cleanStructure(round.structure).main.length);
  const mainSize = main.length > 4 ? 'text-xl sm:text-2xl' : 'text-2xl sm:text-3xl lg:text-[1.75rem] xl:text-[2rem]';
  const edge = (section: 'introduction' | 'conclusion') => {
    const colors = SERMON_SECTION_COLORS[section];
    return (
      <section data-testid={`structure-${section}`} className={ROW}>
        <h3 className={`col-span-2 text-base font-semibold sm:text-lg ${colors.text} dark:${colors.darkText}`}>{t(`sections.${section}`)}</h3>
        <div className="col-span-2 sm:col-span-1">
          {round?.structure[section].map((point, at) => (
            <div key={at}>
              {name({ section, point: at }, point.name, t('structure.overview.pointName'), `${INSIDE} text-gray-900 dark:text-gray-100`)}
              {point.subPoints.length > 0 && <div className="pl-4">{subPoints(section, point, at)}</div>}
            </div>
          ))}
        </div>
      </section>
    );
  };
  const listening = dictation.isRecording ? 'structure.overview.listening' : dictation.isProcessing ? 'audio.processingRecording' : 'structure.overview.placeholder';

  return createPortal(
    <div {...layer} style={viewport?.style} onFocus={viewport?.onFocus}
      className="fixed inset-0 z-[110] flex items-center justify-center overscroll-contain bg-black/60 lg:p-4">
      <div ref={body} role="dialog" aria-modal="true" aria-labelledby={titleId} data-testid="sermon-structure-window"
        className={`relative grid h-full w-full max-w-7xl bg-white shadow-2xl dark:bg-gray-900 lg:h-auto lg:max-h-[min(92vh,100%)] lg:min-h-[min(40rem,92vh,100%)] lg:rounded-2xl lg:border lg:border-gray-200 lg:dark:border-gray-700 ${viewport ? 'overflow-y-auto overscroll-contain' : 'overflow-hidden'} ${round
          ? `sm:grid-cols-[minmax(0,1fr)_auto] lg:grid-cols-[minmax(0,1fr)_auto_24rem] ${viewport
            ? 'grid-rows-[auto_minmax(10rem,1fr)_auto_auto_auto] lg:grid-rows-[auto_minmax(10rem,1fr)_auto]' : 'grid-rows-[auto_minmax(0,1fr)_auto_auto_auto] lg:grid-rows-[auto_minmax(0,1fr)_auto]'}`
          : 'grid-rows-[auto_minmax(0,1fr)]'}`}>
        <div className="min-w-0 py-2.5 pl-4 pr-14 sm:pl-6 sm:pr-4 lg:pb-3 lg:pl-8 lg:pt-5">
          <h2 id={titleId} className="truncate text-lg font-bold text-gray-900 dark:text-gray-100 sm:text-xl">{t('structure.overview.title')}</h2>
          <p className="truncate text-sm text-gray-600 dark:text-gray-400">{title}</p>
        </div>
        <div className="min-h-0 overflow-y-auto overscroll-contain px-4 sm:col-span-2 sm:px-6 lg:row-span-2 lg:row-start-2 lg:px-8 lg:pb-4">
          {dialog}
          {!round && asking && <p role="status" className="py-24 text-center text-lg text-gray-600 dark:text-gray-300">{t('structure.overview.reading')}</p>}
          {!round && !asking && error && (
            <div className="flex flex-col items-center gap-4 py-20 text-center">
              <p role="alert" className="text-base text-gray-800 dark:text-gray-200">{sayFailure(error, t)}</p>
              <FormButton onClick={() => void ask(null)}>{t('structure.overview.again')}</FormButton>
            </div>
          )}
          {round && (
            <div aria-busy={asking} data-testid="structure-road" className={`flex min-h-full flex-col transition-opacity ${asking ? 'opacity-40' : ''}`}>
              {edge('introduction')}
              {main.map((point, at) => (
                <section key={at} data-testid="structure-main-point" className={ROW}>
                  <span className="text-xl tabular-nums leading-none text-blue-700 dark:text-blue-400 sm:text-3xl">{at + 1}</span>
                  {name({ section: 'main', point: at }, point.name, t('structure.overview.pointName'), `${mainSize} font-bold !leading-[1.12] tracking-tight text-gray-900 dark:text-white`)}
                  {point.subPoints.length > 0 && <div className="col-start-2 sm:col-start-3">{subPoints('main', point, at)}</div>}
                </section>
              ))}
              {edge('conclusion')}
            </div>
          )}
        </div>
        {round && (
          <>
            <div className={`${TALK} min-w-0 border-t border-gray-200 dark:border-gray-700 sm:col-span-2 lg:col-span-1 lg:row-span-2 lg:row-start-1 lg:flex lg:min-h-0 lg:flex-col lg:border-t-0`}>
              <SermonStructureRounds rounds={rounds} index={index} disabled={held} asking={asking} goTo={goTo} />
              {/* A phone has no room for the list: the arrows walk the same versions, and only the words behind this one are shown. */}
              {rounds.length > 1 && (
                <div className="flex items-center gap-x-2 px-1.5 pt-1 text-sm text-gray-700 dark:text-gray-300 sm:hidden">
                  <span className="inline-flex shrink-0 items-center whitespace-nowrap">
                    <button type="button" className={TURN} disabled={held || index === 0} onClick={() => goTo(index - 1)} aria-label={t('structure.overview.previous')}><ArrowLeft className="h-5 w-5" aria-hidden="true" /></button>
                    <span className="tabular-nums">{t('structure.overview.position', { at: index + 1, all: rounds.length })}</span>
                    <button type="button" className={TURN} disabled={held || index === rounds.length - 1} onClick={() => goTo(index + 1)} aria-label={t('structure.overview.next')}><ArrowRight className="h-5 w-5" aria-hidden="true" /></button>
                  </span>
                  {round.said && (
                    <button type="button" aria-expanded={wholeWords} onClick={() => setWholeWords(!wholeWords)}
                      className="min-h-11 min-w-0 flex-1 rounded-lg text-left leading-snug focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
                      <span className={wholeWords ? 'block max-h-40 overflow-y-auto overscroll-contain break-words' : 'line-clamp-2 break-words'}>«{round.said}»</span>
                    </button>
                  )}
                </div>
              )}
            </div>
            <div className={`${TALK} min-w-0 space-y-2 px-3 pb-2 pt-2 sm:col-span-2 sm:px-6 sm:pb-4 lg:col-span-1 lg:row-start-3 lg:px-4 lg:pt-3`}>
              {/* Takes left from earlier scroll in a place of their own: two of them would push the field off a phone's screen. */}
              <div className="max-h-60 overflow-y-auto overscroll-contain empty:hidden">
                <RecordingDraftBanner context="structure-edit" contextId={sermonId} onResend={(_blob, kept) => dictation.recover(kept)}
                  excludeDraftIds={dictation.shownDraftIds} isProcessing={speaking} resendDisabled={dictation.transcriptionBlocked || dictation.onlyHere} />
              </div>
              <div className="flex items-end gap-2 rounded-[1.9rem] border border-gray-300 bg-white p-1.5 focus-within:border-blue-500 dark:border-gray-600 dark:bg-gray-900 dark:focus-within:border-blue-400">
                <div className="flex shrink-0" title={dictation.blockedLabelKey ? t(dictation.blockedLabelKey) : undefined}>
                  <FocusRecorderButton key={dictation.recordingKey} size="field" recoverySide="above" inviting inWork={dictation.inWork} onRecordingComplete={dictation.complete} failedAudio={dictation.failedAudio}
                    onRecordingStateChange={dictation.setIsRecording} disabled={dictation.transcriptionBlocked}
                    transcriptionError={dictation.error} onRetry={dictation.retry} onClearError={dictation.clear} onDiscardRecording={dictation.discard} onError={setError} />
                </div>
                <TextareaAutosize value={text} onChange={event => { const words = event.target.value; setText(() => words); }} maxRows={6} readOnly={asking}
                  onKeyDown={event => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); send(); } }}
                  placeholder={t(listening)} aria-label={t('structure.overview.placeholder')}
                  className="block min-w-0 flex-1 resize-none bg-transparent px-1 py-3 text-base leading-6 text-gray-900 placeholder:text-gray-500 focus:outline-none dark:text-gray-100 dark:placeholder:text-gray-400" />
                <button type="button" onClick={send} disabled={cannotSend} aria-busy={asking} aria-label={t('structure.overview.send')}
                  className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed ${cannotSend && !asking
                    ? 'bg-gray-200 text-gray-500 dark:bg-gray-700 dark:text-gray-400' : 'bg-gray-900 text-white hover:bg-gray-700 dark:bg-gray-100 dark:text-gray-900 dark:hover:bg-white'}`}>
                  {asking ? <span aria-hidden="true" className="h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none" /> : <ArrowUp className="h-6 w-6" aria-hidden="true" />}
                </button>
              </div>
              <DictationInWork takes={dictation.inWork} />
              {asking && <p role="status" className="sr-only">{t('structure.overview.rebuilding')}</p>}
              {tooLong && <p role="alert" className="px-2 text-sm text-red-700 dark:text-red-400">{t('structure.overview.tooLong')}</p>}
              {inUse && <p className="px-2 text-sm text-gray-700 dark:text-gray-300">{t('structure.overview.inUse')}</p>}
              {error && <p role="alert" className="px-2 text-sm text-red-700 dark:text-red-400">{sayFailure(error, t)}</p>}
            </div>
            <div className="bg-gray-50 px-3 pb-3 dark:bg-gray-800/60 sm:col-start-2 sm:row-start-1 sm:self-center sm:bg-transparent sm:py-2 sm:pl-0 sm:pr-16 sm:dark:bg-transparent lg:pr-8 lg:pt-4">
              <FormButton tone="emerald" onClick={onAccept} disabled={held || speaking || dictation.onlyHere || inUse || !named} aria-busy={accepting} className="w-full whitespace-nowrap">
                <Check className="h-5 w-5 shrink-0" aria-hidden="true" />{t('structure.overview.accept')}
              </FormButton>
            </div>
          </>
        )}
        <button type="button" onClick={close} disabled={cannotClose} aria-label={t('common.close')}
          className="absolute right-2 top-2 flex h-11 w-11 items-center justify-center rounded-xl text-gray-600 transition-colors hover:bg-gray-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50 dark:text-gray-300 dark:hover:bg-gray-700 lg:right-3 lg:top-3">
          <X className="h-6 w-6" aria-hidden="true" />
        </button>
      </div>
    </div>, document.body,
  );
}
