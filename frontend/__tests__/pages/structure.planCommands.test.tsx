import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { toast } from 'sonner';

import { PlanCommands } from '@/(pages)/(private)/sermons/[id]/structure/components/PlanCommands';

import { captureOutlinePlanChange, type OutlinePlanChange } from '@/utils/outlinePointRemoval';

import type { PlanTemplate, Sermon, SermonOutline } from '@/models/models';

/**
 * The commands of the whole plan on the structure page («⋯» in its toolbar): templates and «Очистить структуру».
 * They lived only in the plan editor window, where replacing and clearing took the locked points too and «Отменить»
 * returned the points empty (BUG-20261206-plan-editor-moves-locked-point, BUG-20261205-outline-undo-returns-point-without-thoughts).
 */
// The writer runs a command on the sermon as IT holds it — `live` — which may be a moment ahead of the board.
let live: Sermon;
const plans: SermonOutline[] = [];
const runOnLive = async (plan: (current: Sermon) => SermonOutline): Promise<OutlinePlanChange | undefined> => {
  const next = plan(live), change = captureOutlinePlanChange(live, next);
  if (!change.removed.length && !change.added.length) return undefined;
  plans.push(next);
  return change;
};
const writer = {
  changeOutlinePlan: jest.fn<Promise<OutlinePlanChange | undefined>, [(current: Sermon) => SermonOutline]>(),
  restoreOutlinePlanChange: jest.fn<Promise<boolean>, [OutlinePlanChange]>(),
};
jest.mock('@/components/sermon/structureWriter', () => ({ useStructureWriter: () => writer }));
const createTemplate = jest.fn<Promise<void>, [{ id: string; userId: string; name: string; structure: SermonOutline }]>();
let mockTemplates: PlanTemplate[] = [];
jest.mock('@/hooks/usePlanTemplates', () => ({
  usePlanTemplates: () => ({ templates: mockTemplates, loading: false, complete: true, checking: false, error: null, createTemplate }),
}));
const push = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, values?: Record<string, unknown>) => values && !('defaultValue' in values) ? `${key} ${JSON.stringify(values)}` : key }),
}));
jest.mock('sonner', () => ({
  toast: { success: jest.fn(() => 'offer'), error: jest.fn(), info: jest.fn(), dismiss: jest.fn() },
}));

const KEY = 'structure.planCommands.';
const template: PlanTemplate = { id: 'tpl', userId: 'owner', name: 'Three steps', createdAt: '', updatedAt: '', structure: {
  introduction: [{ id: 't-hook', text: 'Hook' }], main: [{ id: 't-text', text: 'Text' }], conclusion: [{ id: 't-call', text: 'Call' }] } };
const outline: SermonOutline = {
  introduction: [{ id: 'welcome', text: 'Welcome', note: 'A reminder' }],
  main: [{ id: 'law', text: 'Law' }, { id: 'grace', text: 'Grace' }],
  conclusion: [],
};
const thought = (id: string, outlinePointId: string, isLocked = false) => ({ id, text: id, tags: [], date: '2026-12-07', outlinePointId, isLocked });
// «law» holds only locked thoughts, so the point is locked.
const sermon = { id: 'sermon-1', userId: 'owner', title: 'Sermon', verse: '', date: '', outline,
  thoughts: [thought('w1', 'welcome'), thought('l1', 'law', true), thought('g1', 'grace'), thought('g2', 'grace')],
  structure: { introduction: ['w1'], main: ['l1', 'g1', 'g2'], conclusion: [], ambiguous: [] }, planText: { welcome: 'Opening words' } } as unknown as Sermon;
const bare = { ...sermon, outline: undefined, thoughts: [] } as unknown as Sermon;
const texts = (plan: SermonOutline) => [plan.introduction, plan.main, plan.conclusion].map(points => points.map(point => point.text));
const written = () => plans.map(texts);
const openMenu = () => fireEvent.click(screen.getByRole('button', { name: `${KEY}menu` }));
const choose = async (item: string) => { openMenu(); fireEvent.click(await screen.findByRole('menuitem', { name: `${KEY}${item}` })); };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const pickTemplate = async () => fireEvent.click(await screen.findByRole('button', { name: /Three steps/ }));
const offered = () => (toast.success as jest.Mock).mock.calls.at(-1) as [string, { action: { label: string; onClick: () => void } } | undefined];

beforeEach(() => {
  jest.clearAllMocks();
  mockTemplates = [template];
  plans.length = 0;
  live = sermon;
  writer.changeOutlinePlan.mockImplementation(runOnLive);
  writer.restoreOutlinePlanChange.mockResolvedValue(true);
  createTemplate.mockResolvedValue(undefined);
});

describe('the commands of the whole plan', () => {
  it('offers only what an empty plan can use: start from a template and the way to the templates', async () => {
    render(<PlanCommands sermon={bare} />);
    openMenu();
    expect((await screen.findAllByRole('menuitem')).map(item => item.textContent)).toEqual([`${KEY}startFromTemplate`, `${KEY}manageTemplates`]);
  });

  it('offers a plan that holds points: apply a template, save it as one, the templates, and — last — clearing', async () => {
    render(<PlanCommands sermon={sermon} />);
    openMenu();
    expect((await screen.findAllByRole('menuitem')).map(item => item.textContent))
      .toEqual([`${KEY}applyTemplate`, `${KEY}saveAsTemplate`, `${KEY}manageTemplates`, `${KEY}clear`]);
  });

  it('is off while the board is held', () => {
    render(<PlanCommands sermon={sermon} disabled />);
    expect(screen.getByRole('button', { name: `${KEY}menu` })).toBeDisabled();
  });

  it('leads to the templates in the settings', async () => {
    render(<PlanCommands sermon={sermon} />);
    await choose('manageTemplates');
    await waitFor(() => expect(push).toHaveBeenCalledWith('/settings/templates'));
  });
});

describe('a template', () => {
  it('goes into an empty plan at once, in one write, and can be taken back', async () => {
    live = bare;
    render(<PlanCommands sermon={bare} />);
    await choose('startFromTemplate');
    await pickTemplate();

    await waitFor(() => expect(writer.changeOutlinePlan).toHaveBeenCalledTimes(1));
    expect(written()).toEqual([[['Hook'], ['Text'], ['Call']]]);
    await waitFor(() => expect(offered()[0]).toBe(`${KEY}templateApplied {"name":"Three steps"}`));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await act(async () => { offered()[1]!.action.onClick(); });

    const change = writer.restoreOutlinePlanChange.mock.calls[0][0];
    expect(change.removed).toEqual([]);
    expect(change.added.map(point => point.text)).toEqual(['Hook', 'Text', 'Call']);
    await waitFor(() => expect(toast.success).toHaveBeenLastCalledWith(`${KEY}restored`));
  });

  it('asks before it touches a plan that holds points, and says what replacing would take', async () => {
    render(<PlanCommands sermon={sermon} />);
    await choose('applyTemplate');
    await pickTemplate();

    const question = await screen.findByRole('dialog', { name: `${KEY}applyTitle {"name":"Three steps"}` });
    // Two points would leave with three thoughts under them; the locked point stays.
    expect(within(question).getByText(`${KEY}applyReplaceCost {"points":2,"thoughts":3}`)).toBeInTheDocument();
    expect(within(question).getByText(`${KEY}lockedStay {"locked":1}`)).toBeInTheDocument();
    // «welcome» has plan text written under it: the question says that it leaves too.
    expect(within(question).getByText(`${KEY}writtenLeaves {"written":1}`)).toBeInTheDocument();
    expect(writer.changeOutlinePlan).not.toHaveBeenCalled();

    press('common.cancel');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(writer.changeOutlinePlan).not.toHaveBeenCalled();
  });

  it('replaces the plan around the locked point, and «Отменить» is given what the plan held', async () => {
    render(<PlanCommands sermon={sermon} />);
    await choose('applyTemplate');
    await pickTemplate();
    await screen.findByRole('dialog', { name: /applyTitle/ });
    press(`${KEY}replace`);

    await waitFor(() => expect(written()).toEqual([[['Hook'], ['Law', 'Text'], ['Call']]]));
    await waitFor(() => expect(offered()[1]?.action.label).toBe('structure.undo'));
    await act(async () => { offered()[1]!.action.onClick(); });
    const change = writer.restoreOutlinePlanChange.mock.calls[0][0];
    expect(change.removed.map(taken => [taken.point.id, taken.thoughts.map(link => link.id)])).toEqual([['welcome', ['w1']], ['grace', ['g1', 'g2']]]);
    expect(change.added.map(point => point.text)).toEqual(['Hook', 'Text', 'Call']);
  });

  it('is added after the points the plan holds, nothing leaving', async () => {
    render(<PlanCommands sermon={sermon} />);
    await choose('applyTemplate');
    await pickTemplate();
    await screen.findByRole('dialog', { name: /applyTitle/ });
    press(`${KEY}append`);

    await waitFor(() => expect(written()).toEqual([[['Welcome', 'Hook'], ['Law', 'Grace', 'Text'], ['Call']]]));
  });

  it('offers no replacing when every point is locked: there is nothing it could take', async () => {
    const pinned = { ...sermon, thoughts: sermon.thoughts.map(item => ({ ...item, isLocked: true })) } as Sermon;
    render(<PlanCommands sermon={pinned} />);
    await choose('applyTemplate');
    await pickTemplate();
    await screen.findByRole('dialog', { name: /applyTitle/ });
    expect(screen.queryByRole('button', { name: `${KEY}replace` })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${KEY}append` })).toBeInTheDocument();
  });

  it('says there are none yet', async () => {
    mockTemplates = [];
    render(<PlanCommands sermon={bare} />);
    await choose('startFromTemplate');
    expect(await screen.findByText(`${KEY}noTemplates`)).toBeInTheDocument();
  });
});

describe('«Очистить структуру»', () => {
  it('asks first with what leaves and what stays, and writes nothing on «Отмена»', async () => {
    render(<PlanCommands sermon={sermon} />);
    await choose('clear');

    const question = await screen.findByRole('dialog', { name: `${KEY}clearTitle` });
    const numbers = '{"points":"2","thoughts":"3","written":"1","locked":"1"}';
    expect(question).toHaveTextContent(`${KEY}clearCost ${numbers} ${KEY}writtenLeaves ${numbers} ${KEY}lockedStay ${numbers} ${KEY}undoAfter`);
    press('common.cancel');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(writer.changeOutlinePlan).not.toHaveBeenCalled();
  });

  it('clears the plan in one write, leaves the locked point, and can be taken back', async () => {
    render(<PlanCommands sermon={sermon} />);
    await choose('clear');
    await screen.findByRole('dialog', { name: `${KEY}clearTitle` });
    press(`${KEY}clearConfirm`);

    await waitFor(() => expect(written()).toEqual([[[], ['Law'], []]]));
    await waitFor(() => expect(offered()[0]).toBe(`${KEY}cleared`));
    await act(async () => { offered()[1]!.action.onClick(); });
    expect(writer.restoreOutlinePlanChange.mock.calls[0][0].removed.map(taken => taken.point.id)).toEqual(['welcome', 'grace']);
  });

  it('says there is nothing to clear when every point is locked', async () => {
    const pinned = { ...sermon, thoughts: sermon.thoughts.map(item => ({ ...item, isLocked: true })) } as Sermon;
    render(<PlanCommands sermon={pinned} />);
    await choose('clear');
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith(`${KEY}nothingToClear`));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('«Отменить» after a command of the whole plan', () => {
  const clearPlan = async () => {
    const page = render(<PlanCommands sermon={sermon} />);
    await choose('clear');
    await screen.findByRole('dialog', { name: `${KEY}clearTitle` });
    press(`${KEY}clearConfirm`);
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    return page;
  };

  it('says so when there is nothing left to take back', async () => {
    writer.restoreOutlinePlanChange.mockResolvedValue(false);
    await clearPlan();
    await act(async () => { offered()[1]!.action.onClick(); });
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith(`${KEY}nothingToRestore`));
    expect(toast.success).toHaveBeenCalledTimes(1);
  });

  it('says so when the way back cannot be written', async () => {
    writer.restoreOutlinePlanChange.mockRejectedValue(new Error('refused'));
    await clearPlan();
    await act(async () => { offered()[1]!.action.onClick(); });
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('errors.saveOutlineError'));
  });

  it('leaves the screen with the board', async () => {
    const page = await clearPlan();
    page.unmount();
    expect(toast.dismiss).toHaveBeenCalledWith('offer');
  });

  it('is not offered for a command that could not be written', async () => {
    writer.changeOutlinePlan.mockRejectedValue(new Error('refused'));
    render(<PlanCommands sermon={sermon} />);
    await choose('clear');
    await screen.findByRole('dialog', { name: `${KEY}clearTitle` });
    press(`${KEY}clearConfirm`);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('errors.saveOutlineError'));
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe('a command runs on the sermon as it is when written, not as the question saw it', () => {
  const ask = async () => {
    const page = render(<PlanCommands sermon={sermon} />);
    await choose('clear');
    await screen.findByRole('dialog', { name: `${KEY}clearTitle` });
    return page;
  };

  it('takes only the points the question named: one added since stays', async () => {
    await ask();
    live = { ...sermon, outline: { ...outline, conclusion: [{ id: 'late', text: 'Late' }] } } as Sermon;
    press(`${KEY}clearConfirm`);
    await waitFor(() => expect(written()).toEqual([[[], ['Law'], ['Late']]]));
  });

  it('leaves a point that was locked since, and says that the command did less than it asked for', async () => {
    await ask();
    live = { ...sermon, thoughts: sermon.thoughts.map(item => item.outlinePointId === 'grace' ? { ...item, isLocked: true } : item) } as Sermon;
    press(`${KEY}clearConfirm`);
    await waitFor(() => expect(written()).toEqual([[[], ['Law', 'Grace'], []]]));
    await waitFor(() => expect(offered()[0]).toBe(`${KEY}cleared. ${KEY}partly`));
  });

  it('holds «Отменить» to the same rules: not under a held board, and not while another write of the plan runs', async () => {
    const page = await ask();
    press(`${KEY}clearConfirm`);
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    const undo = offered()[1]!.action.onClick;

    page.rerender(<PlanCommands sermon={sermon} disabled />);
    await act(async () => { undo(); });
    expect(toast.info).toHaveBeenCalledWith(`${KEY}boardHeld`);
    expect(writer.restoreOutlinePlanChange).not.toHaveBeenCalled();

    page.rerender(<PlanCommands sermon={sermon} />);
    let finish!: (restored: boolean) => void;
    writer.restoreOutlinePlanChange.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    await act(async () => { undo(); });
    await act(async () => { undo(); });
    expect(writer.restoreOutlinePlanChange).toHaveBeenCalledTimes(1);
    await act(async () => { finish(true); });
    await waitFor(() => expect(screen.getByRole('button', { name: `${KEY}menu` })).toBeEnabled());
  });

  it('says that nothing changed when nothing the question named is left to take', async () => {
    await ask();
    live = { ...sermon, outline: { introduction: [], main: [outline.main[0]], conclusion: [] } } as Sermon;
    press(`${KEY}clearConfirm`);
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith(`${KEY}unchanged`));
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('does not run under a board that got held while the question stood open', async () => {
    const page = await ask();
    page.rerender(<PlanCommands sermon={sermon} disabled />);
    press(`${KEY}clearConfirm`);
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith(`${KEY}boardHeld`));
    expect(writer.changeOutlinePlan).not.toHaveBeenCalled();
  });

  it('runs one command at a time: the menu is off until the first is written', async () => {
    let finish!: (change: OutlinePlanChange | undefined) => void;
    writer.changeOutlinePlan.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    await ask();
    press(`${KEY}clearConfirm`);
    await waitFor(() => expect(screen.getByRole('button', { name: `${KEY}menu` })).toBeDisabled());
    await act(async () => { finish(undefined); });
    await waitFor(() => expect(screen.getByRole('button', { name: `${KEY}menu` })).toBeEnabled());
    expect(writer.changeOutlinePlan).toHaveBeenCalledTimes(1);
  });

  it('offers nothing once the board is left, though the write settles later', async () => {
    let finish!: (change: OutlinePlanChange | undefined) => void;
    writer.changeOutlinePlan.mockImplementation(plan => new Promise(resolve => { finish = () => resolve(runOnLive(plan)); }));
    const page = await ask();
    press(`${KEY}clearConfirm`);
    await waitFor(() => expect(writer.changeOutlinePlan).toHaveBeenCalledTimes(1));
    page.unmount();
    await act(async () => { finish(undefined); });
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('goes back to the list when the chosen template is deleted while its question stands open', async () => {
    const page = render(<PlanCommands sermon={sermon} />);
    await choose('applyTemplate');
    await pickTemplate();
    await screen.findByRole('dialog', { name: /applyTitle/ });
    mockTemplates = [];
    page.rerender(<PlanCommands sermon={sermon} />);
    expect(await screen.findByText(`${KEY}noTemplates`)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: `${KEY}append` })).not.toBeInTheDocument();
    expect(writer.changeOutlinePlan).not.toHaveBeenCalled();
  });
});

describe('«Сохранить как шаблон»', () => {
  it('saves the titles of the plan under the typed name, without the reminders, and closes', async () => {
    render(<PlanCommands sermon={sermon} />);
    await choose('saveAsTemplate');
    const name = await screen.findByRole('textbox', { name: `${KEY}templateName` });
    expect(screen.getByRole('button', { name: 'common.save' })).toBeDisabled();
    fireEvent.change(name, { target: { value: '  My plan ' } });
    press('common.save');

    await waitFor(() => expect(createTemplate).toHaveBeenCalledTimes(1));
    expect(createTemplate.mock.calls[0][0]).toEqual({ id: expect.any(String), userId: 'owner', name: 'My plan', structure: {
      introduction: [{ id: 'welcome', text: 'Welcome' }], main: [{ id: 'law', text: 'Law' }, { id: 'grace', text: 'Grace' }], conclusion: [] } });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(writer.changeOutlinePlan).not.toHaveBeenCalled();
  });

  it('does not take a name longer than a name, and saves nothing once the plan has emptied under the window', async () => {
    const page = render(<PlanCommands sermon={sermon} />);
    await choose('saveAsTemplate');
    const name = await screen.findByRole('textbox', { name: `${KEY}templateName` });
    expect(name).toHaveAttribute('maxlength', '120');
    fireEvent.change(name, { target: { value: 'My plan' } });
    page.rerender(<PlanCommands sermon={bare} />);
    expect(screen.getByRole('button', { name: 'common.save' })).toBeDisabled();
    fireEvent.submit(name.closest('form')!);
    expect(createTemplate).not.toHaveBeenCalled();
  });

  it('keeps the window and the name when the template cannot be saved', async () => {
    createTemplate.mockRejectedValue(new Error('refused'));
    render(<PlanCommands sermon={sermon} />);
    await choose('saveAsTemplate');
    fireEvent.change(await screen.findByRole('textbox', { name: `${KEY}templateName` }), { target: { value: 'My plan' } });
    press('common.save');

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('planTemplates.createError'));
    expect(screen.getByRole('textbox', { name: `${KEY}templateName` })).toHaveValue('My plan');
  });
});

/*
 * The keyboard around the questions of these commands. Proven on the plan editor window until it left
 * (2026-12-07); the questions now open from the «⋯» menu of the page. (The window's own drop-down — its fit on a
 * narrow screen, its closing on an outside press — left with it: the page's menu is the shared `ActionsMenu`.)
 */
describe('the keyboard in a question of the whole-plan commands', () => {
  const controls = (dialog: HTMLElement) => [...dialog.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), a[href]')];
  const openQuestion = async (command: 'clear' | 'applyTemplate' | 'saveAsTemplate') => {
    screen.getByRole('button', { name: `${KEY}menu` }).focus();
    await choose(command);
    if (command === 'applyTemplate') await pickTemplate();
    if (command === 'saveAsTemplate') fireEvent.change(await screen.findByRole('textbox', { name: `${KEY}templateName` }), { target: { value: 'New template name' } });
    return (await screen.findAllByRole('dialog')).at(-1)!;
  };

  it.each(['clear', 'applyTemplate', 'saveAsTemplate'] as const)('stays inside «%s», and Escape closes it, writes nothing and hands the focus back to the page', async command => {
    render(<PlanCommands sermon={sermon} />);
    const dialog = await openQuestion(command);
    const [first, last] = [controls(dialog)[0], controls(dialog).at(-1)!];

    first.focus();
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(last).toHaveFocus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(first).toHaveFocus();
    fireEvent.keyDown(first, { key: 'Escape' });

    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    // The focus is on a control of the page that still exists — the «⋯» button the command was opened from.
    expect(screen.getByRole('button', { name: `${KEY}menu` })).toHaveFocus();
    expect(writer.changeOutlinePlan).not.toHaveBeenCalled();
    expect(createTemplate).not.toHaveBeenCalled();
  });

  it('puts the menu away on a press outside it, and opens it again as it was', async () => {
    render(<PlanCommands sermon={sermon} />);
    openMenu();
    expect(await screen.findByRole('menuitem', { name: `${KEY}clear` })).toBeVisible();

    await act(async () => {
      fireEvent.pointerDown(document.body);
      fireEvent.mouseDown(document.body);
      fireEvent.pointerUp(document.body);
      fireEvent.mouseUp(document.body);
      fireEvent.click(document.body);
    });
    await waitFor(() => expect(screen.queryByRole('menuitem', { name: `${KEY}clear` })).not.toBeInTheDocument());

    openMenu();
    expect(await screen.findByRole('menuitem', { name: `${KEY}saveAsTemplate` })).toBeVisible();
    expect(writer.changeOutlinePlan).not.toHaveBeenCalled();
  });
});
