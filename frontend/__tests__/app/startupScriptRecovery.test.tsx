import { PageSpinner } from '@/components/ui/PageSpinner';
import { STARTUP_SCRIPT_RECOVERY } from '@/utils/startupScriptRecovery';

const { renderToStaticMarkup } = jest.requireActual<typeof import('react-dom/server')>('react-dom/server.node');

// BUG-20261219-note-reload-spinner-after-drain. React itself can be in the missing file.
// Run exactly what the initial HTML delivers, without mounting a React tree.
function boot() {
  document.body.innerHTML = renderToStaticMarkup(<PageSpinner />);
  const reload = jest.fn();
  new Function('location', STARTUP_SCRIPT_RECOVERY)({ origin: location.origin, reload });
  return reload;
}

function fail(path = '/_next/static/chunks/runtime.js') {
  const script = document.createElement('script');
  script.src = path;
  document.head.append(script);
  script.dispatchEvent(new Event('error'));
  script.remove();
}

const finish = () => window.dispatchEvent(new Event('mph:application-ready'));
const button = () => document.querySelector('button')!;

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => {
  finish();
  document.body.replaceChildren();
  document.cookie = 'lang=; max-age=0; path=/';
  jest.useRealTimers();
});

it.each([['en', 'Try again'], ['ru', 'Попробовать ещё раз'], ['uk', 'Спробувати ще раз']])(
  'offers an explicit same-page retry for an interrupted initial script in %s', (language, label) => {
    document.cookie = 'lang=' + language + '; path=/';
    const reload = boot();
    fail();
    fail();
    window.dispatchEvent(new Event('load'));
    jest.advanceTimersByTime(2000);
    expect(button()).toBeVisible();
    expect(button()).toHaveTextContent(label);
    expect(document.querySelector('[data-testid="loading-spinner"]')).not.toBeVisible();
    expect(reload).not.toHaveBeenCalled();
    button().click();
    expect(reload).toHaveBeenCalledTimes(1);
  },
);

it('leaves an ordinary slow start and unrelated failed assets alone', () => {
  boot();
  fail('https://example.org/_next/static/chunks/lib.js');
  fail('/assets/extra.js');
  fail('/_next/static/chunks/style.css');
  window.dispatchEvent(new Event('load'));
  fail();
  jest.advanceTimersByTime(10000);
  expect(document.querySelector('[data-testid="loading-spinner"]')).toBeVisible();
  expect(button()).not.toBeVisible();
});

it('hands recovery back to the application if it starts late', () => {
  const reload = boot();
  fail();
  jest.advanceTimersByTime(2000);
  const retry = button();
  expect(retry).toBeVisible();
  finish();
  expect(retry).not.toBeVisible();
  retry.click();
  expect(reload).not.toHaveBeenCalled();
});

it('does not offer a reload on a working editor or after startup', () => {
  boot();
  document.body.append(document.createElement('textarea'));
  fail();
  jest.advanceTimersByTime(2000);
  expect(button()).not.toBeVisible();
  finish();
  document.querySelector('textarea')!.remove();
  fail();
  jest.advanceTimersByTime(2000);
  expect(button()).not.toBeVisible();
});

it('protects a field that appeared between the notice and the click', () => {
  const reload = boot();
  fail();
  jest.advanceTimersByTime(2000);
  expect(button()).toBeVisible();
  document.body.append(document.createElement('textarea'));
  button().click();
  expect(reload).not.toHaveBeenCalled();
});
