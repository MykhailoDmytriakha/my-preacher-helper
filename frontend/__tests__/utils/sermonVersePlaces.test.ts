import { sermonVersePlaces } from '@/utils/sermonVersePlaces';

const read = (text: string) => sermonVersePlaces(text, { locale: 'ru', written: 'ru' });

describe('a sermon verse field read as its places', () => {
  it('reads one place and the words after it, without the colon and quotes', () => {
    expect(read('Рим 12:18: "Если возможно с вашей стороны, будьте в мире со всеми людьми."')).toEqual({
      lead: '',
      places: [{ reference: 'Рим 12:18', words: 'Если возможно с вашей стороны, будьте в мире со всеми людьми.' }],
    });
  });

  it('reads two places on their own lines, each with its own words', () => {
    const parts = read('Евр 9:27: "И как человекам положено однажды умереть, а потом суд,";\n1Кор 15:53: "Ибо тленному сему надлежит облечься в нетление"');
    expect(parts.places.map((place) => place.reference)).toEqual(['Евр 9:27', '1Кор 15:53']);
    expect(parts.places[1].words).toBe('Ибо тленному сему надлежит облечься в нетление');
  });

  it('keeps a list typed as one place together', () => {
    const parts = read('Притч. 1:23; 3:11–12: "Обратитесь к обличению моему"');
    expect(parts.places).toHaveLength(1);
    expect(parts.places[0].reference).toBe('Притч. 1:23; 3:11–12');
  });

  it('gives a field that names no place back as its words', () => {
    expect(read('Притча о горчичном зерне. Возрастание духовного человека')).toEqual({
      lead: 'Притча о горчичном зерне. Возрастание духовного человека',
      places: [],
    });
  });
});
