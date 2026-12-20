/**
 * Side space a drawn screen takes on ONE side of a text, read from the classes between the text and `root` (jsdom lays
 * nothing out), without the lines of the frames. It counts the rule of `app/utils/phoneWidth.ts`: below `sm` a text gives
 * away at most 32px a side, the shell's 16px among them. `sm` adds the classes a window from 640px up obeys. One-sided insets (`ml-4`, `pl-12`: an
 * indent, an icon's place) are not emptiness around a frame and are not counted; the same inset on BOTH sides is.
 */
export const PHONE_SIDE_LIMIT = 32;
/** The margin every private page stands in (`PrivateChrome`); a test draws a page without it. */
export const SHELL_SIDE = 16;

type Width = 'phone' | 'sm';

export function sideSpace(text: Element, width: Width = 'phone', root: Element | null = null): number {
  let space = 0;
  for (let node: Element | null = text; node && node !== root && node !== document.body; node = node.parentElement) {
    const classes = Array.from(node.classList);
    // A side this reader cannot read would take width unseen: name it instead.
    const unread = classes.filter(item => /^(sm:)?-?(p|px|m|mx)-/.test(item)
      && !/^(sm:)?-?(p|px|m|mx)-([\d.]+|auto)$/.test(item) && item !== 'px-[var(--point-lane-padding)]');
    if (unread.length) throw new Error(`side space not read: ${unread.join(' ')}`);
    // A class behind `sm:` wins over any class without it, and the side alone over all four.
    const value = (names: string[]) => (width === 'sm' ? ['sm:', ''] : ['']).flatMap(prefix => names.map(name => prefix + name))
      .map(name => classes.find(item => item.startsWith(name) && /^[\d.]+(rem\])?$/.test(item.slice(name.length)))?.slice(name.length))
      .find(found => found !== undefined);
    const lane = value(['[--point-lane-padding:']);
    space += lane ? parseFloat(lane) * 16 : Number(value(['px-', 'p-']) ?? 0) * 4;
    const ownMargin = value(['mx-', 'm-']);
    space += Math.min(Number(value(['pl-']) ?? 0), Number(value(['pr-']) ?? 0)) * 4;
    const outward = width === 'sm' && classes.includes('sm:mx-0') ? undefined : value(['-mx-', '-m-']);
    if (outward !== undefined && classes.includes('w-full')) throw new Error('a negative margin only shifts a `w-full` element');
    space += Number(outward === undefined ? ownMargin ?? 0 : -Number(outward)) * 4;
    if (classes.includes('fixed')) return space;
  }
  return space;
}

/** The same for a text on a private page: the shell's margin included. */
export const pageSideSpace = (text: Element, width: Width = 'phone', root: Element | null = null): number =>
  (width === 'sm' ? 24 : SHELL_SIDE) + sideSpace(text, width, root);
