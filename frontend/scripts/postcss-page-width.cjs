/**
 * A WIDTH QUERY ANSWERS FOR THE PAGE, NOT FOR THE WINDOW (app/utils/pageWidth.ts).
 *
 * With the Bible beside it a page owns only a part of the window, while `@media (min-width: …)` — every `sm:`, `md:`,
 * `lg:` — still measures the window: a 500 px page would keep its three desktop columns. So each rule of such a query
 * also asks the root whether the page is narrower than that step: `data-page-under` names the steps it is under.
 * The app's bar spans the whole window and is exempt (`data-whole-window`).
 *
 * `max-lg:` (Tailwind writes it `not all and (min-width: …)`) is true of a narrow window or of a narrow page: its rules are
 * written once more for the page alone.
 *
 * The question is inside `:where()`, so no rule's weight changes, and without the attribute every rule applies as before.
 * A step the page does not know (add it to `app/utils/pageWidthSteps.json`) or a hand-written `max-width` stops the build:
 * it would silently go on measuring the window.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Next loads a PostCSS plugin with require()
const steps = require('../app/utils/pageWidthSteps.json');

const LEGACY_PSEUDO_ELEMENT = /^:(?:before|after|first-line|first-letter)(?![\w-])/;

/** Where a selector's pseudo-element starts, or its end: the question belongs to the element itself. */
function elementEnd(selector) {
  let depth = 0;
  for (let at = 0; at < selector.length; at += 1) {
    const char = selector[at];
    if (char === '\\') { at += 1; continue; }
    if (char === '(' || char === '[') depth += 1;
    else if (char === ')' || char === ']') depth -= 1;
    else if (depth === 0 && char === ':' && (selector[at + 1] === ':' || LEGACY_PSEUDO_ELEMENT.test(selector.slice(at)))) return at;
  }
  return selector.length;
}

const onElement = (selector, question) => {
  const end = elementEnd(selector);
  return `${selector.slice(0, end)}${question}${selector.slice(end)}`;
};
const pageReaches = step => `:where(:root:not([data-page-under~="${step}"]) *,[data-whole-window] *)`;
const pageUnder = step => `:where([data-page-under~="${step}"] *):not(:where([data-whole-window] *))`;

const ask = (container, question) => container.walkRules((rule) => {
  rule.selectors = rule.selectors.map(selector => onElement(selector, question));
});

const plugin = () => ({
  postcssPlugin: 'page-width',
  // After Tailwind has written its utilities.
  OnceExit(root) {
    // A sheet of a screen the Bible never stands beside says so and is left alone.
    if (root.some(node => node.type === 'comment' && node.text.startsWith('page-width: window'))) return;
    // An arbitrary variant (`[@media(min-width:1024px)]:`) has no space after the name, and PostCSS takes it all for the name.
    root.walkAtRules(/^media/, (media) => {
      const query = `${media.name.slice('media'.length)}${media.raws.afterName ?? ''}${media.params}`.trim();
      const widths = [...query.matchAll(/\((min|max)-width:\s*([\d.]+(?:px|rem))\)/g)];
      if (!/width/.test(query)) return;
      const step = widths[0]?.[2];
      if (widths.length !== 1 || widths[0][1] === 'max') throw media.error(`"${query}" would measure the window; use one min-width step (scripts/postcss-page-width.cjs)`);
      if (!steps.includes(step)) throw media.error(`add the width step ${step} to app/utils/pageWidthSteps.json (scripts/postcss-page-width.cjs)`);
      if (!/^not all and \(min-width/.test(query)) {
        ask(media, pageReaches(step));
        return;
      }
      const narrowPage = media.clone();
      ask(narrowPage, pageUnder(step));
      media.after(narrowPage.nodes);
    });
  },
});
plugin.postcss = true;

module.exports = plugin;
