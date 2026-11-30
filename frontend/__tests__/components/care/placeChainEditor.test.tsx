import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ComponentProps } from 'react';

import { chainDraftOf, movedSteps, PlaceChainEditor } from '@/components/care/word/PlaceChainEditor';

/*
 * The chain editor (the owner's pick, 2026-11-29: «Карандаш — правка на месте» with drag and drop): steps moved by a
 * drop or by arrows, taken out, added through the same field; nothing leaves it before «Готово», and then once.
 */
jest.mock('@/components/bible/useBookTexts', () => ({ useBookTextsState: () => ({ texts: new Map(), refused: new Set() }) }));
jest.mock('@locales/useTranslation', () => ({
  useTranslation: () => ({ t: (key: string, values?: Record<string, unknown>) => (values?.place ? `${key}:${values.place}` : key), language: 'ru' }),
}));

const heb = { bible: 'rst', book: 'Hebrews', chapter: 9, fromVerse: 27 } as const;
const cor = { bible: 'rst', book: '1 Corinthians', chapter: 15, fromVerse: 53 } as const;
const mat = { bible: 'rst', book: 'Matthew', chapter: 19, fromVerse: 6 } as const;

describe('a dropped step stands where the eye saw it', () => {
  const steps = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  it('before the step it was dropped on when it travelled up, after it when it travelled down', () => {
    expect(movedSteps(steps, 'c', 'a', 'before').map((s) => s.id)).toEqual(['c', 'a', 'b']);
    expect(movedSteps(steps, 'a', 'c', 'after').map((s) => s.id)).toEqual(['b', 'c', 'a']);
    expect(movedSteps(steps, 'b', 'b', 'after').map((s) => s.id)).toEqual(['a', 'b', 'c']);
  });
});

// The draft lives with the caller, as on the topic page.
function Editor(props: Omit<ComponentProps<typeof PlaceChainEditor>, 'draft' | 'onDraft'>) {
  const [draft, setDraft] = useState(() => chainDraftOf(props.start));
  return <PlaceChainEditor {...props} draft={draft} onDraft={(change) => setDraft(change)} />;
}

describe('the chain editor', () => {
  const renderEditor = (start = [heb, cor, mat]) => {
    const onDone = jest.fn((_refs: unknown) => Promise.resolve());
    const onCancel = jest.fn();
    render(<Editor start={start} readingBible="rst" typedBible="rst" locale="ru" onDone={onDone} onCancel={onCancel} />);
    return { onDone, onCancel };
  };

  it('writes nothing until «Готово», then hands over the steps once, in their new order and without the removed one', async () => {
    const { onDone } = renderEditor();
    await userEvent.click(screen.getAllByRole('button', { name: 'common.moveDown' })[0]);
    await userEvent.click(screen.getAllByRole('button', { name: /^careWord\.chain\.removeStep/ })[2]);
    expect(onDone).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'common.done' }));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledWith([cor, heb]);
  });

  it('opens a single place with the field ready for the next one, and adds what is typed as a step', async () => {
    const { onDone } = renderEditor([mat]);
    await userEvent.type(screen.getByRole('textbox'), 'Евр 9:27');
    await userEvent.click(screen.getByRole('button', { name: 'careWord.own.save' }));
    await userEvent.click(screen.getByRole('button', { name: 'common.done' }));
    expect(onDone).toHaveBeenCalledWith([mat, expect.objectContaining({ book: 'Hebrews', chapter: 9, fromVerse: 27 })]);
  });

  // Codex review, 2026-11-29: a place chosen into the field but not added with its own button was in sight and lost.
  it('takes a place standing in the field when «Готово» is pressed', async () => {
    const { onDone } = renderEditor([mat]);
    await userEvent.type(screen.getByRole('textbox'), 'Евр 9:27');
    await userEvent.click(screen.getByRole('button', { name: 'common.done' }));
    expect(onDone).toHaveBeenCalledWith([mat, expect.objectContaining({ book: 'Hebrews', chapter: 9, fromVerse: 27 })]);
  });

  it('stops «Готово» on words in the field that name no place', async () => {
    const { onDone } = renderEditor([mat]);
    await userEvent.type(screen.getByRole('textbox'), 'Евр 9:27; что-то ещё');
    await userEvent.click(screen.getByRole('button', { name: 'common.done' }));
    expect(onDone).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('careWord.chain.finishField');
  });

  it('says a place in the field that is already in the chain, as the field\'s own «Добавить» does', async () => {
    const { onDone } = renderEditor([mat]);
    await userEvent.type(screen.getByRole('textbox'), 'Евр 9:27; Мф 19:6');
    await userEvent.click(screen.getByRole('button', { name: 'common.done' }));
    expect(onDone).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('careWord.chain.duplicate');
  });

  it('holds still while «Готово» is being kept: nothing in it can change then', async () => {
    let finish: () => void = () => undefined;
    const onDone = jest.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    render(<Editor start={[heb, cor]} readingBible="rst" typedBible="rst" locale="ru" onDone={onDone} onCancel={jest.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'common.done' }));
    expect(screen.getByTestId('place-chain-editor')).toBeDisabled();
    expect(screen.getAllByRole('button', { name: /^careWord\.chain\.removeStep/ })[0]).toBeDisabled();
    finish();
  });

  it('keeps no empty chain: removing a place is its bin\'s', async () => {
    const { onDone } = renderEditor([heb]);
    await userEvent.click(screen.getByRole('button', { name: /^careWord\.chain\.removeStep/ }));
    await userEvent.click(screen.getByRole('button', { name: 'common.done' }));
    expect(onDone).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('careWord.chain.emptyUseBin');
  });

  // Codex review, round 4: a mistyped place after the words hid the Bible search for them.
  it('offers the Bible search for words in the field even when a mistyped place follows them', async () => {
    renderEditor([mat]);
    await userEvent.type(screen.getByRole('textbox'), 'Ин 3:16; что Бог сочетал; Мк 99:1');
    expect(screen.getByRole('button', { name: 'careWord.own.searchWords' })).toBeInTheDocument();
    expect(screen.getByText('careWord.chain.unread')).toBeInTheDocument();
  });

  it('says a place already in the chain, and «Отмена» leaves without writing', async () => {
    const { onDone, onCancel } = renderEditor([mat]);
    await userEvent.type(screen.getByRole('textbox'), 'Мф 19:6');
    await userEvent.click(screen.getByRole('button', { name: 'careWord.own.save' }));
    expect(screen.getByRole('alert')).toHaveTextContent('careWord.chain.duplicate');
    await userEvent.click(screen.getByRole('button', { name: 'common.cancel' }));
    expect(onCancel).toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });
});
