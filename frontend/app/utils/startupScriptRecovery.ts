import { COOKIE_LANG_KEY, DEFAULT_LANGUAGE } from '@locales/constants';
import en from '@locales/en/translation.json';
import ru from '@locales/ru/translation.json';
import uk from '@locales/uk/translation.json';

type Labels = Record<string, { title: string; retry: string }>;

/** Runs in the initial HTML even when the React bundle itself did not arrive.
 * Never reload automatically or take over a running editor's error handling. */
function watchStartup(labels: Labels, cookieKey: string, fallback: string) {
  let timer: number | undefined;
  let dismiss: (() => void) | undefined;
  const editorPresent = () => document.querySelector('input:not([type="hidden"]), textarea, [contenteditable]');

  function showRetry() {
    const screen = document.querySelector<HTMLElement>('[data-startup-spinner]');
    const spinner = screen?.querySelector<HTMLElement>('[data-startup-indicator]');
    const notice = screen?.querySelector<HTMLElement>('[data-startup-retry]');
    const heading = notice?.querySelector('p');
    const button = notice?.querySelector('button');
    if (!spinner || !notice || !heading || !button || editorPresent()) return;
    let language = fallback;
    try {
      const stored = document.cookie.split(';').map(item => item.trim()).find(item => item.startsWith(cookieKey + '='));
      const key = stored?.slice(cookieKey.length + 1);
      if (key && Object.prototype.hasOwnProperty.call(labels, key)) language = key;
    } catch { /* Storage can be unavailable before the first render. */ }
    notice.lang = language;
    heading.textContent = labels[language].title;
    button.textContent = labels[language].retry;
    button.onclick = () => {
      if (notice.isConnected && !editorPresent()) location.reload();
    };
    spinner.hidden = true;
    notice.hidden = false;
    dismiss = () => {
      button.onclick = null;
      notice.hidden = true;
      spinner.hidden = false;
    };
  }

  function failed(event: Event) {
    const script = event.target;
    if (!(script instanceof HTMLScriptElement) || !script.src) return;
    const url = new URL(script.src, location.origin);
    if (url.origin !== location.origin || !/^\/_next\/static\/chunks\/.+\.js$/.test(url.pathname)) return;
    stopWatching();
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', schedule, { once: true });
    else schedule();
  }

  function schedule() {
    timer = window.setTimeout(showRetry, 1000);
  }

  function stopWatching() {
    window.removeEventListener('error', failed, true);
  }

  window.addEventListener('error', failed, true);
  window.addEventListener('load', stopWatching, { once: true });
  window.addEventListener('mph:application-ready', () => {
    stopWatching();
    document.removeEventListener('DOMContentLoaded', schedule);
    window.clearTimeout(timer);
    dismiss?.();
  }, { once: true });
}

const words = ({ pageError: { title, retry } }: { pageError: Labels[string] }) => ({ title, retry });
const labels = { en: words(en), ru: words(ru), uk: words(uk) };
const args = [labels, COOKIE_LANG_KEY, DEFAULT_LANGUAGE].map(value => JSON.stringify(value).replace(/</g, '\\u003c'));
export const STARTUP_SCRIPT_RECOVERY = `(${watchStartup.toString()})(${args.join(',')});`;
