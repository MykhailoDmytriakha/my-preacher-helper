import { keepFieldInSight } from '@/components/bible/beside/fieldInSight';

let top = 0;
const scrolled = jest.fn();

beforeEach(() => {
  jest.useFakeTimers();
  scrolled.mockReset();
  document.body.innerHTML = '<textarea></textarea><button></button>';
  const field = document.querySelector('textarea') as HTMLTextAreaElement;
  field.getBoundingClientRect = () => ({ top, bottom: top + 40 }) as DOMRect;
  field.scrollIntoView = scrolled;
  field.focus();
  top = 300;
});
afterEach(() => {
  jest.runAllTimers();
  jest.useRealTimers();
});

describe('the field being typed in', () => {
  it('is brought back when the page’s new width took it off the screen', () => {
    keepFieldInSight(() => { top = 5000; });
    expect(scrolled).not.toHaveBeenCalled();
    jest.runAllTimers();
    expect(scrolled).toHaveBeenCalledTimes(1);
  });

  it('is remembered through a whole drag', () => {
    keepFieldInSight(() => { top = 5000; });
    keepFieldInSight(() => { top = 6000; });
    jest.runAllTimers();
    expect(scrolled).toHaveBeenCalledTimes(1);
  });

  it('is left alone while in sight, when it was out of sight before, and once the person went elsewhere', () => {
    keepFieldInSight(() => { top = 400; });
    jest.runAllTimers();
    top = 5000;
    keepFieldInSight(() => { top = 6000; });
    jest.runAllTimers();
    top = 300;
    keepFieldInSight(() => { top = 5000; });
    document.querySelector('button')?.focus();
    jest.runAllTimers();
    expect(scrolled).not.toHaveBeenCalled();
  });
});
