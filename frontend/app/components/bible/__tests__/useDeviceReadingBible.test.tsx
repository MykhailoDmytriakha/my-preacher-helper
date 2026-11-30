import { act, renderHook } from '@testing-library/react';

import { saveTranslation } from '../translation';
import { useDeviceReadingBible } from '../useDeviceReadingBible';

import type { AppLocale } from '@/utils/appLocale';

const key = 'bible:translation';

beforeEach(() => localStorage.removeItem(key));

afterEach(() => localStorage.removeItem(key));

it('follows the interface locale until this tab makes its own choice', () => {
  const view = renderHook(({ locale }: { locale: AppLocale }) => useDeviceReadingBible(locale), {
    initialProps: { locale: 'ru' },
  });
  expect(view.result.current).toBe('rst');

  view.rerender({ locale: 'uk' });
  expect(view.result.current).toBe('ubio');

  act(() => saveTranslation('kjv'));
  expect(view.result.current).toBe('kjv');
  view.rerender({ locale: 'ru' });
  expect(view.result.current).toBe('kjv');
});

it('reads a returning tab and keeps the new choice through unrelated renders', () => {
  localStorage.setItem(key, 'rst');
  const view = renderHook(({ locale }: { locale: AppLocale }) => useDeviceReadingBible(locale), {
    initialProps: { locale: 'ru' },
  });
  localStorage.setItem(key, 'kjv');
  act(() => { window.dispatchEvent(new StorageEvent('storage', { key, newValue: 'kjv' })); });
  view.rerender({ locale: 'uk' });
  expect(view.result.current).toBe('rst');

  act(() => { window.dispatchEvent(new Event('focus')); });
  expect(view.result.current).toBe('kjv');
  view.rerender({ locale: 'en' });
  expect(view.result.current).toBe('kjv');
});
