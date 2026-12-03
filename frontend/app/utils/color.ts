const toLinearChannel = (value: number) => {
  const srgb = value / 255;
  return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
};

/** `#rrggbb` or `#rgb` (the hash optional) as channels; anything else is null. */
export const hexToRgb = (color: string | undefined | null): Rgb | null => {
  if (!color) return null;
  const cleaned = color.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{3}$|^[0-9a-fA-F]{6}$/.test(cleaned)) return null;
  const normalized = cleaned.length === 3
    ? cleaned.split('').map((c) => c + c).join('')
    : cleaned;
  const r = parseInt(normalized.slice(0, 2), 16);
  const g = parseInt(normalized.slice(2, 4), 16);
  const b = parseInt(normalized.slice(4, 6), 16);
  return { r, g, b };
};

type Rgb = { r: number; g: number; b: number };
const toHex = ({ r, g, b }: Rgb) => `#${[r, g, b].map(channel => Math.round(channel).toString(16).padStart(2, '0')).join('')}`;
const luminanceOf = ({ r, g, b }: Rgb) => 0.2126 * toLinearChannel(r) + 0.7152 * toLinearChannel(g) + 0.0722 * toLinearChannel(b);
const mix = (from: Rgb, to: Rgb, share: number): Rgb =>
  ({ r: from.r + (to.r - from.r) * share, g: from.g + (to.g - from.g) * share, b: from.b + (to.b - from.b) * share });
const ratioOf = (left: Rgb, right: Rgb) => {
  const [light, dark] = [luminanceOf(left), luminanceOf(right)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
};
const BLACK: Rgb = { r: 0, g: 0, b: 0 };
const WHITE: Rgb = { r: 255, g: 255, b: 255 };

/** A hex colour as CSS draws it, `#rrggbb` — `FF0000` or ` #f00 ` typed by hand become `#ff0000`; null for anything else. */
export const normalizedHex = (color: string | undefined | null): string | null => {
  const rgb = hexToRgb(color);
  return rgb ? toHex(rgb) : null;
};

/** WCAG relative luminance, 0 (black) to 1 (white); null for a colour that is not a hex. */
export const relativeLuminance = (color: string | undefined | null): number | null => {
  const rgb = hexToRgb(color);
  return rgb ? luminanceOf(rgb) : null;
};

export const getContrastColor = (bgColor: string): string => {
  const luminance = relativeLuminance(bgColor);
  if (luminance === null) return '#fff';

  const contrastWithWhite = (1.05) / (luminance + 0.05);
  const contrastWithBlack = (luminance + 0.05) / 0.05;

  return contrastWithBlack >= contrastWithWhite ? '#000' : '#fff';
};


/** WCAG contrast ratio of two hex colours, 1 to 21; null when either is not a hex colour. */
export const contrastRatio = (left: string, right: string): number | null => {
  const a = hexToRgb(left), b = hexToRgb(right);
  return a && b ? ratioOf(a, b) : null;
};

/** What a surface becomes with the colour's tint laid over it, as an opaque hex: drawn as the tile's fill and read as the background of its mark. */
export const tintedSurface = (surface: string, color: string, alpha: number): string | undefined => {
  const under = hexToRgb(surface), over = hexToRgb(color);
  return under && over ? toHex(mix(under, over, alpha)) : undefined;
};

/**
 * The colour moved toward black on a light surface, or toward white on a dark one, by as little as it takes to stand
 * `ratio`:1 against that surface — 3:1 is WCAG's floor for a mark that shows state (1.4.11). A yellow series still
 * borders its tile in its own hue on white, a grey one still shows on a dark tile; a colour that already stands out
 * comes back as it is (as hex). Null when either is not a hex colour.
 */
export const markAgainst = (color: string, surface: string, ratio = 3): string | null => {
  const rgb = hexToRgb(color), under = hexToRgb(surface);
  if (!rgb || !under) return null;
  const toward = luminanceOf(under) > 0.5 ? BLACK : WHITE;
  for (let step = 0; step <= 20; step++) {
    // Judged as it will be drawn: the rounded hex, not the fractional mix (#8a6 on its tint fell to 2.985:1 when rounded).
    const candidate = toHex(mix(rgb, toward, step / 20));
    if (ratioOf(hexToRgb(candidate)!, under) >= ratio) return candidate;
  }
  return toHex(toward);
};

/**
 * A thin inner edge for a filled mark that would melt into its surface — a yellow swatch on a white tile, a near-black
 * one on a dark tile, or a value that is not a hex colour at all: dark on a light surface, light on a dark one.
 */
export const edgeAgainst = (color: string, surface: string): string | undefined => {
  const under = hexToRgb(surface);
  if (!under) return undefined;
  const ratio = contrastRatio(color, surface);
  if (ratio !== null && ratio >= 1.6) return undefined;
  return luminanceOf(under) > 0.5 ? 'inset 0 0 0 1px rgba(17, 24, 39, 0.25)' : 'inset 0 0 0 1px rgba(255, 255, 255, 0.35)';
};
