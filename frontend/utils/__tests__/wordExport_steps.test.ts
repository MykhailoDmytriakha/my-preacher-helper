import { Paragraph } from 'docx'

import { parseMarkdownToParagraphs } from '../wordExport'

jest.mock('docx', () => ({
  Document: jest.fn(), Paragraph: jest.fn(), TextRun: jest.fn(), ColumnBreak: jest.fn(), PageBreak: jest.fn(),
  HeadingLevel: { HEADING_1: 'Heading1', HEADING_2: 'Heading2', HEADING_3: 'Heading3' },
  AlignmentType: { CENTER: 'center', JUSTIFIED: 'justified', LEFT: 'left' },
  BorderStyle: { SINGLE: 'single' }, ShadingType: { SOLID: 'solid' }, WidthType: { PERCENTAGE: 'percentage', DXA: 'dxa' },
  Packer: { toBuffer: jest.fn() }, Table: jest.fn(), TableRow: jest.fn(), TableCell: jest.fn(),
}))

/*
 * A plan step from a note is a numbered list item with its verse, its quote and its thoughts indented under it
 * (`utils/notePlanMarkdown.ts`). In Word the step's content sits under the number, where its bullets sit — not
 * level with the number (owner, 2026-11-21: «место описания идёт без отступа, структуру сбивает»).
 */
it('indents a step\'s verse, quote and thoughts under its number', () => {
  parseMarkdownToParagraphs([
    '1. **Иосиф и Мария** — хотел тайно отпустить',
    '   *Мф. 1:19–20: «хотел тайно отпустить Её»*',
    '   > «была других мыслей» — Климент Римский',
    '   - Бог открыл Иосифу то, что знала Мария',
    '**Вывод:** Бог не оставил их.',
  ].join('\n\n'))
  // The number hangs at the body's edge; the step's verse and quote stand where its name begins, its bullet's marker too
  // (owner, 2026-12-20: a narrow column must not lose a third of its width to indents).
  const indents = jest.mocked(Paragraph).mock.calls.map(([options]) => (options as { indent?: { left?: number; hanging?: number } }).indent)
  expect(indents).toEqual([{ left: 400, hanging: 200 }, { left: 400 }, { left: 400 }, { left: 520, hanging: 120 }, undefined])
})

it('keeps an indented line of ordinary prose, outside any list, at the body indent', () => {
  jest.mocked(Paragraph).mockClear()
  parseMarkdownToParagraphs(['Обычный абзац', '  продолжение с отступом', '  > цитата с отступом'].join('\n\n'))
  const indents = jest.mocked(Paragraph).mock.calls.map(([options]) => (options as { indent?: { left?: number } }).indent?.left)
  expect(indents).toEqual([undefined, undefined, 200])
})

it('draws step 9 and step 10 the same way, and leaves a quote that is not inside the item at the body indent', () => {
  jest.mocked(Paragraph).mockClear()
  parseMarkdownToParagraphs([
    '9. **Девятый**', '   *Ин. 9:1: «стих»*', '   - мысль',
    '10. **Десятый**', '    *Ин. 10:1: «стих»*', '    - мысль',
    '  > цитата не из пункта',
  ].join('\n\n'))
  const indents = jest.mocked(Paragraph).mock.calls.map(([options]) => (options as { indent?: { left?: number } }).indent?.left)
  // «10.» is wider than «9.»: its name starts a little further in, and what belongs to it stands as under step 9.
  expect(indents).toEqual([400, 400, 520, 500, 400, 520, 200])
})

it('keeps a step\'s quote under the step after a table or a code block inside it', () => {
  jest.mocked(Paragraph).mockClear()
  parseMarkdownToParagraphs([
    '1. **Шаг**',
    '   > до таблицы',
    '   | Кому | Что |\n   | --- | --- |\n   | Братьям | Ef 5:25 |',
    '   > после таблицы',
    '   ```\n   код\n   ```',
    '   > после кода',
  ].join('\n\n'))
  const quoteIndents = jest.mocked(Paragraph).mock.calls
    .map(([options]) => options as { indent?: { left?: number }; border?: unknown })
    .filter((options) => options.border)
    .map((options) => options.indent?.left)
  expect(quoteIndents).toEqual([400, 400, 400])
})

it('ends the list items at a code block written outside the list', () => {
  jest.mocked(Paragraph).mockClear()
  parseMarkdownToParagraphs('1. **Faith**\n\n   - Thought\n\n```\ncode\n```\n\n   > Separate quote')
  const quoteIndents = jest.mocked(Paragraph).mock.calls
    .map(([options]) => options as { indent?: { left?: number }; border?: unknown })
    .filter((options) => options.border)
    .map((options) => options.indent?.left)
  expect(quoteIndents).toEqual([200])
})

it('takes «- - -» for a rule, so a quote after it is outside the list', () => {
  jest.mocked(Paragraph).mockClear()
  parseMarkdownToParagraphs('1. **Faith**\n\n- - -\n\n  > Separate quote')
  const quoteIndents = jest.mocked(Paragraph).mock.calls
    .map(([options]) => options as { indent?: { left?: number }; border?: unknown; children?: unknown[] })
    .filter((options) => options.border && options.indent)
    .map((options) => options.indent?.left)
  expect(quoteIndents).toEqual([200])
})

it('parts the steps of a plan built on the text by half a line, and leaves every other list as it is', () => {
  const before = (markdown: string) => {
    jest.mocked(Paragraph).mockClear()
    parseMarkdownToParagraphs(markdown)
    return jest.mocked(Paragraph).mock.calls.map(([options]) => (options as { spacing?: { before?: number } }).spacing?.before)
  }
  // Owner, 2026-12-20: «нужно разделение между подпунктами» — the next step stands apart, nothing inside a step does.
  expect(before([
    '1. **Аполлос ждёт**', '   *1Кор 16:12: "…когда ему будет удобно."*', '   **Объяснение:** обещал прийти',
    '2. **Тимофей ищет**', '   *Флп 2:21: "…"*', '   **Аргументация:**\n   - верность',
  ].join('\n\n'))).toEqual([undefined, undefined, undefined, 120, undefined, undefined, undefined])
  // A plan made from a note names no parts; an ordinary list is an ordinary list.
  expect(before('1. **Иосиф** — суть\n\n   - мысль\n\n2. **Мария** — суть\n\n   - мысль')).toEqual([undefined, undefined, undefined, undefined])
  expect(before('1. первое\n2. второе')).toEqual([undefined, undefined])
})
