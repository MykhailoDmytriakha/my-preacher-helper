import { forgetSearch, rememberSearch, rememberWords, resetSearchHistoryForTests, restoreSearchHistory, clearSearchHistory, useSearchHistory } from '@/components/bible/searchHistoryStore';
import { act, renderHook } from '@testing-library/react';

import type { FoundWordsSearch } from '@/components/bible/search/foundInBible';

const verse = '1 Corinthians 16:12';
const offered = [{ term: 'аполлоса', shown: 'Аполлоса', verse }, { term: 'удобно', shown: 'удобно', verse }, { term: 'брата', shown: 'брата', verse }];
const words = (...terms: string[]): FoundWordsSearch => ({ terms, offered, close: [] });
const history = () => renderHook(() => useSearchHistory()).result.current;

beforeEach(() => {
  window.localStorage.clear();
  resetSearchHistoryForTests();
});

describe('words of a verse in the search history', () => {
  it('are kept as printed, with the verse, and are another search than the same letters typed', () => {
    act(() => { rememberSearch('Аполлоса удобно', 'rst', true, 1); rememberWords(words('аполлоса', 'удобно'), 'rst', undefined, 2); });
    expect(history()).toEqual([{ line: 'Аполлоса удобно', bible: 'rst', at: 2, asWords: true, words: words('аполлоса', 'удобно') }, { line: 'Аполлоса удобно', bible: 'rst', at: 1, asWords: true }]);
  });

  it('searched again they go to the top, once, in whatever order they were pressed; of another verse they are another search', () => {
    const elsewhere = { ...words('аполлоса'), offered: [{ ...offered[0], verse: 'Titus 3:13' }] };
    act(() => { rememberWords(words('аполлоса', 'удобно'), 'rst', undefined, 1); rememberWords(elsewhere, 'rst', undefined, 2); rememberWords(words('удобно', 'аполлоса'), 'rst', undefined, 3); });
    expect(history().map((entry) => [entry.line, entry.at])).toEqual([['удобно Аполлоса', 3], ['Аполлоса', 2]]);
  });

  it('a word added in the list goes on with that search; another search stays', () => {
    act(() => { rememberWords(words('брата'), 'rst', undefined, 1); rememberWords(words('аполлоса'), 'rst', undefined, 2); rememberWords(words('аполлоса', 'удобно'), 'rst', words('аполлоса'), 3); });
    expect(history().map((entry) => entry.line)).toEqual(['Аполлоса удобно', 'брата']);
  });

  it('are taken out, and come back with the history cleared', () => {
    act(() => { rememberWords(words('аполлоса'), 'rst', undefined, 1); rememberWords(words('удобно'), 'rst', undefined, 2); });
    const [latest] = history();
    act(() => forgetSearch(latest));
    expect(history().map((entry) => entry.line)).toEqual(['Аполлоса']);
    let before: ReturnType<typeof clearSearchHistory> = [];
    act(() => { before = clearSearchHistory(); });
    act(() => restoreSearchHistory(before));
    expect(history()[0].words?.terms).toEqual(['аполлоса']);
  });

  it('a spoiled record of words is dropped, the others stay', () => {
    window.localStorage.setItem('bible:search-history', JSON.stringify({ entries: [{ line: 'x', bible: 'rst', at: 2, words: { terms: ['x'], offered: [], close: [] } }, { line: 'хлеб', bible: 'rst', at: 1 }] }));
    resetSearchHistoryForTests();
    expect(history().map((entry) => entry.line)).toEqual(['хлеб']);
  });
});
