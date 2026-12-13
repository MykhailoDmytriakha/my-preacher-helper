import { fetchBookText } from '@/utils/bibleText';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';

import ServiceOrderPage from '@/(pages)/(private)/care/orders/[id]/page';
import '@testing-library/jest-dom';
import type { ServiceOrderInput } from '@/data-engine/react.client';
import type { RecordPresence } from '@/data-engine/recordPresence';
import type { ServiceOrderStep } from '@/models/models';

/**
 * The page a pastor writes into. Everything here is about not losing his words: the save that
 * does not wait for a blur, the step id that cannot double itself on a replay, and the refusal
 * that says so on the page instead of in the console.
 */

const mockUpdateSteps = jest.fn().mockResolvedValue(undefined);
const mockShownTitle = jest.fn();
const mockRecheck = jest.fn().mockResolvedValue('absent');
let mockComparing = false;
const mockDeleteOrder = jest.fn().mockResolvedValue(undefined);
const mockPush = jest.fn();
const mockStepVersion = jest.fn();
const mockCaptureTitleTime = jest.fn();
const mockReferenceContinuations = new Map<string, { raw: string; value: string[]; generation?: string }>();


const state = {
  orders: [] as unknown[],
  loading: false,
  isOnline: true,
  orderPresence: undefined as undefined | ((id: string) => RecordPresence),
};

const mockStageInput = jest.fn<Promise<void>, [ServiceOrderInput]>().mockResolvedValue(undefined);
const mockFlushInputs = jest.fn<Promise<void>, [{ stepId?: string; field?: ServiceOrderInput['field'] }?]>().mockResolvedValue(undefined);

jest.mock('@/hooks/useServiceOrderInputDraft', () => ({
  useServiceOrderInputDraft: () => {
    const [inputs, setInputs] = React.useState<ServiceOrderInput[]>([]);
    const [error, setError] = React.useState<string>();
    const flush = async (scope?: Parameters<typeof mockFlushInputs>[0]) => {
      try { await (scope === undefined ? mockFlushInputs() : mockFlushInputs(scope)); }
      catch (failure) {
        setError(failure instanceof Error ? failure.message : String(failure));
        throw failure;
      }
    };
    const stage = (input: ServiceOrderInput) => {
      const key = (entry: ServiceOrderInput) => JSON.stringify([entry.field, 'stepId' in entry ? entry.stepId : null]);
      setInputs(previous => [...previous.filter(entry => key(entry) !== key(input)), input]);
      return mockStageInput(input);
    };
    return { ready: true, stage, inputs, flush, error, status: mockComparing ? { phase: 'conflict' } : null, recoveredFields: [], referenceContinuations: mockReferenceContinuations,
      recovery: { choices: [], loading: false, error: null } };
  },
}));

jest.mock('@/hooks/useServiceOrders', () => ({
  useServiceOrders: () => ({
    ...state,
    updateSteps: mockUpdateSteps,
    stepVersion: mockStepVersion,
    captureTitleTime: mockCaptureTitleTime,
    shownTitle: mockShownTitle,
    recheck: mockRecheck,
    deleteOrder: mockDeleteOrder,
  }),
}));

jest.mock('next/navigation', () => ({
  useParams: () => ({ id: 'order-1' }),
  useRouter: () => ({ push: mockPush }),
  usePathname: () => '/care/orders/order-1',
  useSearchParams: () => ({ get: () => null }),
}));

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ children, href, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>{children}</a>
  ),
}));

const order = (steps: unknown[]) => ({
  id: 'order-1',
  userId: 'u1',
  catalogKey: 'funeral',
  title: 'Погребение',
  summary: 'вступление · чтение',
  steps,
  rank: 1000,
  rev: { meta: 3 },
  createdAt: '2026-09-10T00:00:00.000Z',
  updatedAt: '2026-09-10T00:00:00.000Z',
});

const step = (id: string, title: string, body = ''): ServiceOrderStep => ({ id, title, body, scriptureRefs: [] });

beforeEach(() => {
    jest.clearAllMocks();
    mockComparing = false;
    mockStepVersion.mockReset();
    mockCaptureTitleTime.mockReset();
    mockReferenceContinuations.clear();
    mockShownTitle.mockReset();
    mockUpdateSteps.mockReset().mockResolvedValue(undefined);
    mockRecheck.mockReset().mockResolvedValue('absent');
    mockStageInput.mockReset().mockResolvedValue(undefined);
    mockFlushInputs.mockReset().mockResolvedValue(undefined);
    jest.useRealTimers();
    state.orders = [order([step('s1', 'Перед началом'), step('s2', 'Молитва')])];
    state.loading = false;
    state.isOnline = true;
    state.orderPresence = undefined;
});

describe('One service', () => {
  it.each(['final save', 'delete queue'])('aborts a delayed deletion if a comparison opens and closes during the %s', async stage => {
    let finish!: () => void;
    const held = new Promise<void>(resolve => { finish = resolve; });
    const allowed = jest.fn();
    if (stage === 'final save') mockFlushInputs.mockImplementationOnce(() => held);
    else mockDeleteOrder.mockImplementationOnce(async (_shown, stillOpen: () => boolean) => {
      await held;
      allowed(stillOpen());
      throw new Error('decision-changed');
    });
    const view = render(<ServiceOrderPage />);
    fireEvent.click(screen.getByRole('button', { name: 'serviceOrders.edit' }));
    fireEvent.click(screen.getByRole('button', { name: 'serviceOrders.deleteOrder' }));
    await act(async () => { fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'common.delete' })); });
    expect(mockFlushInputs).toHaveBeenCalled();
    if (stage === 'delete queue') expect(mockDeleteOrder).toHaveBeenCalledTimes(1);
    mockComparing = true;
    view.rerender(<ServiceOrderPage />);
    mockComparing = false;
    view.rerender(<ServiceOrderPage />);
    await act(async () => { finish(); });
    if (stage === 'final save') expect(mockDeleteOrder).not.toHaveBeenCalled();
    else expect(allowed).toHaveBeenCalledWith(false);
    expect(mockPush).not.toHaveBeenCalled();
    expect(screen.queryByTestId('service-order-failure')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('cannot delete a different owner’s service after the original editor closed during the final save', async () => {
    let finish!: () => void;
    mockFlushInputs.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    const view = render(<ServiceOrderPage />);
    fireEvent.click(screen.getByRole('button', { name: 'serviceOrders.edit' }));
    fireEvent.click(screen.getByRole('button', { name: 'serviceOrders.deleteOrder' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'common.delete' }));
    expect(mockFlushInputs).toHaveBeenCalled();
    state.orders = [{ ...order([]), userId: 'someone-else' }];
    view.rerender(<ServiceOrderPage />);
    await act(async () => { finish(); });
    expect(mockDeleteOrder).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('uses the flag revision of the updated display while keeping independent words', async () => {
    const opening = { ...order([step('s1', 'Opening', 'Earlier words')]), rev: { steps: 1 } };
    const time = { earliestMs: 10, latestMs: 11 };
    state.orders = [opening];
    mockStepVersion.mockImplementation((_id: string, revision: number) => revision === 1 ? { generation: 'g', observedRevision: 5 } : undefined);
    mockCaptureTitleTime.mockReturnValue(time);
    const view = render(<ServiceOrderPage />);
    fireEvent.click(screen.getByRole('button', { name: 'serviceOrders.edit' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'serviceOrders.stepWords' }), { target: { value: 'New private words' } });
    mockStepVersion.mockImplementation((_id: string, revision: number) => revision === 3 ? { generation: 'g', observedRevision: 7 } : undefined);
    state.orders = [{ ...opening, rev: { steps: 3 } }];
    view.rerender(<ServiceOrderPage />);
    fireEvent.click(screen.getByRole('button', { name: 'serviceOrders.flag' }));
    await waitFor(() => expect(mockUpdateSteps).toHaveBeenCalledWith('order-1', expect.any(Function), {
      field: 'flagged', change: { rowId: 's1', generation: 'g', observedRevision: 7, before: false, after: true, time },
    }));
  });

  it.each([
    { field: 'title', label: 'serviceOrders.stepTitle', before: 'Opening', next: 'Opening revised' },
    { field: 'body', label: 'serviceOrders.stepWords', before: 'Original words', next: 'Text revised' },
  ])('hands off each $field input with its shown value and the action time', async ({ field, label, before, next }) => {
    state.orders = [{ ...order([step('s1', 'Opening', 'Original words')]), rev: { steps: 1 } }];
    mockStepVersion.mockReturnValue({ generation: 'g', observedRevision: 5 });
    const finalTime = { earliestMs: 20, latestMs: 21 };
    mockCaptureTitleTime.mockReturnValueOnce({ earliestMs: 10, latestMs: 11 }).mockReturnValueOnce(finalTime);
    render(<ServiceOrderPage />);
    fireEvent.click(screen.getByRole('button', { name: 'serviceOrders.edit' }));
    const input = screen.getByRole('textbox', { name: label });
    fireEvent.change(input, { target: { value: 'Ed' } });
    fireEvent.change(input, { target: { value: next } });
    fireEvent.blur(input);
    expect(mockStageInput).toHaveBeenNthCalledWith(1, expect.objectContaining({ field, stepId: 's1', before, value: 'Ed' }));
    expect(mockStageInput).toHaveBeenNthCalledWith(2, expect.objectContaining({
      field, stepId: 's1', before: 'Ed', value: next, version: { generation: 'g', observedRevision: 5 }, time: finalTime,
    }));
    expect(mockFlushInputs).toHaveBeenCalledWith({ field, stepId: 's1' });
  });

  it.each([
    { shown: ['John 1:1'], generation: 'g', expected: 'John 1:1, ' },
    { shown: ['Ps 23:1'], generation: 'g', expected: 'Ps 23:1' },
    { shown: ['John 1:1'], generation: 'replacement', expected: 'John 1:1' },
  ])('applies a continuation only to the visible list and generation $generation, $shown', ({ shown, generation, expected }) => {
    state.orders = [{ ...order([{ ...step('s1', 'Opening'), scriptureRefs: shown }]), rev: { steps: 1 } }];
    mockStepVersion.mockReturnValue({ generation, observedRevision: 10 });
    mockReferenceContinuations.set('s1', { raw: 'John 1:1, ', value: ['John 1:1'], generation: 'g' });
    render(<ServiceOrderPage />);
    fireEvent.click(screen.getByRole('button', { name: 'serviceOrders.edit' }));
    expect(screen.getByRole('textbox', { name: 'serviceOrders.refs' })).toHaveValue(expected);
    expect(mockStageInput).not.toHaveBeenCalled();
  });

  it('reads as a page, with the steps in order and no fields in sight', () => {
    render(<ServiceOrderPage />);

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Погребение');
    expect(screen.getByText('Перед началом')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  /** Words that are not there yet say so, rather than showing a specimen he might read out. */
  it('says a step has no words instead of inventing any', () => {
    render(<ServiceOrderPage />);
    expect(screen.getAllByText('serviceOrders.stepEmpty').length).toBeGreaterThan(0);
  });

  it('offers a way back that does not depend on the trail above', () => {
    render(<ServiceOrderPage />);
    expect(screen.getByRole('link', { name: /serviceOrders\.backToList/ })).toHaveAttribute(
      'href',
      '/care/orders'
    );
  });

  describe('editing', () => {
    const enterEdit = () => fireEvent.click(screen.getByRole('button', { name: 'serviceOrders.edit' }));
    const confirmStepRemoval = async () => {
      const dialog = await screen.findByRole('dialog');
      fireEvent.click(within(dialog).getAllByRole('button')[0]);
    };





    it('flushes immediately when he leaves the field', () => {
      render(<ServiceOrderPage />);
      enterEdit();

      const words = screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })[0];
      fireEvent.change(words, { target: { value: 'The next paragraph' } });
      expect(mockFlushInputs).not.toHaveBeenCalled();

      fireEvent.blur(words);
      expect(mockFlushInputs).toHaveBeenCalledWith({ stepId: 's1', field: 'body' });
    });



    /** Text waiting for a step that is being removed must not be sent after it. */
    it('leaves no timer behind for a step that is removed', async () => {
      jest.useFakeTimers();
      render(<ServiceOrderPage />);
      enterEdit();

      const words = screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })[0];
      fireEvent.change(words, { target: { value: 'не доживёт' } });
      fireEvent.click(screen.getAllByRole('button', { name: 'serviceOrders.removeStep' })[0]);
      await confirmStepRemoval();

      const callsAfterRemoval = mockUpdateSteps.mock.calls.length;
      jest.advanceTimersByTime(2000);
      expect(mockUpdateSteps).toHaveBeenCalledTimes(callsAfterRemoval);
      jest.useRealTimers();
    });

    /**
     * THE SCREEN HOLDS WHAT WAS TYPED FROM THE KEYSTROKE, not from the write seven hundred
     * milliseconds later. Between those two moments the words exist in exactly one place, and
     * if that place lagged the keyboard the page would be showing a sentence the person has
     * already changed.
     */
    it('keeps the typed words in the mirror before any write is attempted', () => {
      jest.useFakeTimers();
      render(<ServiceOrderPage />);
      enterEdit();

      const words = screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })[0];
      fireEvent.change(words, { target: { value: 'ещё не сохранено' } });

      // Nothing has been written yet — and the page already holds the words.
      expect(mockUpdateSteps).not.toHaveBeenCalled();
      expect((screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })[0] as HTMLTextAreaElement).value)
        .toBe('ещё не сохранено');
      jest.useRealTimers();
    });

    /**
     * ONE SOURCE ON SCREEN. The fields used to render the last CONFIRMED version while the mirror
     * held the typed one — so a restored draft could be written to the server while the person
     * was still looking at the old words, ready to type over them.
     */
    it('shows what was typed, not the last confirmed version', () => {
      jest.useFakeTimers();
      render(<ServiceOrderPage />);
      enterEdit();

      const words = screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })[0] as HTMLTextAreaElement;
      fireEvent.change(words, { target: { value: 'набрано, но ещё не сохранено' } });
      jest.advanceTimersByTime(100);

      expect(
        (screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })[0] as HTMLTextAreaElement).value
      ).toBe('набрано, но ещё не сохранено');
      jest.useRealTimers();
    });

    /**
     * Two fields in a row: the first write commits what it knew, and adopting its answer would
     * erase the newer text from the screen and from the rescue that is protecting it.
     */
    it('does not adopt a committed answer that is already out of date', async () => {
      let release: ((value: unknown) => void) | undefined;
      mockUpdateSteps.mockImplementationOnce(
        () => new Promise((resolve) => { release = resolve; })
      );
      render(<ServiceOrderPage />);
      enterEdit();

      const title = screen.getAllByRole('textbox', { name: 'serviceOrders.stepTitle' })[0] as HTMLInputElement;
      fireEvent.change(title, { target: { value: 'Новый заголовок' } });
      fireEvent.blur(title);

      const words = screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })[0] as HTMLTextAreaElement;
      fireEvent.change(words, { target: { value: 'и слова следом' } });

      // The first write answers now, with the version that knew nothing about the words.
      release?.([{ id: 's1', title: 'Новый заголовок', body: '', scriptureRefs: [] }]);

      await waitFor(() =>
        expect(
          (screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })[0] as HTMLTextAreaElement).value
        ).toBe('и слова следом')
      );
    });

    it('sends the words of a step before removing it', async () => {
      render(<ServiceOrderPage />);
      enterEdit();
      const words = screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })[0];
      fireEvent.change(words, { target: { value: 'не выбрасывать' } });
      fireEvent.click(screen.getAllByRole('button', { name: 'serviceOrders.removeStep' })[0]);

      await confirmStepRemoval();
      await waitFor(() => expect(mockUpdateSteps).toHaveBeenCalledTimes(1));
      expect(mockFlushInputs).toHaveBeenCalledWith({ stepId: 's1' });
      expect(mockFlushInputs.mock.invocationCallOrder[0]).toBeLessThan(mockUpdateSteps.mock.invocationCallOrder[0]);
    });

    /**
     * A retried write must not append a second step. The id is minted once, outside the
     * mutator, so replaying the same operation finds its own step already there.
     */
    it('adds a step whose repeat is a no-op', () => {
      render(<ServiceOrderPage />);
      enterEdit();
      fireEvent.click(screen.getByRole('button', { name: 'serviceOrders.addStep' }));

      const mutate = mockUpdateSteps.mock.calls[0][1] as (steps: unknown[]) => unknown[] | null;
      const existing = [step('s1', 'Перед началом')];
      const afterFirst = mutate(existing) as { id: string }[];
      expect(afterFirst).toHaveLength(2);
      // The same operation run again against its own result changes nothing.
      expect(mutate(afterFirst)).toBeNull();
    });

    it('moves a step without touching the others', () => {
      render(<ServiceOrderPage />);
      enterEdit();
      fireEvent.click(screen.getAllByRole('button', { name: 'serviceOrders.moveDown' })[0]);

      const mutate = mockUpdateSteps.mock.calls[0][1] as (steps: unknown[]) => unknown[] | null;
      const result = mutate([step('s1', 'a'), step('s2', 'b')]) as { id: string }[];
      expect(result.map((s) => s.id)).toEqual(['s2', 's1']);
    });

    it('hands the engine the exact shown title, revision and action time', async () => {
      const time = { earliestMs: 10, latestMs: 11 };
      mockCaptureTitleTime.mockReturnValue(time);
      mockShownTitle.mockReturnValue({ title: 'Погребение', revision: 3, generation: 'g' });
      render(<ServiceOrderPage />);
      enterEdit();

      const title = screen.getByRole('textbox', { name: 'serviceOrders.orderTitle' });
      fireEvent.change(title, { target: { value: 'Погребение ребёнка' } });
      fireEvent.blur(title);

      expect(mockShownTitle).toHaveBeenCalledWith('order-1', { title: 'Погребение', revision: 3 });
      expect(mockStageInput).toHaveBeenCalledWith(expect.objectContaining({
        field: 'orderTitle', before: 'Погребение', value: 'Погребение ребёнка',
        version: { generation: 'g', observedRevision: 3 }, time,
      }));
      expect(mockFlushInputs).toHaveBeenCalledWith({ field: 'orderTitle' });
    });





    /**
     * A REFUSED REMOVAL COMES BACK. The step is still on the server, and a screen that keeps
     * showing it gone is a lie the pastor only discovers on his next reload — by which time he
     * has stopped looking for it.
     */
    it('puts a refused removal back on the screen', async () => {
      mockUpdateSteps.mockRejectedValueOnce(new Error('Missing or insufficient permissions.'));
      render(<ServiceOrderPage />);
      enterEdit();

      fireEvent.click(screen.getAllByRole('button', { name: 'serviceOrders.removeStep' })[0]);
      await confirmStepRemoval();

      await waitFor(() =>
        expect(screen.getByTestId('service-order-failure')).toBeInTheDocument()
      );
      expect(screen.getAllByRole('textbox', { name: 'serviceOrders.stepTitle' })).toHaveLength(2);
    });

    it('asks before removing a step that contains body text and scripture references', async () => {
      const preserved = step('s1', 'Opening', 'Read John 3:16 together.');
      preserved.scriptureRefs = ['John 3:16'];
      state.orders = [order([preserved])];
      render(<ServiceOrderPage />);
      enterEdit();

      fireEvent.click(screen.getByRole('button', { name: 'serviceOrders.removeStep' }));
      expect(mockUpdateSteps).not.toHaveBeenCalled();
      const dialog = await screen.findByRole('dialog');
      expect((screen.getByRole('textbox', { name: 'serviceOrders.stepWords' }) as HTMLTextAreaElement).value)
        .toBe('Read John 3:16 together.');
      fireEvent.click(within(dialog).getAllByRole('button')[1]);
      expect(mockUpdateSteps).not.toHaveBeenCalled();
      expect(screen.getByRole('textbox', { name: 'serviceOrders.stepWords' })).toHaveValue('Read John 3:16 together.');

      fireEvent.click(screen.getByRole('button', { name: 'serviceOrders.removeStep' }));
      const confirm = await screen.findByRole('dialog');
      fireEvent.click(within(confirm).getAllByRole('button')[0]);
      await waitFor(() => expect(mockUpdateSteps).toHaveBeenCalledTimes(1));
      const [orderId, mutate] = mockUpdateSteps.mock.calls[0];
      expect(orderId).toBe('order-1');
      expect(mutate([preserved])).toEqual([]);
    });

    it('does not apply an old removal confirmation after the step body changes', async () => {
      state.orders = [order([step('s1', 'Opening', 'Original words')])];
      render(<ServiceOrderPage />);
      enterEdit();

      fireEvent.click(screen.getAllByRole('button', { name: 'serviceOrders.removeStep' })[0]);
      const dialog = await screen.findByRole('dialog');
      const body = screen.getByRole('textbox', { name: 'serviceOrders.stepWords' });
      fireEvent.change(body, { target: { value: 'New words written while the question was open' } });
      await act(async () => { fireEvent.click(within(dialog).getAllByRole('button')[0]); await Promise.resolve(); });

      expect(mockUpdateSteps).not.toHaveBeenCalled();
      expect(screen.getByRole('textbox', { name: 'serviceOrders.stepWords' }))
        .toHaveValue('New words written while the question was open');
      expect(screen.getAllByRole('button', { name: 'serviceOrders.removeStep' })).toHaveLength(1);
    });

    /**
     * AND IT COMES BACK EVEN IF HE KEPT TYPING.
     *
     * Putting the whole list back was only correct while nothing had been typed since — and the
     * moment something had, the rollback was skipped altogether: the step stayed gone from the
     * screen while the server still had it. The inverse touches only its own step, so the newer
     * words stay exactly where they are.
     */
    it('puts a refused removal back even after the next words are typed', async () => {
      let refuse: ((reason: Error) => void) | undefined;
      mockUpdateSteps.mockImplementationOnce(
        () => new Promise((_resolve, reject) => { refuse = reject; })
      );
      render(<ServiceOrderPage />);
      enterEdit();

      fireEvent.click(screen.getAllByRole('button', { name: 'serviceOrders.removeStep' })[0]);
      await confirmStepRemoval();
      await waitFor(() => expect(screen.getAllByRole('textbox', { name: 'serviceOrders.stepTitle' })).toHaveLength(1));
      // The pastor carries on writing in the step that is left, before the refusal arrives.
      const words = screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })[0];
      fireEvent.change(words, { target: { value: 'молитва у гроба' } });

      await act(async () => {
        refuse?.(new Error('Missing or insufficient permissions.'));
        await Promise.resolve();
      });

      const headings = screen
        .getAllByRole('textbox', { name: 'serviceOrders.stepTitle' })
        .map((field) => (field as HTMLInputElement).value);
      expect(headings).toEqual(['Перед началом', 'Молитва']);
      // ...and what he typed in the meantime is still there.
      expect(
        screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })
          .map((field) => (field as HTMLTextAreaElement).value)
      ).toContain('молитва у гроба');
    });

    /**
     * ONE STRUCTURAL CHANGE AT A TIME, so there is never a second one to reconcile against.
     *
     * Two of them in the air at once is what made every undo ambiguous: the first one's opposite
     * had to be applied to a list the second had already rearranged, by position, which no longer
     * meant the same thing. Two review rounds each found a different way for that to end with the
     * screen and the server disagreeing.
     */
    it('holds the rearranging controls while one change is in the air', async () => {
      let settle: (() => void) | undefined;
      mockUpdateSteps.mockImplementationOnce(
        () => new Promise((resolve) => { settle = () => resolve([step('s1', 'Перед началом'), step('s2', 'Молитва')]); })
      );
      render(<ServiceOrderPage />);
      enterEdit();

      await act(async () => {
        fireEvent.click(screen.getAllByRole('button', { name: 'serviceOrders.moveDown' })[0]);
      });

      expect(screen.getByRole('button', { name: 'serviceOrders.addStep' })).toBeDisabled();
      expect(screen.getAllByRole('button', { name: 'serviceOrders.removeStep' })[0]).toBeDisabled();
      // Typing is never held up.
      expect(screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })[0]).toBeEnabled();

      await act(async () => {
        settle?.();
      });
      expect(screen.getByRole('button', { name: 'serviceOrders.addStep' })).toBeEnabled();
    });

    /**
     * A STEP THAT WAS WRITTEN INTO SURVIVES THE REFUSAL OF ITS OWN CREATION.
     *
     * The opposite of "add" is "remove", and applied without looking it took the paragraph the
     * pastor had just typed into the new step with it — words that existed on that screen and
     * nowhere else.
     */
    it('keeps a refused new step once it has words in it', async () => {
      let refuse: ((reason: Error) => void) | undefined;
      mockUpdateSteps.mockImplementationOnce(
        () => new Promise((_resolve, reject) => { refuse = reject; })
      );
      render(<ServiceOrderPage />);
      enterEdit();

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'serviceOrders.addStep' }));
      });
      const fields = screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' });
      fireEvent.change(fields[fields.length - 1], { target: { value: 'слово у могилы' } });

      await act(async () => {
        refuse?.(new Error('Missing or insufficient permissions.'));
        await Promise.resolve();
      });

      expect(
        screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })
          .map((field) => (field as HTMLTextAreaElement).value)
      ).toContain('слово у могилы');
      expect(screen.getByTestId('service-order-failure')).toBeInTheDocument();
    });

    /**
     * AN EMPTY STEP THE SERVER SAYS IS GONE LEAVES THE SCREEN.
     *
     * There is nothing to move back and nothing in it to keep, and a step announced as gone
     * while still sitting in the list is a page arguing with itself.
     */
    it('drops an empty step the server says is gone instead of moving it back', async () => {
      state.orders = [order([step('s1', ''), step('s2', 'Молитва')])];
      mockUpdateSteps.mockImplementationOnce(
        async (_id: string, mutate: (steps: unknown[]) => unknown[] | null) => mutate([step('s2', 'Молитва')])
      );
      render(<ServiceOrderPage />);
      enterEdit();

      await act(async () => {
        fireEvent.click(screen.getAllByRole('button', { name: 'serviceOrders.moveDown' })[0]);
      });

      expect(screen.getByTestId('service-order-failure')).toHaveTextContent('serviceOrders.stepGone');
      expect(
        screen.getAllByRole('textbox', { name: 'serviceOrders.stepTitle' })
          .map((field) => (field as HTMLInputElement).value)
      ).toEqual(['Молитва']);
    });

    /**
     * BUT NOT IF IT HAS WORDS IN IT.
     *
     * Tidying the step away destroyed a paragraph: it was filtered off the screen while the write
     * carrying its words was still on its way to learn the same thing, and the words had nowhere
     * left to be. They stay in front of the person who typed them, and the sentence says why.
     */
    it('keeps a gone step that has words in it', async () => {
      mockUpdateSteps.mockImplementationOnce(
        async (_id: string, mutate: (steps: unknown[]) => unknown[] | null) => mutate([step('s2', 'Молитва')])
      );
      render(<ServiceOrderPage />);
      enterEdit();

      const words = screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })[0];
      fireEvent.change(words, { target: { value: 'у самой могилы' } });
      await act(async () => {
        fireEvent.click(screen.getAllByRole('button', { name: 'serviceOrders.moveDown' })[0]);
      });

      expect(screen.getByTestId('service-order-failure')).toHaveTextContent('serviceOrders.stepGone');
      expect(
        screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })
          .map((field) => (field as HTMLTextAreaElement).value)
      ).toContain('у самой могилы');
    });

    /**
     * A TIMED-OUT TRANSACTION IS NOT A REFUSAL.
     *
     * It may well have committed. Undoing the change on screen would then show a rite that no
     * longer matches the stored one, and the next edit would be made against a version nobody
     * has. The change stays, and the page says plainly that it does not know.
     */
    it('does not undo a change whose fate is unknown', async () => {
      mockUpdateSteps.mockRejectedValueOnce(
        Object.assign(new Error('deadline exceeded'), { code: 'deadline-exceeded' })
      );
      render(<ServiceOrderPage />);
      enterEdit();

      await act(async () => {
        fireEvent.click(screen.getAllByRole('button', { name: 'serviceOrders.moveDown' })[0]);
      });

      expect(screen.getByTestId('service-order-failure')).toHaveTextContent('serviceOrders.writeUnknown');
      expect(
        screen.getAllByRole('textbox', { name: 'serviceOrders.stepTitle' })
          .map((field) => (field as HTMLInputElement).value)
      ).toEqual(['Молитва', 'Перед началом']);
    });

    /** And once the server's own answer shows the step, the question about it is settled. */
    it('stops calling a step unsaved once a committed answer contains it', async () => {
      mockUpdateSteps.mockRejectedValueOnce(
        Object.assign(new Error('unavailable'), { code: 'unavailable' })
      );
      render(<ServiceOrderPage />);
      enterEdit();

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'serviceOrders.addStep' }));
      });
      expect(screen.getByTestId('service-order-failure')).toBeInTheDocument();

      expect(screen.getAllByRole('textbox', { name: 'serviceOrders.stepTitle' })).toHaveLength(3);

      // The id the add minted, taken from the operation the page sent.
      const mutate = mockUpdateSteps.mock.calls[0][1] as (steps: unknown[]) => { id: string }[];
      const addedId = mutate([])[0].id;

      // The next write comes back with the rite the server holds — and it has that step.
      mockUpdateSteps.mockImplementationOnce(async () => [
        step('s1', 'Перед началом', 'слово'),
        step('s2', 'Молитва'),
        step(addedId, ''),
      ]);
      await act(async () => {
        fireEvent.click(screen.getAllByRole('button', { name: 'serviceOrders.flag' })[0]);
      });

      expect(screen.queryByTestId('service-order-failure')).not.toBeInTheDocument();
    });

    /** An empty step that was never written into simply goes when its creation is refused. */
    it('takes back a refused new step that was never written into', async () => {
      mockUpdateSteps.mockRejectedValueOnce(new Error('Missing or insufficient permissions.'));
      render(<ServiceOrderPage />);
      enterEdit();

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'serviceOrders.addStep' }));
      });

      expect(screen.getAllByRole('textbox', { name: 'serviceOrders.stepTitle' })).toHaveLength(2);
    });

    /** The opposite rule for words: refused or not, they stay — they are the thing to save. */
    it('keeps refused words in the field', async () => {
      mockFlushInputs.mockRejectedValueOnce(new Error('Missing or insufficient permissions.'));
      render(<ServiceOrderPage />);
      enterEdit();

      const words = screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })[0];
      fireEvent.change(words, { target: { value: 'над этим гробом' } });
      fireEvent.blur(words);

      await waitFor(() =>
        expect(screen.getByTestId('service-order-failure')).toBeInTheDocument()
      );
      expect(
        (screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })[0] as HTMLTextAreaElement).value
      ).toBe('над этим гробом');
      expect(screen.getByTestId('service-order-failure')).toBeInTheDocument();
    });

    /**
     * TWO REFERENCES, TYPED THE ORDINARY WAY.
     *
     * The field used to show the parsed list joined back together, so the comma between two
     * references vanished the instant it was typed and the next reference was written onto the
     * end of the first. Every pastor who cites two verses met this.
     */
    it('keeps the comma while two references are being typed', () => {
      render(<ServiceOrderPage />);
      enterEdit();

      const refs = screen.getAllByRole('textbox', { name: 'serviceOrders.refs' })[0];
      fireEvent.change(refs, { target: { value: 'Ин. 11:25, ' } });
      expect((refs as HTMLInputElement).value).toBe('Ин. 11:25, ');

      fireEvent.change(refs, { target: { value: 'Ин. 11:25, Пс. 22' } });
      expect((refs as HTMLInputElement).value).toBe('Ин. 11:25, Пс. 22');
    });

    /** An emptied name is refused OUT LOUD: silently ignoring it looked like the page was broken. */
    it('says a rite needs a name instead of ignoring an emptied one', async () => {
      render(<ServiceOrderPage />);
      enterEdit();

      const title = screen.getByRole('textbox', { name: 'serviceOrders.orderTitle' });
      fireEvent.focus(title);
      fireEvent.change(title, { target: { value: '   ' } });
      await act(async () => {
        fireEvent.blur(title);
      });

      expect(screen.getByTestId('service-order-failure')).toHaveTextContent('serviceOrders.titleRequired');
    });

    /**
     * THE NAME OF THE RITE IS UNDER THE SAME RULE AS THE WORDS.
     *
     * A refused paragraph kept its sentence on the page only until the pastor saved the TITLE:
     * that save cleared the banner, and the paragraph sat there looking like ordinary saved
     * content until a reload took it.
     */
    it('keeps saying a paragraph is unsaved after the name saves', async () => {
      mockFlushInputs.mockRejectedValueOnce(new Error('Missing or insufficient permissions.'));
      render(<ServiceOrderPage />);
      enterEdit();

      const words = screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })[0];
      fireEvent.change(words, { target: { value: 'над этим гробом' } });
      await act(async () => {
        fireEvent.blur(words);
      });

      const title = screen.getByRole('textbox', { name: 'serviceOrders.orderTitle' });
      fireEvent.focus(title);
      fireEvent.change(title, { target: { value: 'Погребение ребёнка' } });
      await act(async () => {
        fireEvent.blur(title);
      });

      expect(screen.getByTestId('service-order-failure')).toBeInTheDocument();
    });

    /** And the other way round: a refused NAME is not made to look saved by a saved paragraph. */
    it('keeps saying the name is unsaved after a paragraph saves', async () => {
      mockFlushInputs.mockRejectedValueOnce(new Error('Missing or insufficient permissions.'));
      render(<ServiceOrderPage />);
      enterEdit();

      const title = screen.getByRole('textbox', { name: 'serviceOrders.orderTitle' });
      fireEvent.focus(title);
      fireEvent.change(title, { target: { value: 'Погребение ребёнка' } });
      await act(async () => {
        fireEvent.blur(title);
      });
      expect(screen.getByTestId('service-order-failure')).toBeInTheDocument();

      mockUpdateSteps.mockImplementationOnce(async () => [step('s1', 'Перед началом', 'мои слова'), step('s2', 'Молитва')]);
      const words = screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })[0];
      fireEvent.change(words, { target: { value: 'мои слова' } });
      await act(async () => {
        fireEvent.blur(words);
      });

      expect(screen.getByTestId('service-order-failure')).toBeInTheDocument();
    });

    /**
     * A REFUSAL IS REMEMBERED BY FIELD, NOT BY STEP.
     *
     * The heading and the words of one step are two different saves. Recording the refusal under
     * the step alone meant that saving the heading a moment later cleared the marker the BODY
     * had left, and the refused paragraph was adopted away with it.
     */
    it('keeps a refused body when the same step\'s heading saves', async () => {
      mockFlushInputs.mockRejectedValueOnce(new Error('Missing or insufficient permissions.'));
      render(<ServiceOrderPage />);
      enterEdit();

      const words = screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })[0];
      fireEvent.change(words, { target: { value: 'над этим гробом' } });
      await act(async () => {
        fireEvent.blur(words);
      });
      expect(screen.getByTestId('service-order-failure')).toBeInTheDocument();

      // The heading of the SAME step saves, and the server answers without the refused body.
      mockUpdateSteps.mockImplementationOnce(async () => [
        step('s1', 'Перед выносом'),
        step('s2', 'Молитва'),
      ]);
      const heading = screen.getAllByRole('textbox', { name: 'serviceOrders.stepTitle' })[0];
      fireEvent.change(heading, { target: { value: 'Перед выносом' } });
      await act(async () => {
        fireEvent.blur(heading);
      });

      expect(
        (screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })[0] as HTMLTextAreaElement).value
      ).toBe('над этим гробом');
      expect(screen.getByTestId('service-order-failure')).toBeInTheDocument();
    });

    /**
     * A REFUSAL IS NOT UNDONE BY THE NEXT SUCCESS.
     *
     * The words the server refused live on this screen and nowhere else. A structural write that
     * succeeds a moment later comes back with the rite as the server has it — without them — and
     * adopting that answer wiped the screen clean of the very text the banner was about.
     */
    it('keeps refused words when a later structural write succeeds', async () => {
      mockFlushInputs.mockRejectedValueOnce(new Error('Missing or insufficient permissions.'));
      render(<ServiceOrderPage />);
      enterEdit();

      const words = screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })[0];
      fireEvent.change(words, { target: { value: 'над этим гробом' } });
      await act(async () => {
        fireEvent.blur(words);
      });
      expect(screen.getByTestId('service-order-failure')).toBeInTheDocument();

      // The server knows nothing of the refused sentence, and says so truthfully.
      mockUpdateSteps.mockImplementationOnce(async () => [
        step('s1', 'Перед началом'),
        step('s2', 'Молитва'),
        step('s3', ''),
      ]);
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'serviceOrders.addStep' }));
      });

      expect(
        (screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })[0] as HTMLTextAreaElement).value
      ).toBe('над этим гробом');
      expect(screen.getByText('Missing or insufficient permissions.')).toBeVisible();
    });

    /**
     * A STEP THAT IS GONE TAKES ITS UNRESOLVED REFUSALS WITH IT.
     *
     * Otherwise removing a step whose words had been refused left behind a marker that nothing
     * could ever clear — and while one stands, nothing is adopted, so the screen stops following
     * the document for the rest of the session.
     */
    it('stops holding the screen once the refused step is gone', async () => {
      mockFlushInputs.mockRejectedValueOnce(new Error('Missing or insufficient permissions.'));
      const { rerender } = render(<ServiceOrderPage />);
      enterEdit();

      const words = screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })[0];
      fireEvent.change(words, { target: { value: 'над этим гробом' } });
      await act(async () => {
        fireEvent.blur(words);
      });

      // The step itself is removed, and the server confirms a rite without it.
      mockUpdateSteps.mockImplementationOnce(async () => [step('s2', 'Молитва')]);
      fireEvent.click(screen.getAllByRole('button', { name: 'serviceOrders.removeStep' })[0]);
      await confirmStepRemoval();
      await waitFor(() => expect(screen.getAllByRole('textbox', { name: 'serviceOrders.stepTitle' })).toHaveLength(1));

      // No marker is left standing, so the screen follows the document again — and the
      // confirmed deletion does not come back with it.
      state.orders = [order([step('s2', 'Молитва'), step('s3', 'Пришло с ноутбука')])];
      rerender(<ServiceOrderPage />);

      expect(
        screen.getAllByRole('textbox', { name: 'serviceOrders.stepTitle' }).map((field) => (field as HTMLInputElement).value)
      ).toEqual(['Молитва', 'Пришло с ноутбука']);
    });

    it('refuses to flag a step another device removed', async () => {
      mockUpdateSteps.mockImplementationOnce(async (_id: string, mutate: (steps: unknown[]) => unknown[] | null) =>
        mutate([step('s2', 'Молитва')]));
      render(<ServiceOrderPage />);
      enterEdit();
      fireEvent.click(screen.getAllByRole('button', { name: 'serviceOrders.flag' })[0]);
      await waitFor(() => expect(screen.getByTestId('service-order-failure')).toHaveTextContent('serviceOrders.stepGone'));
    });





    /**
     * A STRUCTURAL WRITE MUST NOT TAKE UNSENT WORDS OFF THE SCREEN.
     *
     * Type a sentence, add a step before the timer fires: the server knows nothing of the
     * sentence, so its truthful answer does not contain it. Adopting that answer erased the
     * words in front of the person — and the next keystroke would then land on the version
     * without them, which is how they are lost for real.
     */
    it('keeps unsent words on screen when a structural write answers first', async () => {
      jest.useFakeTimers();
      render(<ServiceOrderPage />);
      enterEdit();

      const words = screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })[0];
      fireEvent.change(words, { target: { value: 'над этим гробом' } });

      // The server answers the structural write with the rite as IT knows it — no sentence.
      mockUpdateSteps.mockImplementationOnce(async () => [step('s1', 'Перед началом'), step('s2', 'Молитва')]);
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'serviceOrders.addStep' }));
      });

      expect(
        (screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })[0] as HTMLTextAreaElement).value
      ).toBe('над этим гробом');
      jest.useRealTimers();
    });

    it('lets unrelated steps follow the document while the title has a draft', async () => {
      const view = render(<ServiceOrderPage />);
      enterEdit();
      fireEvent.change(screen.getByRole('textbox', { name: 'serviceOrders.orderTitle' }), { target: { value: 'Отпевание' } });
      state.orders = [order([step('s1', 'Перед началом', 'с другого устройства'), step('s2', 'Молитва')])];
      view.rerender(<ServiceOrderPage />);
      expect(screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })[0]).toHaveValue('с другого устройства');
      expect(screen.getByRole('textbox', { name: 'serviceOrders.orderTitle' })).toHaveValue('Отпевание');
    });

    /**
     * Removing a step another device already removed is not a removal — and not a success. It is
     * said out loud, and the step is NOT put back: the server has no such step, and a screen
     * that resurrects it contradicts the very sentence it is showing.
     */
    it('refuses to remove a step that is already gone, and leaves it gone', async () => {
      mockUpdateSteps.mockImplementationOnce(
        async (_id: string, mutate: (steps: unknown[]) => unknown[] | null) => mutate([])
      );
      render(<ServiceOrderPage />);
      enterEdit();

      fireEvent.click(screen.getAllByRole('button', { name: 'serviceOrders.removeStep' })[0]);
      await confirmStepRemoval();

      await waitFor(() =>
        expect(screen.getByTestId('service-order-failure')).toHaveTextContent('serviceOrders.stepGone')
      );
      expect(screen.getAllByRole('textbox', { name: 'serviceOrders.stepTitle' })).toHaveLength(1);
    });

    it('says on the page when a write is refused', async () => {
      mockFlushInputs.mockRejectedValueOnce(new Error('Missing or insufficient permissions.'));
      render(<ServiceOrderPage />);
      enterEdit();

      const words = screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })[0];
      fireEvent.change(words, { target: { value: 'что-то' } });
      fireEvent.blur(words);

      await waitFor(() =>
        expect(screen.getByTestId('service-order-failure')).toHaveTextContent('serviceOrders.writeFailed')
      );
    });
  });

  /** Being fetched is not the same as not being there, and neither of them is a blank page. */
  it('shows the shape of the rite while it is being read', () => {
    state.orders = [];
    state.loading = true;
    render(<ServiceOrderPage />);

    expect(screen.getByTestId('service-order-loading')).toBeInTheDocument();
    expect(screen.queryByText('serviceOrders.notFound')).not.toBeInTheDocument();
    state.loading = false;
  });

  /**
   * AND "ГОТОВО" IS NOT A SAVE. The words flushed on the way out can still be refused a second
   * later; handing the screen back to the document at the moment the button is pressed announced
   * a failure about text that no longer existed anywhere.
   */
  it('does not erase typing when a change from elsewhere arrives', () => {
    const { rerender } = render(<ServiceOrderPage />);
    fireEvent.click(screen.getByRole('button', { name: 'serviceOrders.edit' }));
    const input = screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })[0];
    fireEvent.change(input, { target: { value: 'New draft while it arrives' } });
    state.orders = [order([step('s1', 'Remote title', 'Remote text'), step('s2', 'Молитва')])];
    rerender(<ServiceOrderPage />);
    expect(screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })[0]).toHaveValue('New draft while it arrives');
  });

  it('opens a rename on the title now on screen after a rename arrived from elsewhere', () => {
    const { rerender } = render(<ServiceOrderPage />);
    state.orders = [{ ...order([step('s1', 'Step')]), title: 'Remote title', rev: { meta: 9 } }];
    rerender(<ServiceOrderPage />);
    fireEvent.click(screen.getByRole('button', { name: 'serviceOrders.edit' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'serviceOrders.orderTitle' }), { target: { value: 'New title' } });
    expect(mockShownTitle).toHaveBeenLastCalledWith('order-1', { title: 'Remote title', revision: 9 });
  });

  it('keeps words the server refused after editing is done', async () => {
    mockFlushInputs.mockRejectedValueOnce(new Error('Missing or insufficient permissions.'));
    const { rerender } = render(<ServiceOrderPage />);
    fireEvent.click(screen.getByRole('button', { name: 'serviceOrders.edit' }));

    const words = screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })[0];
    fireEvent.change(words, { target: { value: 'над этим гробом' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'serviceOrders.done' }));
    });
    rerender(<ServiceOrderPage />);

    expect(screen.getByTestId('service-order-failure')).toBeInTheDocument();
    expect(screen.getByText('над этим гробом')).toBeInTheDocument();
  });

  /**
   * A REFUSAL, A QUEUED WRITE AND A CONFLICT ARE NOT THE SAME SENTENCE. Told "failed" about a
   * write that is queued, a person retypes what is already safe; told "failed" about a
   * conflict, he never learns another version exists.
   */
  describe('what the page says about a write that did not simply succeed', () => {
    const enterEdit = () => fireEvent.click(screen.getByRole('button', { name: 'serviceOrders.edit' }));

    const typeAndLeave = () => {
      const words = screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })[0];
      fireEvent.change(words, { target: { value: 'слова' } });
      fireEvent.blur(words);
    };

    it('says a queued write will be saved later, not that it failed', async () => {
      mockFlushInputs.mockRejectedValueOnce(
        Object.assign(new Error('offline'), { isOfflineQueued: true })
      );
      render(<ServiceOrderPage />);
      enterEdit();
      typeAndLeave();

      await waitFor(() =>
        expect(screen.getByTestId('service-order-failure')).toHaveTextContent('serviceOrders.writeQueued')
      );
    });

    it('names a conflict as a conflict', async () => {
      mockFlushInputs.mockRejectedValueOnce(
        Object.assign(new Error('stale'), { isStaleWrite: true })
      );
      render(<ServiceOrderPage />);
      enterEdit();
      typeAndLeave();

      await waitFor(() =>
        expect(screen.getByTestId('service-order-failure')).toHaveTextContent('serviceOrders.writeConflict')
      );
    });
  });

  /**
   * Offline, an absent service means "this device has not seen it yet". Telling a person his
   * service was deleted when it is sitting on the server is how trust in a section dies.
   */
  describe('when the service is not here', () => {
    it('keeps the pending absence answer through the refresh loading transition', async () => {
      state.orders = [];
      let finish!: (answer: string) => void;
      mockRecheck.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
      const view = render(<ServiceOrderPage />);
      expect(mockRecheck).toHaveBeenCalledWith('order-1');
      state.loading = true;
      view.rerender(<ServiceOrderPage />);
      state.loading = false;
      view.rerender(<ServiceOrderPage />);
      await act(async () => { finish('absent'); });
      expect(await screen.findByText('serviceOrders.notFound')).toBeVisible();
      expect(screen.queryByTestId('service-order-loading')).not.toBeInTheDocument();
    });

    /**
     * A CACHED LIST IS NOT PROOF OF ABSENCE. It is read cache-first and counts as fresh for
     * half a minute, so a rite created on the laptop and opened on the phone a moment later is
     * simply not in it — and the page used to announce a deletion that never happened.
     */
    it('says it was deleted only when the server itself says so', async () => {
      state.orders = [];
      render(<ServiceOrderPage />);

      expect(mockRecheck).toHaveBeenCalledWith('order-1');
      expect(screen.queryByText('serviceOrders.notFound')).not.toBeInTheDocument();
      expect(await screen.findByText('serviceOrders.notFound')).toBeInTheDocument();
    });

    /**
     * Online is not the same as reachable. A captive portal, a dying connection, a Firestore
     * that simply does not answer — none of them are grounds to tell a pastor his service was
     * deleted, and the read behind this refuses to answer from the cache precisely so the page
     * can tell the difference.
     */
    it('does not announce a deletion it could not confirm', async () => {
      state.orders = [];
      mockRecheck.mockResolvedValueOnce('unreachable');
      render(<ServiceOrderPage />);

      expect(await screen.findByText('serviceOrders.notHereYet')).toBeInTheDocument();
      expect(screen.queryByText('serviceOrders.notFound')).not.toBeInTheDocument();
    });

    /**
     * A READ THAT CROSSED A WRITE PROVES NOTHING, so the page asks again instead of settling on
     * an answer it did not get. A rite that really is gone is still reported as gone.
     */
    it('asks again when the question crossed a write', async () => {
      state.orders = [];
      mockRecheck.mockResolvedValueOnce('overlapped').mockResolvedValueOnce('absent');
      render(<ServiceOrderPage />);

      expect(await screen.findByText('serviceOrders.notFound')).toBeInTheDocument();
      expect(mockRecheck).toHaveBeenCalledTimes(2);
    });

    /** And it does not ask for ever: after a few crossings the page says what it can stand by. */
    it('stops asking and says nothing is known rather than inventing a deletion', async () => {
      state.orders = [];
      mockRecheck.mockResolvedValue('overlapped');
      render(<ServiceOrderPage />);

      expect(await screen.findByText('serviceOrders.notHereYet')).toBeInTheDocument();
      expect(mockRecheck).toHaveBeenCalledTimes(3);
    });

    /** Found on the server after all: the page simply opens, with no sentence about absence. */
    it('opens the service when the server has it after all', async () => {
      state.orders = [];
      mockRecheck.mockImplementationOnce(async () => {
        state.orders = [order([step('s1', 'Перед началом')])];
        return 'found';
      });
      render(<ServiceOrderPage />);

      expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('Погребение');
    });

    it('says it has not arrived yet without a connection, and asks again when the connection returns', async () => {
      // The read is tried with or without the icon (owner's rule 3); without the server it answers
      // "unreachable", never "deleted", and the page asks once more when the connection is back.
      state.orders = [];
      state.isOnline = false;
      mockRecheck.mockResolvedValueOnce('unreachable').mockResolvedValueOnce('absent');
      const { rerender } = render(<ServiceOrderPage />);

      expect(await screen.findByText('serviceOrders.notHereYet')).toBeInTheDocument();
      expect(mockRecheck).toHaveBeenCalledTimes(1);

      state.isOnline = true;
    state.orderPresence = undefined;
      rerender(<ServiceOrderPage />);
      expect(await screen.findByText('serviceOrders.notFound')).toBeInTheDocument();
      expect(mockRecheck).toHaveBeenCalledTimes(2);
    });
  });
});

/**
 * THE RITE IS GONE AND HIS WORDS ARE STILL HERE.
 *
 * Deleted on another device while this page was open, it simply left the list — and the page
 * showed "it is not here" over the top of a paragraph that existed in this browser and nowhere
 * else. Nothing said so, and leaving the page took it.
 */
describe('when the rite is deleted elsewhere mid-edit', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
    state.orders = [order([step('s1', 'Перед началом'), step('s2', 'Молитва')])];
    state.loading = false;
    state.isOnline = true;
    state.orderPresence = undefined;
  });

  it('keeps projected queued words readable after the server confirms the order is absent', async () => {
    state.orders = [order([step('kept-step', 'My kept step', 'Words still in the local queue')])];
    state.orderPresence = () => ({ kind: 'absent', source: 'server', snapshot: {
      resource: { collection: 'serviceOrders', id: 'order-1' }, value: null,
      metadata: { protocol: 1, generation: 'g', revision: 2, deleted: true },
    } });
    render(<ServiceOrderPage />);
    expect(await screen.findByText('recordAvailability.notFound')).toBeVisible();
    expect(screen.getByText('Words still in the local queue')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'serviceOrders.edit' })).not.toBeInTheDocument();
    expect(mockUpdateSteps).not.toHaveBeenCalled();
  });

  it('keeps unchanged steps when a title-only retained copy becomes unknown offline', async () => {
    jest.useFakeTimers();
    const originalSteps = [step('s1', 'Welcome original', 'First original words'), step('s2', 'Prayer original', 'Second original words')];
    state.orders = [order(originalSteps)];
    const tombstone = { resource: { collection: 'serviceOrders', id: 'order-1' }, value: null,
      metadata: { protocol: 1 as const, generation: 'g', revision: 2, deleted: true } };
    const view = render(<ServiceOrderPage />);
    try {
      fireEvent.click(screen.getByRole('button', { name: 'serviceOrders.edit' }));
      fireEvent.change(screen.getByRole('textbox', { name: 'serviceOrders.orderTitle' }), { target: { value: '' } });
      act(() => { jest.advanceTimersByTime(700); });
      expect(screen.getByText('serviceOrders.titleRequired')).toBeVisible();
      state.orders = [];
      state.orderPresence = () => ({ kind: 'absent', source: 'server', snapshot: tombstone });
      view.rerender(<ServiceOrderPage />);
      expect(screen.getByText('First original words')).toBeVisible();
      expect(screen.getByText('Second original words')).toBeVisible();

      // The real collection reader retains its tombstone but downgrades freshness on disconnect.
      state.isOnline = false;
      state.orderPresence = () => ({ kind: 'unknown', source: 'cache', snapshot: tombstone });
      view.rerender(<ServiceOrderPage />);
      expect(screen.getByText('First original words')).toBeVisible();
      expect(screen.getByText('Second original words')).toBeVisible();
      expect(screen.getByTestId('service-order-gone')).toHaveTextContent('serviceOrders.goneWithWords');
      expect(mockUpdateSteps).not.toHaveBeenCalled();
    } finally {
      view.unmount();
      jest.clearAllTimers();
      jest.useRealTimers();
    }
  });

  it('keeps typed words while an unavailable read does not prove the order was deleted', async () => {
    mockRecheck.mockResolvedValueOnce('unreachable');
    const { rerender } = render(<ServiceOrderPage />);
    fireEvent.click(screen.getByRole('button', { name: 'serviceOrders.edit' }));
    fireEvent.change(screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })[0], { target: { value: 'Words kept while the read cannot answer' } });
    state.orders = [];
    rerender(<ServiceOrderPage />);
    expect(await screen.findByText('recordAvailability.notHereYet')).toBeVisible();
    expect(screen.getByText('Words kept while the read cannot answer')).toBeVisible();
    expect(screen.queryByText('serviceOrders.notFound')).not.toBeInTheDocument();
    expect(screen.getByTestId('service-order-gone')).toHaveTextContent('serviceOrders.goneWithWords');
  });

  it('shows the unsaved words instead of announcing absence', async () => {
    const { rerender } = render(<ServiceOrderPage />);
    fireEvent.click(screen.getByRole('button', { name: 'serviceOrders.edit' }));

    const words = screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })[0];
    fireEvent.change(words, { target: { value: 'у самой могилы' } });

    // The rite disappears from the list under the page's feet.
    state.orders = [];
    rerender(<ServiceOrderPage />);

    expect(screen.getByTestId('service-order-gone')).toHaveTextContent('serviceOrders.goneWithWords');
    expect(screen.getByText('у самой могилы')).toBeInTheDocument();
    expect(screen.queryByText('serviceOrders.notFound')).not.toBeInTheDocument();
  });

  /** The name he was typing is a word like any other, and it lives only in that field. */
  it('shows the name that was being typed', () => {
    state.orders = [order([step('s1', 'Opening original'), step('s2', 'Prayer original')])];
    const { rerender } = render(<ServiceOrderPage />);
    fireEvent.click(screen.getByRole('button', { name: 'serviceOrders.edit' }));

    const title = screen.getByRole('textbox', { name: 'serviceOrders.orderTitle' });
    fireEvent.focus(title);
    fireEvent.change(title, { target: { value: 'Погребение ребёнка' } });

    state.orders = [];
    rerender(<ServiceOrderPage />);

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Погребение ребёнка');
    expect(screen.getByText('1. Opening original')).toBeVisible();
    expect(screen.getByText('2. Prayer original')).toBeVisible();
  });

  /**
   * A NAME SAVED IS NOT EVERY NAME TYPED.
   *
   * Type again while the first save is still travelling: the first one's success used to clear
   * the draft holding the second name, and if the rite then disappeared there was nothing left
   * to show him.
   */
  it('keeps a newer name when an older save is published', () => {
    const view = render(<ServiceOrderPage />);
    fireEvent.click(screen.getByRole('button', { name: 'serviceOrders.edit' }));
    const field = screen.getByRole('textbox', { name: 'serviceOrders.orderTitle' });
    fireEvent.change(field, { target: { value: 'Погребение ребёнка' } });
    fireEvent.blur(field);
    fireEvent.change(field, { target: { value: 'Погребение младенца' } });

    state.orders = [{ ...order([step('s1', 'Opening original')]), title: 'Погребение ребёнка' }];
    view.rerender(<ServiceOrderPage />);
    expect(field).toHaveValue('Погребение младенца');
  });

  it('shows the references as they stood in the field', () => {
    const { rerender } = render(<ServiceOrderPage />);
    fireEvent.click(screen.getByRole('button', { name: 'serviceOrders.edit' }));

    const refs = screen.getAllByRole('textbox', { name: 'serviceOrders.refs' })[0];
    fireEvent.change(refs, { target: { value: 'Ин. 11:25, ' } });

    state.orders = [];
    rerender(<ServiceOrderPage />);

    expect(screen.getByText('Ин. 11:25,')).toBeInTheDocument();
  });
});

describe('One service following the engine row', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
    state.orders = [order([step('s1', 'Перед началом')])];
    state.loading = false;
    state.isOnline = true;
    state.orderPresence = undefined;
  });
  const remoteEdit = () => { state.orders = [{ ...order([step('s1', 'Written on the phone')]), title: 'Renamed on the phone' }]; };

  it('follows the row when nothing is unsaved: the engine row already is the server copy', () => {
    const { rerender } = render(<ServiceOrderPage />);
    remoteEdit();
    rerender(<ServiceOrderPage />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Renamed on the phone');
    expect(screen.getByText('Written on the phone')).toBeInTheDocument();
  });

  it('holds the row back while a title is being typed, so the field and its sitting survive a rename elsewhere', () => {
    const { rerender } = render(<ServiceOrderPage />);
    fireEvent.click(screen.getByRole('button', { name: 'serviceOrders.edit' }));
    const title = screen.getByRole('textbox', { name: 'serviceOrders.orderTitle' });
    fireEvent.focus(title);
    fireEvent.change(title, { target: { value: 'Typed here' } });
    remoteEdit();
    rerender(<ServiceOrderPage />);
    // A new sitting would remount the field with the phone's title and drop what was typed.
    expect(screen.getByRole('textbox', { name: 'serviceOrders.orderTitle' })).toHaveValue('Typed here');
    fireEvent.blur(screen.getByRole('textbox', { name: 'serviceOrders.orderTitle' }));
    // The rename is judged in the sitting that saw the old title, so it can be refused.
    expect(mockStageInput).toHaveBeenCalledWith(expect.objectContaining({ field: 'orderTitle', before: 'Погребение', value: 'Typed here' }));
    expect(mockFlushInputs).toHaveBeenCalledWith({ field: 'orderTitle' });
  });
});


jest.mock('@/utils/bibleText', () => ({ ...jest.requireActual('@/utils/bibleText'), fetchBookText: jest.fn().mockResolvedValue({ id: 'Ruth', chapters: [['First verse', 'Second verse']] }) }));

describe('References in the words of a service', () => {
  it.each(['title', 'summary', 'step-title', 'step-body'])('opens the verse from %s in the existing window without saving or leaving', async (field) => {
    jest.clearAllMocks();
    const first = step('ref-step', 'Read this', 'Read this');
    const service = order([first]);
    if (field === 'title') service.title = 'Read Ruth 1:2';
    if (field === 'summary') service.summary = 'Read Ruth 1:2';
    if (field === 'step-title') first.title = 'Read Ruth 1:2';
    if (field === 'step-body') first.body = 'Read Ruth 1:2';
    state.orders = [service]; state.loading = false; state.isOnline = true; state.orderPresence = undefined;
    render(<ServiceOrderPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Ruth 1:2' }));
    expect(await screen.findByRole('dialog', { name: 'Ruth.1:2' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'bible.sheet.openInBible' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(mockUpdateSteps).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });
});


describe('Verse reading from a retained service', () => {
  it.each(['confirmed-absent', 'unreachable'])('opens the kept words when the document is %s', async (kind) => {
    jest.clearAllMocks();
    state.loading = false; state.isOnline = true; state.orderPresence = undefined;
    state.orders = [order([step('ref-step', 'Read Ruth 1:1', 'Read Ruth 1:2')])];
    if (kind === 'confirmed-absent') state.orderPresence = () => ({ kind: 'absent', source: 'server', snapshot: {
      resource: { collection: 'serviceOrders', id: 'order-1' }, value: null,
      metadata: { protocol: 1, generation: 'g', revision: 2, deleted: true },
    } });
    const view = render(<ServiceOrderPage />);
    if (kind === 'unreachable') {
      fireEvent.click(screen.getByRole('button', { name: 'serviceOrders.edit' }));
      fireEvent.change(screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })[0], { target: { value: 'Draft Ruth 1:2' } });
      state.orders = [];
      view.rerender(<ServiceOrderPage />);
    }
    fireEvent.click(screen.getByRole('button', { name: 'Ruth 1:2' }));
    expect(await screen.findByRole('dialog', { name: 'Ruth.1:2' })).toBeVisible();
    const leave = screen.queryByRole('button', { name: 'bible.sheet.openInBible' });
    // Queued words can be projected into a retained copy after the local editing mirror resets.
    expect(leave).not.toBeInTheDocument();
    expect(mockPush).not.toHaveBeenCalled();
  });
});


it('reads an ambiguous reference in the language of the retained local words', async () => {
  jest.clearAllMocks();
  state.loading = false; state.isOnline = true; state.orderPresence = undefined;
  const service = order([step('language-step', 'Как быть мудрым', 'Вы были призваны слышать мудрые слова')]);
  service.title = 'Как быть мудрым'; service.summary = 'Слышать и быть верным';
  state.orders = [service];
  const view = render(<ServiceOrderPage />);
  fireEvent.click(screen.getByRole('button', { name: 'serviceOrders.edit' }));
  fireEvent.change(screen.getAllByRole('textbox', { name: 'serviceOrders.stepWords' })[0], { target: { value: 'Ісус є світло, Його любові і вірності. Прочитайте 1Цар 3:9.' } });
  state.orderPresence = () => ({ kind: 'absent', source: 'server', snapshot: {
    resource: { collection: 'serviceOrders', id: 'order-1' }, value: null,
    metadata: { protocol: 1, generation: 'g', revision: 2, deleted: true },
  } });
  view.rerender(<ServiceOrderPage />);
  fireEvent.click(screen.getByRole('button', { name: '1Цар 3:9' }));
  await waitFor(() => expect(fetchBookText).toHaveBeenCalledWith('1 Kings', expect.any(String), expect.objectContaining({ fetchFn: expect.any(Function) })));
  expect(mockPush).not.toHaveBeenCalled();
});
