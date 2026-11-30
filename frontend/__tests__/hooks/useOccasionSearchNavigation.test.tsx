import { act, renderHook } from '@testing-library/react';

import { useOccasionSearchNavigation } from '@/hooks/useOccasionSearchNavigation';

const INDEX = '/care/word';
const phrase = 'похороны aubrey';

let mockOwner = 'owner';
jest.mock('@/hooks/useResolvedUid', () => ({
  useResolvedUid: () => ({ uid: mockOwner, isAuthLoading: false }),
}));

beforeEach(() => { mockOwner = 'owner'; history.replaceState({ otherOwner: 'carried' }, '', INDEX); });
afterEach(() => { history.replaceState(null, '', '/'); });

it('keeps the complete search for a return without publishing it in the address', async () => {
  const opening = renderHook(() => useOccasionSearchNavigation());
  act(() => opening.result.current.typeSearch(phrase));
  act(() => opening.result.current.togglePick('bereaved'));
  await act(async () => { await opening.result.current.beforeLeave(); });
  expect(opening.result.current.search.value).toBe(phrase);
  expect(new URLSearchParams(location.search).get('t')).toBe('bereaved');
  expect(new URLSearchParams(location.search).get('q')).toBeNull();
  expect(history.state.otherOwner).toBe('carried');

  opening.unmount();
  const revisited = renderHook(() => useOccasionSearchNavigation());
  expect(revisited.result.current.search.value).toBe(phrase);
  expect(revisited.result.current.picked).toEqual(['bereaved']);
});

it('clears an old address whose raw text has no account ownership', async () => {
  history.replaceState({ otherOwner: 'carried' }, '', INDEX + '?q=' + encodeURIComponent(phrase) + '&t=bereaved#topic');
  const opening = renderHook(() => useOccasionSearchNavigation());
  await act(async () => { await opening.result.current.beforeLeave(); });
  expect(opening.result.current.search.value).toBe('');
  expect(location.search).toBe('?t=bereaved');
  expect(location.hash).toBe('#topic');
  expect(history.state.otherOwner).toBe('carried');

  opening.unmount();
  expect(renderHook(() => useOccasionSearchNavigation()).result.current.search.value).toBe('');
});

it('abandons a delayed write when Back moves to another history entry', async () => {
  const opening = renderHook(() => useOccasionSearchNavigation());
  act(() => opening.result.current.typeSearch(phrase));
  const delayed = opening.result.current.beforeLeave();
  history.pushState({ navigationVisitData: { occasionSearch: { entryId: 'earlier-entry', owner: mockOwner, typed: 'earlier search' } } }, '', INDEX + '?t=earlier');
  act(() => window.dispatchEvent(new PopStateEvent('popstate')));
  await delayed;
  expect(opening.result.current.search.value).toBe('earlier search');
  expect(opening.result.current.picked).toEqual(['earlier']);
  expect(history.state.navigationVisitData.occasionSearch.typed).toBe('earlier search');
});

it('restores search text only for the same signed-in account', async () => {
  const opening = renderHook(() => useOccasionSearchNavigation());
  act(() => opening.result.current.typeSearch(phrase));
  await act(async () => { await opening.result.current.beforeLeave(); });
  mockOwner = 'second';
  opening.rerender();
  expect(opening.result.current.search.value).toBe('');
  expect(new URLSearchParams(location.search).has('q')).toBe(false);
});

it('returns to the same pending search with immediate Back and Forward', () => {
  const opening = renderHook(() => useOccasionSearchNavigation());
  const indexEntry = history.state;
  act(() => opening.result.current.typeSearch(phrase));
  act(() => opening.result.current.togglePick('bereaved'));

  history.replaceState({}, '', '/care');
  act(() => window.dispatchEvent(new PopStateEvent('popstate')));
  history.replaceState(indexEntry, '', INDEX);
  act(() => window.dispatchEvent(new PopStateEvent('popstate')));

  expect(opening.result.current.search.value).toBe(phrase);
  expect(opening.result.current.picked).toEqual(['bereaved']);
  expect(location.search).toBe('?t=bereaved');
});

it('writes only history state for typing when the address stays the same', async () => {
  const opening = renderHook(() => useOccasionSearchNavigation());
  const replace = jest.spyOn(history, 'replaceState');
  try {
    act(() => opening.result.current.typeSearch(phrase));
    await act(async () => { await opening.result.current.beforeLeave(); });
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace.mock.calls[0]).toHaveLength(2);
  } finally { replace.mockRestore(); }
});

it('can save the active visit after a one-time history write refusal', async () => {
  const replace = jest.spyOn(history, 'replaceState').mockImplementationOnce(() => {
    throw new DOMException('History writes are temporarily limited', 'SecurityError');
  });
  try {
    const opening = renderHook(() => useOccasionSearchNavigation());
    act(() => opening.result.current.typeSearch(phrase));
    await act(async () => { await opening.result.current.beforeLeave(); });
    expect(history.state.navigationVisitData.occasionSearch).toMatchObject({ owner: mockOwner, typed: phrase });
  } finally { replace.mockRestore(); }
});

it('restores the selected topics when a background route refresh resets the URL', async () => {
  const opening = renderHook(() => useOccasionSearchNavigation());
  act(() => opening.result.current.typeSearch(phrase));
  act(() => opening.result.current.togglePick('bereaved'));
  await act(async () => { await opening.result.current.beforeLeave(); });
  history.replaceState(history.state, '', INDEX);
  opening.unmount();
  const revisited = renderHook(() => useOccasionSearchNavigation());
  expect(revisited.result.current.search.value).toBe(phrase);
  expect(revisited.result.current.picked).toEqual(['bereaved']);
  expect(location.search).toBe('?t=bereaved');
});
