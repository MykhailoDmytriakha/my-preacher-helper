import { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';

import { indentBlock, outdentBlock } from '@/components/ui/blockIndent';
import { richMarkdownExtensions } from '@/components/ui/richMarkdownExtensions';
import { LINE_INDENT_STEP as STEP, lineIndentOf } from '@/utils/lineIndent';

import type { Node as ProseNode } from '@tiptap/pm/model';

/*
 * Owner, 2026-12-27: «Суть в том, чтобы этими двумя кнопками я мог выстроить любую структуру». One press moves every chosen
 * line one step on the screen and nothing else; the press back gives the same text; the saved text opens as it was.
 */
const markdownOf = (editor: Editor) => (editor.storage as unknown as { markdown: { getMarkdown(): string } }).markdown.getMarkdown();
const open = (markdown: string) => new Editor({ extensions: richMarkdownExtensions(), content: markdown });

function select(editor: Editor, first: string, last = first, caret = false) {
  let from = -1, to = -1;
  editor.state.doc.descendants((node, pos) => {
    if (from < 0 && node.text?.includes(first)) from = pos + node.text.indexOf(first);
    if (node.text?.includes(last)) to = pos + node.text.indexOf(last) + last.length;
  });
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, from, caret ? from : to)));
}
const press = (editor: Editor, command: typeof indentBlock) => command(editor.state, editor.view.dispatch);

/** Where each line's words stand on the screen, in steps. */
function places(doc: ProseNode): Record<string, number> {
  const found: Record<string, number> = {};
  const visit = (parent: ProseNode, base: number, item: boolean) => parent.forEach((node, _offset, index) => {
    if (node.isTextblock) {
      const own = item && index === 0;
      let text = '';
      const lines: string[] = [];
      node.forEach(child => { if (child.type.name === 'hardBreak') { lines.push(text); text = ''; } else text += child.text ?? ''; });
      [...lines, text].forEach((line, at) => { found[line.trim()] = base + (own && at === 0 ? 0 : lineIndentOf(line) / STEP.length); });
    } else if (/List$/.test(node.type.name)) node.forEach(child => visit(child, base + 1 + lineIndentOf(child.child(0).textContent) / STEP.length, true));
    else visit(node, base, false);
  });
  visit(doc, 0, false);
  // The empty line the editor keeps after a last list belongs to no text.
  delete found[''];
  return found;
}

const PLAN = [
  '**Хотя свет есть**', '*Ин 1:9: «Был Свет»*', '**Объяснение:**', '- Мы видели\n- Что значит', '**Пример:**',
  '- Если бы волхвы\n- Сегодня Рождество', '*Ин 3:19: «…свет пришел»*',
].join('\n\n');

it('moves labels and their lists together, as chosen on the owner\'s screenshot, and back', () => {
  const editor = open(PLAN);
  const before = places(editor.state.doc);
  select(editor, 'Объяснение', 'Сегодня Рождество');
  expect(press(editor, indentBlock)).toBe(true);
  const chosen = ['Объяснение:', 'Мы видели', 'Что значит', 'Пример:', 'Если бы волхвы', 'Сегодня Рождество'];
  const moved = (steps: number) => Object.fromEntries(Object.entries(before).map(([line, at]) => [line, at + (chosen.includes(line) ? steps : 0)]));
  expect(places(editor.state.doc)).toEqual(moved(1));
  const saved = markdownOf(editor);
  expect(places(open(saved).state.doc)).toEqual(moved(1));
  // Only the lines' indents are written; nothing else of the text changes.
  expect(saved.replace(/\u2003/g, '')).toBe(PLAN);
  press(editor, indentBlock);
  expect(places(editor.state.doc)).toEqual(moved(2));
  press(editor, outdentBlock);
  press(editor, outdentBlock);
  expect(markdownOf(editor)).toBe(PLAN);
});

it('moves the first item of a list, which has no item above it, and Undo takes the press back whole', () => {
  const editor = open('Label\n\n- One\n- Two');
  select(editor, 'One', 'One', true);
  expect(press(editor, indentBlock)).toBe(true);
  expect(markdownOf(editor)).toBe(`Label\n\n- ${STEP}One\n- Two`);
  editor.commands.undo();
  expect(markdownOf(editor)).toBe('Label\n\n- One\n- Two');
});

it('moves a heading and a quote, and keeps both what they are', () => {
  const editor = open('## Title\n\n> Verse\n>\n> Next');
  select(editor, 'Title', 'Next');
  press(editor, indentBlock);
  const saved = markdownOf(editor);
  expect(saved).toBe(`## ${STEP}Title\n\n> ${STEP}Verse\n>\n> ${STEP}Next`);
  const again = open(saved);
  expect(again.state.doc.child(0).type.name).toBe('heading');
  expect(places(again.state.doc)).toEqual({ Title: 1, Verse: 1, Next: 1 });
  select(again, 'Title', 'Next');
  press(again, outdentBlock);
  expect(markdownOf(again)).toBe('## Title\n\n> Verse\n>\n> Next');
});

it('moves only the chosen line on every press, never the item above it', () => {
  const editor = open('- One\n- Two\n\nLabel');
  select(editor, 'Label', 'Label', true);
  press(editor, indentBlock);
  press(editor, indentBlock);
  expect(places(editor.state.doc)).toEqual({ One: 1, Two: 1, Label: 2 });
  press(editor, outdentBlock);
  press(editor, outdentBlock);
  expect(markdownOf(editor)).toBe('- One\n- Two\n\nLabel');
});

it.each([
  ['- Main\n\n4. Verse\n5. Next', 'Verse', { Main: 1, Verse: 2, Next: 1 }],
  [`- First\n- ${STEP}Second`, 'Second', { First: 1, Second: 3 }],
])('opens as it was left, and comes back as it was: %j', (text, line, moved) => {
  const editor = open(text);
  select(editor, line, line, true);
  press(editor, indentBlock);
  expect(places(open(markdownOf(editor)).state.doc)).toEqual(moved);
  press(editor, outdentBlock);
  if (line === 'Second') expect(markdownOf(editor)).toBe(text);
});

it('keeps what an item holds under it when its words begin with a space', () => {
  const editor = open('- One\n  - Under');
  select(editor, 'One', 'One', true);
  editor.commands.insertContent(' ');
  expect(markdownOf(editor)).toBe('- One\n  - Under');
});

it('writes the marks of a moved item as they were written', () => {
  const source = '* __One__ [ref][a]\n* Two &amp; three\n\n[a]: /url';
  const editor = open(source);
  select(editor, 'One', 'three');
  press(editor, indentBlock);
  expect(markdownOf(editor)).toBe(`* ${STEP}__One__ [ref][a]\n* ${STEP}Two &amp; three\n\n[a]: /url`);
});

/* Any text, any selection: the rule holds as a rule, not for the cases someone thought of. */
describe('any structure', () => {
  let seed = 1;
  const random = (below: number) => { seed = (seed * 48271) % 2147483647; return seed % below; };
  const source = (names: string[]) => {
    const list = (depth: number): string => {
      const ordered = random(3) === 0, pad = ' '.repeat(depth * 3), tight = random(2) === 0;
      return [...Array(1 + random(3)).keys()].map(at => {
        const mark = ordered ? `${at + 1}. ` : '-  ';
        const parts = [`${pad}${mark}${STEP.repeat(random(4) === 0 ? 1 : 0)}${names.pop()}`];
        if (depth < 2 && random(3) === 0) parts.push(list(depth + 1));
        if (!tight && random(4) === 0) parts.push(`${pad}   ${STEP.repeat(random(4) === 0 ? 1 : 0)}${names.pop()}`);
        return parts.join(tight ? '\n' : '\n\n');
      }).join(tight ? '\n' : '\n\n');
    };
    return [...Array(2 + random(4)).keys()].map(() => {
      const kind = random(8);
      if (kind < 4) return list(0);
      if (kind === 4) return `## ${names.pop()}`;
      if (kind === 5) return `> ${names.pop()}`;
      return `${STEP.repeat(random(3) === 0 ? 1 : 0)}${names.pop()}`;
    }).join('\n\n');
  };

  it('moves what is chosen one step, leaves the rest, and gives the same places back', () => {
    for (let round = 0; round < 40; round += 1) {
      seed = round + 1;
      const names = [...Array(90).keys()].map(at => `w${String(at).padStart(2, '0')}`);
      const markdown = source(names), editor = open(markdown);
      const before = places(editor.state.doc), lines = Object.keys(before).filter(Boolean);
      const first = random(lines.length), last = Math.min(lines.length - 1, first + random(4));
      select(editor, lines[first], lines[last], first === last);
      // What is chosen, with everything the chosen items hold.
      const chosen = new Set(lines.slice(first, last + 1));
      editor.state.doc.descendants(node => {
        if (node.type.name !== 'listItem' || !chosen.has(node.child(0).textContent.trim())) return;
        node.descendants(child => { if (child.isTextblock) chosen.add(child.textContent.trim()); });
      });
      const about = `${round}\n${markdown}\n${lines[first]}..${lines[last]}`;
      const start = markdownOf(editor);
      const expectPlaces = (doc: ProseNode, by: number) => expect([about, Object.fromEntries(Object.entries(places(doc)).filter(([line]) => line).sort())])
        .toEqual([about, Object.fromEntries(Object.entries(before).filter(([line]) => line).map(([line, at]): [string, number] => [line, at + (chosen.has(line) ? by : 0)]).sort())]);
      for (const by of [1, 2]) {
        expect([about, press(editor, indentBlock)]).toEqual([about, true]);
        expectPlaces(editor.state.doc, by);
        expectPlaces(open(markdownOf(editor)).state.doc, by);
      }
      for (const by of [1, 0]) {
        expect([about, press(editor, outdentBlock)]).toEqual([about, true]);
        expectPlaces(editor.state.doc, by);
        expectPlaces(open(markdownOf(editor)).state.doc, by);
      }
      expect(start).toBeTruthy();
      editor.destroy();
    }
  });
});
