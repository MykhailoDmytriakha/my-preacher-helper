import { render, screen } from '@testing-library/react';

import PlanMissingParts from '@/(pages)/(private)/sermons/[id]/plan/PlanMissingParts';
import PlanMarkdown from '@/components/plan/PlanMarkdown';
import { PlanPartColors } from '@/components/plan/PlanPartNames';
import { contrastRatio, getContrastColor } from '@/utils/color';
import { PLAN_PART_COLORS } from '@/utils/themeColors';
import ru from '@locales/ru/translation.json';

const mockTags = jest.fn();
jest.mock('@/hooks/useTags', () => ({ useTags: () => ({ customTags: mockTags() }) }));
jest.unmock('react-markdown');

const plan = '*Откр 2:4: "…ты оставил первую любовь твою."*\n\n**Пример:** сердце замерзает, и это не Пример: просто слово\n\n- **Применение:** выбрать\n\n**Важно** помнить';
const t = (key: string, options?: Record<string, unknown>) => {
  const text = key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], ru) as string;
  return text.replace('{{parts}}', String(options?.parts ?? ''));
};

beforeEach(() => mockTags.mockReturnValue([{ id: '1', name: 'Примеры', color: '#d97706' }, { id: '2', name: 'Личное', color: '#000000' }]));

describe('the names of a plan\'s parts', () => {
  it('wear the colour of his own tag, or the app\'s where he has none, on a screen of the plan', () => {
    render(<PlanPartColors ownerId="u"><PlanMarkdown markdown={plan} /></PlanPartColors>);
    const example = screen.getByText('Пример:');
    expect(example.tagName).toBe('STRONG');
    expect(example.style.getPropertyValue('--plan-part')).toBe('#d97706');
    expect(example.style.getPropertyValue('--plan-part-ink')).toBe(getContrastColor('#d97706'));
    expect(screen.getByText('Применение:').style.getPropertyValue('--plan-part')).toBe(PLAN_PART_COLORS.application);
    // Any other bold word is only bold, and the same word inside a sentence is a word.
    expect(screen.getByText('Важно').getAttribute('style')).toBeNull();
    expect(document.querySelectorAll('[data-plan-part]')).toHaveLength(2);
  });

  it('are plain bold words in a document', () => {
    render(<PlanMarkdown markdown={plan} />);
    expect(screen.getByText('Пример:').getAttribute('style')).toBeNull();
    expect(screen.getByText('Пример:').className).toBe('');
  });

  it('are readable in the app\'s own colours', () => {
    Object.values(PLAN_PART_COLORS).forEach((color) => expect(contrastRatio(color, getContrastColor(color))).toBeGreaterThanOrEqual(4.5));
  });
});

describe('the quiet line about a missing part', () => {
  const points = [{ id: 'a', text: 'A' }, { id: 'b', text: 'B', subPoints: [{ id: 'b1', text: 'B1', position: 1 }] }];

  it('stands beside a point of the main part and follows his typing, sub-points too', () => {
    const view = (b1: string) => <PlanMissingParts section="main" points={points} point={points[1]} contentByNodeId={{ b: '**Объяснение:** есть', b1 }} t={t} />;
    const { rerender } = render(view(''));
    expect(screen.getByText('примера нет · применения нет')).toBeInTheDocument();
    rerender(view('**Пример:** семя в тернии'));
    expect(screen.getByText('применения нет')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('speaks of a whole conclusion once, beside its last point, when every point has its text', () => {
    const view = (id: number, b: string) => render(<PlanMissingParts section="conclusion" points={points} point={points[id]} contentByNodeId={{ a: '**Повторение:** кратко', b }} t={t} />);
    expect(view(0, '**Применение:** позвонить').container).toBeEmptyDOMElement();
    expect(view(1, '').container).toBeEmptyDOMElement();
    view(1, '**Применение:** позвонить');
    expect(screen.getByText('В заключении: последнего текста нет')).toBeInTheDocument();
  });
});
