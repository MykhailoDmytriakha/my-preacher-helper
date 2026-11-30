import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createInstance, type i18n as I18n } from 'i18next';
import React from 'react';
import { I18nextProvider } from 'react-i18next';

import { NoteTagChip } from '@/components/studies/NoteTagChip';
import { NoteTagLensPlate } from '@/components/studies/NoteTagLensPlate';
import { NoteTagsOverview } from '@/components/studies/NoteTagsOverview';
import en from '@locales/en/translation.json';
import ru from '@locales/ru/translation.json';
import uk from '@locales/uk/translation.json';

import type { StudyNote } from '@/models/models';

jest.mock('i18next', () => jest.requireActual('i18next'));
jest.mock('react-i18next', () => jest.requireActual('react-i18next'));
// Wraps the real reader, to count how often a note's text is read for its opening.
jest.mock('@/utils/markdownPlainText', () => {
  const actual = jest.requireActual<typeof import('@/utils/markdownPlainText')>('@/utils/markdownPlainText');
  return { ...actual, markdownPreviewText: jest.fn(actual.markdownPreviewText) };
});
const previewText = jest.requireMock<{ markdownPreviewText: jest.Mock }>('@/utils/markdownPlainText').markdownPreviewText;

let i18n: I18n;
beforeAll(async () => {
  i18n = createInstance();
  await i18n.init({
    lng: 'ru', fallbackLng: 'en', resources: { en: { translation: en }, ru: { translation: ru }, uk: { translation: uk } },
    interpolation: { escapeValue: false }, react: { useSuspense: false },
  });
});

const note = (id: string, title: string, tags: string[], updatedAt: string, extra: Partial<StudyNote> = {}): StudyNote => ({
  id, title, tags, updatedAt, createdAt: updatedAt, userId: 'owner', content: `${title}: текст заметки.`, scriptureRefs: [], isDraft: false, ...extra,
});

const OPEN = note('open', 'Одежда света', ['Христос', 'одежда', 'святость'], '2026-11-21T10:00:00.000Z');
const NOTES: StudyNote[] = [
  OPEN,
  note('light', 'Вы — свет мира', ['Христос', 'слава Божья'], '2026-11-09T10:00:00.000Z'),
  note('wedding', 'Брачная одежда', ['Христос', 'святость', 'праведность'], '2026-09-27T10:00:00.000Z'),
  note('holy', 'Будьте святы', ['святость'], '2026-06-18T10:00:00.000Z'),
  note('son', 'Быть подобными образу Сына', ['Христос', 'святость'], '2026-03-10T10:00:00.000Z', { type: 'question' }),
  note('faith', 'Благодать, в которой мы стоим', ['вера'], '2026-02-16T10:00:00.000Z'),
];

function show(props: Partial<React.ComponentProps<typeof NoteTagsOverview>> = {}) {
  const onClose = jest.fn();
  const onOpenNote = jest.fn();
  render(
    <I18nextProvider i18n={i18n}>
      <NoteTagsOverview note={{ id: OPEN.id, tags: OPEN.tags }} notes={NOTES} initialTags={['Христос']} onClose={onClose} onOpenNote={onOpenNote} {...props} />
    </I18nextProvider>
  );
  return { onClose, onOpenNote, dialog: screen.getByRole('dialog', { name: 'Теги' }) };
}

const rows = (dialog: HTMLElement) => within(dialog).queryAllByRole('listitem').map(item => item.querySelector('span span')?.textContent);
const tagChip = (dialog: HTMLElement, name: RegExp | string) => within(dialog).getByRole('button', { name });

describe('NoteTagsOverview', () => {
  it('opens with the pressed tag chosen and lists the other notes with it, newest change first', () => {
    const { dialog } = show();

    expect(tagChip(dialog, 'Христос — ещё в 3 заметках')).toHaveAttribute('aria-pressed', 'true');
    expect(rows(dialog)).toEqual(['Вы — свет мира', 'Брачная одежда', 'Быть подобными образу Сына']);
    expect(within(dialog).getByRole('heading', { level: 3 })).toHaveTextContent('«Христос»');
    expect(dialog).toHaveTextContent('3 заметки');
    expect(dialog).toHaveTextContent('Текущая заметка не входит в этот список');
  });

  it('offers this note\'s tags first with their numbers, a tag of this note only outlined, then the other tags', () => {
    const { dialog } = show();

    const only = tagChip(dialog, 'одежда — только в этой заметке');
    expect(only).toHaveClass('bg-transparent', 'ring-1');
    expect(within(only).queryByText(/^\d+$/)).toBeNull();
    expect(within(tagChip(dialog, 'святость — ещё в 3 заметках')).getByText('3')).toBeInTheDocument();

    const labels = within(dialog).getAllByRole('button').map(button => button.getAttribute('aria-label')).filter(Boolean);
    expect(labels.indexOf('святость — ещё в 3 заметках')).toBeLessThan(labels.indexOf('вера — в 1 заметке'));
    expect(tagChip(dialog, 'вера — в 1 заметке')).toHaveClass('bg-gray-100');
  });

  it('narrows to the notes with every chosen tag, and widens to any of them at the switch', () => {
    const { dialog } = show();

    fireEvent.click(tagChip(dialog, 'святость — ещё в 3 заметках'));
    expect(within(dialog).getByRole('heading', { level: 3 })).toHaveTextContent('«Христос» и «святость»');
    expect(rows(dialog)).toEqual(['Брачная одежда', 'Быть подобными образу Сына']);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Любой из них' }));
    expect(within(dialog).getByRole('heading', { level: 3 })).toHaveTextContent('«Христос» или «святость»');
    expect(rows(dialog)).toEqual(['Вы — свет мира', 'Брачная одежда', 'Будьте святы', 'Быть подобными образу Сына']);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Сбросить' }));
    expect(rows(dialog)).toEqual([]);
    expect(dialog).toHaveTextContent('Выберите тег — здесь появятся заметки с ним.');
  });

  it('says so when no note carries every chosen tag', () => {
    const { dialog } = show({ initialTags: ['одежда'] });
    expect(dialog).toHaveTextContent('Других заметок с этим тегом пока нет.');

    fireEvent.click(tagChip(dialog, 'вера — в 1 заметке'));
    expect(dialog).toHaveTextContent('Заметок, где есть все выбранные теги, пока нет.');
  });

  it('finds a tag by part of its name', () => {
    const { dialog } = show();

    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Поиск тегов...' }), { target: { value: 'свят' } });
    const chips = within(dialog).getAllByRole('button').map(button => button.getAttribute('aria-label')).filter(label => label?.includes('—'));
    expect(chips).toEqual(['святость — ещё в 3 заметках']);
  });

  it('keeps the other tags folded on a phone until asked, so the notes stay in sight; a search opens them', () => {
    const { dialog } = show();
    const others = within(dialog).getByTestId('other-tags');
    const toggle = within(dialog).getByRole('button', { name: 'Развернуть' });

    expect(others).toHaveClass('hidden', 'md:flex');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(others).toHaveClass('flex');
    expect(others).not.toHaveClass('hidden');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Свернуть' }));
    expect(others).toHaveClass('hidden');

    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Поиск тегов...' }), { target: { value: 'вер' } });
    expect(within(dialog).getByTestId('other-tags')).not.toHaveClass('hidden');
  });

  it('opens a listed note with its arrows going by the chosen tags', () => {
    const { dialog, onOpenNote } = show();

    fireEvent.click(tagChip(dialog, 'святость — ещё в 3 заметках'));
    fireEvent.click(within(dialog).getByRole('button', { name: /Брачная одежда/ }));
    expect(onOpenNote).toHaveBeenCalledWith('wedding', { tags: ['Христос', 'святость'], match: 'all' });
  });

  it('names a question as such and what else a listed note shares with this one', () => {
    const { dialog } = show();

    const row = within(dialog).getByRole('button', { name: /Быть подобными образу Сына/ });
    expect(row).toHaveTextContent('Вопрос ·');
    expect(row).toHaveTextContent('ещё общие: святость');
  });

  it('closes by its ✕ and by Escape', () => {
    const { dialog, onClose } = show();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Закрыть' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('does not call a tag «only here» while the notes are still being read', () => {
    const { dialog } = show({ readState: 'loading' });

    expect(within(dialog).queryByRole('button', { name: /только в этой заметке/ })).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'одежда' })).not.toHaveClass('bg-transparent');
  });

  it('says how far the notes were read instead of numbers and «none yet» from a read that is not complete', () => {
    for (const [readState, said] of [['loading', 'Загрузка...'], ['incomplete', 'Локальный список может быть неполным'], ['failed', 'Сейчас не удалось прочитать данные']] as const) {
      const { dialog } = show({ readState, initialTags: ['одежда'] });

      expect(dialog).toHaveTextContent(said);
      expect(dialog).not.toHaveTextContent('Других заметок с этим тегом пока нет.');
      expect(dialog).not.toHaveTextContent(/\d+ замет/);
      expect(within(dialog).queryByRole('button', { name: /только в этой заметке|— в \d+ заметк/ })).toBeNull();
      expect(within(dialog).getByRole('button', { name: 'вера' })).not.toHaveTextContent('1');
      cleanup();
    }
  });

  it('reads each listed note\'s opening once and from its start only, and names a row by its title', () => {
    previewText.mockClear();
    const long = note('long', 'Длинная заметка', ['Христос'], '2026-11-25T10:00:00.000Z', { content: `Начало заметки. ${'Слово '.repeat(3000)}` });
    const { dialog } = show({ notes: [...NOTES, long] });
    const search = within(dialog).getByRole('textbox', { name: 'Поиск тегов...' });
    for (const typed of ['х', 'хр', 'хри']) fireEvent.change(search, { target: { value: typed } });

    expect(previewText).toHaveBeenCalledTimes(4);
    expect(Math.max(...previewText.mock.calls.map(([source]) => String(source).length))).toBeLessThanOrEqual(800);
    const row = within(dialog).getByRole('button', { name: 'Длинная заметка' });
    expect(row).toHaveAccessibleDescription(/^Начало заметки\./);
  });
});

describe('NoteTagChip', () => {
  const chip = (others: number | undefined) => render(
    <I18nextProvider i18n={i18n}><NoteTagChip tag="Христос" others={others} onClick={jest.fn()} /></I18nextProvider>
  );

  it('shows how many other notes carry the tag, and says it in words', () => {
    chip(9);
    const shown = screen.getByRole('button', { name: 'Христос — ещё в 9 заметках' });
    expect(within(shown).getByText('9')).toBeInTheDocument();
    expect(shown).toHaveAttribute('title', 'Христос — ещё в 9 заметках');
    expect(shown).not.toHaveClass('bg-transparent');
  });

  it('agrees the word with one', () => {
    chip(1);
    expect(screen.getByRole('button', { name: 'Христос — ещё в 1 заметке' })).toBeInTheDocument();
  });

  it('outlines a tag of this note only and shows no number', () => {
    chip(0);
    const shown = screen.getByRole('button', { name: 'Христос — только в этой заметке' });
    expect(shown).toHaveClass('bg-transparent', 'ring-1');
    expect(within(shown).queryByText('0')).toBeNull();
  });
});

describe('NoteTagLensPlate', () => {
  it('names the tags the arrows go by, and its ✕ gives every note back', () => {
    const onClear = jest.fn();
    render(<I18nextProvider i18n={i18n}><NoteTagLensPlate lens={{ tags: ['Христос', 'святость'], match: 'any' }} onClear={onClear} /></I18nextProvider>);

    expect(screen.getByText('Христос или святость')).toBeInTheDocument();
    expect(screen.getByTitle('Стрелки листают заметки с тегом: Христос или святость')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Листать все заметки' }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
