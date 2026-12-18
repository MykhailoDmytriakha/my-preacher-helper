/** @jest-environment node */
import fs from 'fs';
import path from 'path';

import ts from 'typescript';

const frontend = path.resolve(__dirname, '../../..');
const stylesheet = fs.readFileSync(path.join(frontend, 'app/components/ui/HoverActions.module.css'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '');

/**
 * The shared rule for an item's own edit and delete (`.howto/show-actions-on-hover.md`). Jest cannot compute CSS, so these
 * pin the text of the one file every screen relies on; the visible result is checked in a browser with a mouse and with touch.
 */
describe('HoverActions.module.css: the one rule for an item\'s edit and delete', () => {
  // BUG-20261217-hover-actions-hidden-on-hybrid-touch: a touch laptop's main pointer is its mouse, and a finger there saw no
  // actions (headless Chrome with its pointers, 17.12). An iPad keeps a coarse main pointer even with a trackpad.
  it('hides only where every pointer can point — a computer\'s mouse or trackpad; any touch screen keeps them in sight', () => {
    const blocks = [...stylesheet.matchAll(/@media\s*([^{]+)\{([\s\S]*)\}/g)];
    expect(blocks).toHaveLength(1);
    expect(blocks[0][1].replace(/\s+/g, ' ').trim()).toBe('(hover: hover) and (pointer: fine) and (not (any-pointer: coarse))');
    expect(stylesheet.replace(blocks[0][0], '').trim()).toBe('');
  });

  it('hides an item\'s actions unless the item is hovered or focus is inside the actions', () => {
    expect(stylesheet).toMatch(/:where\(\.row:not\(:hover\) \.actions:not\(:focus-within\)\)/);
  });

  it('hides by opacity alone, so the place stays reserved and the layout does not jump', () => {
    const declarations = [...stylesheet.matchAll(/\{([^}]*)\}\s*\}?/g)].map(match => match[1]).join(';');
    expect(declarations).toMatch(/opacity:\s*0/);
    expect(declarations).not.toMatch(/display\s*:|visibility\s*:|width\s*:|height\s*:|position\s*:|margin|padding/);
  });

  it('gives a hidden action no pointer input', () => {
    expect(stylesheet).toMatch(/pointer-events:\s*none/);
  });

  it('has zero specificity, so a screen can keep a narrow width\'s controls in sight with a utility', () => {
    expect(stylesheet).toMatch(/:where\(/);
    expect(stylesheet).not.toMatch(/(^|[\s,{])\.(row|actions)\s*[{,]/);
  });

  it('exports no class but row and actions', () => {
    const classes = new Set([...stylesheet.matchAll(/\.([A-Za-z_][\w-]*)/g)].map(match => match[1]));
    expect([...classes].sort()).toEqual(['actions', 'row']);
  });
});

/**
 * A hand-written reveal (`opacity-0` with `group-hover:opacity-100` in one class string) has no media guard, so it hides the
 * control on an iPad, where nothing hovers. A new item action must use the shared module; the owner's rule of 2026-11-26.
 */
/** The hand-written reveals that remain, each with its reason; none is an item's edit or delete. */
const ALLOWED_BARE_REVEALS: Record<string, string> = {
  'components/settings/TagList.tsx': 'the colour pencil is a decoration over a swatch that is itself pressable; delete uses the shared module',
  'components/audio/StepByStepWizard.tsx': 'a decorative mark inside a card that is itself pressable (BUG-20261126 border case, the owner decides)',
  'components/bible/analysis/AnalysisParts.tsx': 'marks and labels of an analysis line, not an item',
  'components/sermon/ClassicThoughtsPanel.tsx': 'a tooltip bubble',
};

describe('no new hand-written hover reveal', () => {
  function sources(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return entry.name === '__tests__' || entry.name === 'node_modules' ? [] : sources(full);
      return /\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name) ? [full] : [];
    });
  }

  it('finds the idiom only in the listed files', () => {
    const root = path.join(frontend, 'app');
    const found = sources(root).filter(file => {
      const text = fs.readFileSync(file, 'utf8');
      const file2 = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
      let hit = false;
      const visit = (node: ts.Node) => {
        if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
          const value = node.text;
          if (/(^|[\s'"`])opacity-0(\s|$)/.test(value) && /group-hover(\/[\w-]+)?:(opacity-100|visible)|group-focus(-within)?(\/[\w-]+)?:opacity-100/.test(value)) hit = true;
        }
        ts.forEachChild(node, visit);
      };
      visit(file2);
      return hit;
    }).map(file => path.relative(root, file).split(path.sep).join('/'));
    expect(found.filter(file => !(file in ALLOWED_BARE_REVEALS))).toEqual([]);
    expect(Object.keys(ALLOWED_BARE_REVEALS).filter(file => !found.includes(file))).toEqual([]);
  });
});
