import { contrastRatio, edgeAgainst, getContrastColor, hexToRgb, markAgainst, normalizedHex, tintedSurface } from '@utils/color';

describe('Color Utilities', () => {
  describe('getContrastColor', () => {
    test('returns white for dark colors', () => {
      expect(getContrastColor('#000000')).toBe('#fff');
      expect(getContrastColor('#333333')).toBe('#fff');
      expect(getContrastColor('#123456')).toBe('#fff');
      expect(getContrastColor('#0000ff')).toBe('#fff');
    });

    test('returns black for light colors', () => {
      expect(getContrastColor('#ffffff')).toBe('#000');
      expect(getContrastColor('#eeeeee')).toBe('#000');
      expect(getContrastColor('#ffff00')).toBe('#000');
      expect(getContrastColor('#00ff00')).toBe('#000');
    });

    test('handles invalid input gracefully', () => {
      // The function returns white for invalid input
      expect(getContrastColor('')).toBe('#fff');
      expect(getContrastColor('invalid')).toBe('#fff');
      expect(getContrastColor('#12')).toBe('#fff');
      expect(getContrastColor('#1234')).toBe('#fff');
      expect(getContrastColor('#zzzzzz')).toBe('#fff');
    });

    test('handles edge cases properly', () => {
      // Mid grays should choose the higher-contrast color (black)
      expect(getContrastColor('#808080')).toBe('#000');
      expect(getContrastColor('#888888')).toBe('#000');
    });
    
    test('handles 3-character hex colors', () => {
      // Test 3-character hex colors are expanded correctly
      expect(getContrastColor('#000')).toBe('#fff'); // #000 -> #000000 (dark)
      expect(getContrastColor('#fff')).toBe('#000'); // #fff -> #ffffff (light)
      expect(getContrastColor('#f00')).toBe('#000'); // #f00 -> #ff0000 (red)
      expect(getContrastColor('#0f0')).toBe('#000'); // #0f0 -> #00ff00 (green)
    });

    test('handles 6-character hex without hash and uppercase', () => {
      expect(getContrastColor('FFFFFF')).toBe('#000');
      expect(getContrastColor('000000')).toBe('#fff');
      expect(getContrastColor('#ABCDEF')).toBe('#000');
    });
  });
}); 

describe('a user-picked colour drawn as a mark', () => {
  const OWNER_COLOURS = ['#fefb41', '#F59E0B', '#6B7280', '#8B5CF6', '#26DE81', '#D63031', '#10B981', '#A3CB38', '#EF4444'];

  test.each(OWNER_COLOURS)('%s stands 3:1 on white and on a dark tile', colour => {
    for (const surface of ['#ffffff', '#1f2937']) {
      expect(contrastRatio(markAgainst(colour, surface)!, surface)).toBeGreaterThanOrEqual(3);
    }
  });

  // Colours typed by hand whose fractional mix passed 3:1 and whose rounded hex did not (Codex, 2026-12-02).
  test.each([['#8a6', '#ffffff'], ['#749', '#1f2937']])('%s on its selected tile over %s stands 3:1 as the hex it is drawn in', (colour, tile) => {
    const surface = tintedSurface(tile, colour, 0.2)!;
    expect(contrastRatio(markAgainst(colour, surface)!, surface)).toBeGreaterThanOrEqual(3);
  });

  test('a colour that already stands out comes back as it is; a bright one darkens in its own hue', () => {
    expect(markAgainst('#8B5CF6', '#ffffff')).toBe('#8b5cf6');
    const yellow = hexToRgb(markAgainst('#fefb41', '#ffffff'))!;
    expect(yellow.r).toBeGreaterThan(yellow.b);
    expect(markAgainst('teal', '#ffffff')).toBeNull();
  });

  test('a fill that melts into its surface gets an edge, dark on light and light on dark; one that stands out gets none', () => {
    const dark = 'inset 0 0 0 1px rgba(17, 24, 39, 0.25)', light = 'inset 0 0 0 1px rgba(255, 255, 255, 0.35)';
    expect(edgeAgainst('#FEFB41', '#ffffff')).toBe(dark);
    expect(edgeAgainst('transparent', '#ffffff')).toBe(dark);
    expect(edgeAgainst('#1f2937', '#1f2937')).toBe(light);
    expect(edgeAgainst('#2F3542', '#1f2937')).toBe(light);
    expect(edgeAgainst('#8B5CF6', '#ffffff')).toBeUndefined();
    expect(edgeAgainst('#FEFB41', '#1f2937')).toBeUndefined();
  });

  test('a hex typed by hand is normalised to #rrggbb; anything else is not a hex', () => {
    expect(normalizedHex('FF0000')).toBe('#ff0000');
    expect(normalizedHex(' #f00 ')).toBe('#ff0000');
    expect(normalizedHex('transparent')).toBeNull();
  });

  test('a tinted surface is the opaque colour the tint makes of it', () => {
    expect(tintedSurface('#ffffff', '#000000', 0.5)).toBe('#808080');
    expect(tintedSurface('#ffffff', 'teal', 0.5)).toBeUndefined();
  });
});
