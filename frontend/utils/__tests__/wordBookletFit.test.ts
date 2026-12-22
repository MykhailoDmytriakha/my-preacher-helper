import { conclusionLeavesLeftColumn, estimateWordColumns } from '../wordBookletFit';

// The estimate decides where the booklet's front cover starts (owner, 2026-12-21); these keep its shape honest.
describe('estimateWordColumns', () => {
  const line = 'Мы говорили о том, что ревность — это не просто вдохновение, которое быстро проходит';

  it('counts nothing for an empty section', () => {
    expect(estimateWordColumns('')).toBe(0);
  });

  it('counts a short point as one ten-point line, and a longer one never as less', () => {
    expect(estimateWordColumns('- коротко')).toBeCloseTo((10 * 1.15) / 583.2, 5);
    expect(estimateWordColumns(`- ${line} ${line}`)).toBeGreaterThan(estimateWordColumns(`- ${line}`));
  });

  it('never makes a deeper line take less room', () => {
    const top = estimateWordColumns(Array(30).fill(`- ${line} ${line}`).join('\n'));
    const nested = estimateWordColumns(['1. Шаг', ...Array(30).fill(`   - ${line} ${line}`)].join('\n'));
    expect(nested).toBeGreaterThanOrEqual(top);
  });

  it('says a conclusion left the left column only past its full height with room for error', () => {
    const lines = (count: number) => Array.from({ length: count }, (_, index) => `- ${line} (${index})`).join('\n');
    expect(conclusionLeavesLeftColumn(lines(20))).toBe(false);
    expect(estimateWordColumns(lines(26))).toBeLessThan(1.1);
    expect(conclusionLeavesLeftColumn(lines(26))).toBe(false);
    expect(conclusionLeavesLeftColumn(lines(40))).toBe(true);
  });

  // Codex review, 2026-12-21: the dangerous error is an estimate that runs long — it drops the break and puts the
  // introduction on the back of the booklet.
  it('reads a paragraph of a verse as body text, not as a heading', () => {
    const verses = Array(26).fill('*Ps. 46:10: Be still, and know that I am God: I will be exalted.*').join('\n\n');
    expect(conclusionLeavesLeftColumn(verses)).toBe(false);
  });

  it('counts the words a link prints, not its address', () => {
    const address = `https://example.org/?ref=${'a'.repeat(520)}`;
    expect(estimateWordColumns(`- [Grace](${address})`)).toBeCloseTo(estimateWordColumns('- Grace'), 5);
    expect(estimateWordColumns(`<table><tr><td><a href="${address}">Grace</a></td></tr></table>`))
      .toBeLessThanOrEqual(estimateWordColumns('- Grace'));
  });

  it('keeps the break when the conclusion fills more than the whole cover', () => {
    const lines = Array.from({ length: 80 }, (_, index) => `- ${line} (${index})`).join('\n');
    expect(estimateWordColumns(lines)).toBeGreaterThan(2);
    expect(conclusionLeavesLeftColumn(lines)).toBe(false);
  });
});
