import { readFileSync } from 'fs';
import { join, relative } from 'path';
import ts from 'typescript';

import { applicationFiles, applicationProgram } from './firestoreBoundary';

/**
 * A LINE CLAMP KEEPS THE BOX IT NEEDS.
 *
 * `line-clamp-N` cuts text at N lines only while the element keeps the `display: -webkit-box` the
 * class itself sets. Tailwind 3 writes the line-clamp rules before the display rules, so a display
 * class on the same element (`block`, `flex`, `inline`, …) wins whatever its place in the attribute,
 * and the text shows in full. On 2026-12-09 a whole verse grew a sermon card to 765 px this way
 * (BUG-20261209-line-clamp-lost-to-block), and three more lists carried the same pair.
 *
 * A display class loses only when it is written for every state and the clamp under a breakpoint or
 * state of its own (`block md:line-clamp-2`), or when the clamp alone is important (`!line-clamp-2`).
 * `hidden` shows nothing, so it is no threat. Classes reach the check as written text and through
 * named constants, whose literal types the TypeScript checker knows; the condition of `a ? b : c`
 * or `a && b` is not a class, and the two branches of one `a ? b : c` never meet.
 * Not seen: a class a component adds to the `className` it receives, and two `&&` pieces whose
 * conditions exclude each other (write those as one `a ? b : c`).
 */
const FRONTEND = join(__dirname, '..', '..');
const APP = join(FRONTEND, 'app');

const DISPLAY = new Set([
  'block', 'inline-block', 'inline', 'flex', 'inline-flex', 'table', 'inline-table', 'table-caption', 'table-cell',
  'table-column', 'table-column-group', 'table-footer-group', 'table-header-group', 'table-row-group', 'table-row',
  'flow-root', 'grid', 'inline-grid', 'contents', 'list-item',
]);
const CLAMP = /^line-clamp-(?:\d+|\[[^\]]+\])$/;
const COMPARISONS = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.LessThanToken, ts.SyntaxKind.GreaterThanToken,
  ts.SyntaxKind.LessThanEqualsToken, ts.SyntaxKind.GreaterThanEqualsToken, ts.SyntaxKind.InKeyword, ts.SyntaxKind.InstanceOfKeyword,
]);

/** One class as written: where it came from (`piece`, and which literal of a union type), its variant, `!`, utility. */
type Token = { piece: ts.Node; member: number; variant: string; important: boolean; utility: string };

/** Where the variants end: the last `:` outside square brackets (`md:[display:block]` → after `md:`). */
function variantEnd(word: string): number {
  let depth = 0;
  let end = -1;
  [...word].forEach((char, index) => {
    if (char === '[') depth += 1;
    else if (char === ']') depth -= 1;
    else if (char === ':' && depth === 0) end = index;
  });
  return end;
}

function tokensOf(piece: ts.Node, text: string, member = 0): Token[] {
  return text.split(/\s+/).filter(Boolean).map(word => {
    const at = variantEnd(word);
    const bare = word.slice(at + 1);
    const important = bare.startsWith('!');
    return { piece, member, variant: word.slice(0, at + 1), important, utility: important ? bare.slice(1) : bare };
  });
}

const isDisplay = (token: Token) => DISPLAY.has(token.utility) || token.utility.startsWith('[display:');
const isClamp = (token: Token) => CLAMP.test(token.utility);

/** Every class one expression can render, read from its literal text and from the literal types of what it names. */
function classesOf(root: ts.Node, checker?: ts.TypeChecker): Token[] {
  const found: Token[] = [];
  const named = (node: ts.Node): boolean => {
    if (!checker) return false;
    const type = checker.getTypeAtLocation(node);
    // `cond && 'block'` keeps its string; the `false`, `undefined` or `null` beside it renders nothing.
    const silent = ts.TypeFlags.BooleanLiteral | ts.TypeFlags.Undefined | ts.TypeFlags.Null;
    const members = (type.isUnion() ? type.types : [type]).filter(member => !(member.flags & silent));
    if (members.length === 0 || !members.every(member => member.isStringLiteral())) return false;
    members.forEach((member, index) => found.push(...tokensOf(node, (member as ts.StringLiteralType).value, index)));
    return true;
  };
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) found.push(...tokensOf(node, node.text));
    else if (ts.isTemplateExpression(node)) {
      found.push(...tokensOf(node.head, node.head.text));
      node.templateSpans.forEach(span => { visit(span.expression); found.push(...tokensOf(span.literal, span.literal.text)); });
    } else if (ts.isConditionalExpression(node)) { visit(node.whenTrue); visit(node.whenFalse); }
    else if (ts.isBinaryExpression(node)) {
      if (COMPARISONS.has(node.operatorToken.kind)) return;
      if (node.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken) visit(node.left);
      visit(node.right);
    } else if (ts.isPrefixUnaryExpression(node) || ts.isJsxAttribute(node)) return;
    else if (ts.isParenthesizedExpression(node) || ts.isJsxExpression(node) || ts.isAsExpression(node)) ts.forEachChild(node, visit);
    else if (!named(node)) ts.forEachChild(node, visit);
  };
  visit(root);
  return found;
}

/** Two classes are never rendered together when they sit in different branches of one `a ? b : c`. */
function exclusive(a: Token, b: Token): boolean {
  if (a.piece === b.piece) return a.member !== b.member;
  const pathOfA = new Map<ts.Node, ts.Node>();
  for (let child = a.piece, node = a.piece.parent; node; child = node, node = node.parent) pathOfA.set(node, child);
  for (let child = b.piece, node = b.piece.parent; node; child = node, node = node.parent) {
    const throughA = pathOfA.get(node);
    if (throughA !== undefined) return ts.isConditionalExpression(node) && throughA !== child;
  }
  return false;
}

function displayBeatsClamp(clamp: Token, display: Token): boolean {
  if (exclusive(clamp, display)) return false;
  if (clamp.important !== display.important) return display.important;
  return !(display.variant === '' && clamp.variant !== '');
}

/** `line:CLAMP+DISPLAY` for every class expression in the file where a display class overrides a clamp. */
function lostClamps(file: ts.SourceFile, checker?: ts.TypeChecker): string[] {
  const lost: string[] = [];
  const check = (root: ts.Node) => {
    const tokens = classesOf(root, checker);
    const clamps = tokens.filter(isClamp);
    const displays = tokens.filter(isDisplay);
    const kept = clamps.some(clamp => clamp.important && !displays.some(display => displayBeatsClamp(clamp, display)));
    for (const clamp of kept ? [] : clamps) {
      const winner = displays.find(display => displayBeatsClamp(clamp, display));
      if (winner) lost.push(`${file.getLineAndCharacterOfPosition(root.getStart()).line + 1}:${clamp.variant}${clamp.utility}+${winner.variant}${winner.important ? '!' : ''}${winner.utility}`);
    }
  };
  const visit = (node: ts.Node) => {
    if (ts.isJsxAttribute(node) && node.name.getText() === 'className') { if (node.initializer) check(node.initializer); return; }
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)) { check(node); return; }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return lost;
}

/** One in-memory source file with its own checker, for the cases below. */
function snippet(source: string): string[] {
  const name = '/snippet.tsx';
  const options: ts.CompilerOptions = { jsx: ts.JsxEmit.Preserve, noLib: true, types: [], strict: true };
  const host = ts.createCompilerHost(options);
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  host.getSourceFile = fileName => (fileName === name ? file : undefined);
  host.fileExists = fileName => fileName === name;
  host.readFile = fileName => (fileName === name ? source : undefined);
  const program = ts.createProgram([name], options, host);
  return lostClamps(program.getSourceFile(name)!, program.getTypeChecker());
}

describe('a line clamp keeps the box it needs', () => {
  it('finds no display class that overrides a line clamp in the application', () => {
    const files = applicationFiles(APP).filter(path => readFileSync(path, 'utf8').includes('line-clamp-'));
    const program = applicationProgram(FRONTEND, files);
    const checker = program.getTypeChecker();
    const offenders = files.flatMap(path => lostClamps(program.getSourceFile(path)!, checker).map(place => `${relative(FRONTEND, path)}:${place}`));
    expect(offenders).toEqual([]);
  });

  it('sees the pair in one string, across lines and across the pieces of one attribute', () => {
    expect(snippet('<span className="block line-clamp-2 text-xs" />')).toEqual(['1:line-clamp-2+block']);
    expect(snippet('declare const big: boolean;\n<span\n  className={`mt-1\n    line-clamp-5 ${big ? "text-lg" : "text-sm"}\n    flex`}\n/>')).toEqual(['3:line-clamp-5+flex']);
    expect(snippet('declare const open: boolean;\n<span className={`line-clamp-2 ${open && "inline"}`} />')).toEqual(['2:line-clamp-2+inline']);
    expect(snippet("const TITLE = 'line-clamp-1 grid';")).toEqual(['1:line-clamp-1+grid']);
  });

  it('sees the variants and forms Tailwind gives the same pair', () => {
    expect(snippet('<span className="line-clamp-2 md:block" />')).toEqual(['1:line-clamp-2+md:block']);
    expect(snippet('<span className="md:line-clamp-2 lg:block" />')).toEqual(['1:md:line-clamp-2+lg:block']);
    expect(snippet('<span className="md:line-clamp-2 dark:block" />')).toEqual(['1:md:line-clamp-2+dark:block']);
    expect(snippet('<span className="md:line-clamp-2 !block" />')).toEqual(['1:md:line-clamp-2+!block']);
    expect(snippet('<span className="line-clamp-2 [display:block]" />')).toEqual(['1:line-clamp-2+[display:block]']);
    expect(snippet('<span className="line-clamp-2 inline-table" />')).toEqual(['1:line-clamp-2+inline-table']);
    expect(snippet('<span className="line-clamp-[7] block" />')).toEqual(['1:line-clamp-[7]+block']);
    expect(snippet('<span className="line-clamp-2 md:[display:block]" />')).toEqual(['1:line-clamp-2+md:[display:block]']);
  });

  it('reads the classes a named constant brings', () => {
    expect(snippet("const BOX = 'block';\n<span className={`line-clamp-2 ${BOX}`} />")).toEqual(['2:line-clamp-2+block']);
    expect(snippet("const LOOK = { row: 'flex gap-2' } as const;\n<span className={`line-clamp-2 ${LOOK.row}`} />")).toEqual(['2:line-clamp-2+flex']);
    expect(snippet("const TONE = 'text-gray-600 dark:text-gray-300';\n<span className={`line-clamp-2 ${TONE}`} />")).toEqual([]);
    expect(snippet("declare const box: 'block' | 'line-clamp-2';\n<span className={box} />")).toEqual([]);
    expect(snippet("declare const open: boolean;\nconst EXTRA = open && 'inline-flex';\n<span className={`line-clamp-3 ${EXTRA}`} />")).toEqual(['3:line-clamp-3+inline-flex']);
  });

  it('stays silent where the clamp keeps its box', () => {
    expect(snippet('<p className="line-clamp-2 text-sm" />')).toEqual([]);
    expect(snippet('<p className="hidden sm:line-clamp-2" />')).toEqual([]);
    expect(snippet('<p className="block md:line-clamp-2" />')).toEqual([]);
    expect(snippet('<p className="line-clamp-2 hidden" />')).toEqual([]);
    expect(snippet('<p className="line-clamp-none block" />')).toEqual([]);
    expect(snippet('<p className="!line-clamp-2 block" />')).toEqual([]);
    expect(snippet('<p className="line-clamp-2 block !line-clamp-3" />')).toEqual([]);
    expect(snippet('declare const full: boolean;\n<p className={`text-xs ${full ? "block whitespace-pre-wrap" : "line-clamp-2"}`} />')).toEqual([]);
    expect(snippet("declare const mode: string;\n<p className={mode === 'block' ? 'line-clamp-2' : 'text-sm'} />")).toEqual([]);
    expect(snippet('<div className="flex"><p className="line-clamp-2" /></div>')).toEqual([]);
  });
});
