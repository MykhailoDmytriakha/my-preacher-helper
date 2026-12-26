import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';

import DatePickerField from '@/components/ui/DatePickerField';

jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'u' } }) }));
jest.mock('@/hooks/useUserSettings', () => ({ useUserSettings: () => ({ settings: { firstDayOfWeek: 'monday' } }) }));

/** BUG-20261003-old-meeting-date-format-shown-raw: meetings were once stored as midnight UTC. */
describe('a date field fed a stored date', () => {
  it.each([false, true])('shows a stored timestamp as its day (finishedDatesOnly=%s)', (finishedDatesOnly) => {
    render(<DatePickerField value="2026-02-11T00:00:00.000Z" onChange={jest.fn()} finishedDatesOnly={finishedDatesOnly} />);
    const field = screen.getByRole('textbox') as HTMLInputElement;
    expect(field.value).toBe('2026-02-11');
    expect(field.validity.patternMismatch).toBe(false);
  });

  it('leaves a day and an empty value as they are', () => {
    const { rerender } = render(<DatePickerField value="2026-10-06" onChange={jest.fn()} />);
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('2026-10-06');
    rerender(<DatePickerField value="" onChange={jest.fn()} />);
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('');
  });
});

/** Review: typed text is the person's, even when it starts like a stored timestamp. */
describe('a date field the person types into', () => {
  function Form({ onValue }: { onValue: (value: string) => void }) {
    const [value, setValue] = useState('');
    return <DatePickerField value={value} onChange={(next) => { setValue(next); onValue(next); }} />;
  }

  it.each(['2026-02-11 ', '2026-02-11T', '2026-02-11Tgarbage', '2026-02-11T10:00'])('shows %j as typed, so the form refuses it', (typed) => {
    const onValue = jest.fn();
    render(<Form onValue={onValue} />);
    const field = screen.getByRole('textbox') as HTMLInputElement;
    fireEvent.change(field, { target: { value: typed } });
    expect(onValue).toHaveBeenLastCalledWith(typed);
    expect(field.value).toBe(typed);
    expect(field.validity.patternMismatch).toBe(true);
  });
});

/** BUG-20261226-preached-window-does-not-fit-phone: the day is read in words, and typed in digits. */
describe('a date field at rest', () => {
  function Form({ initial }: { initial: string }) {
    const [value, setValue] = useState(initial);
    return <DatePickerField id="day" value={value} onChange={setValue} />;
  }

  it('says the day in words over its digits, which stay the value of the field', () => {
    render(<Form initial="2026-12-20" />);
    expect(screen.getByTestId('day-day').textContent).toBe('20 Dec 2026');
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('2026-12-20');
  });

  it('gives the digits back to the person who types, until they leave the field', () => {
    render(<Form initial="2026-12-20" />);
    const field = screen.getByRole('textbox');
    fireEvent.keyDown(field, { key: 'Tab' });
    expect(screen.queryByTestId('day-day')).not.toBeNull();
    fireEvent.keyDown(field, { key: 'Backspace' });
    expect(screen.queryByTestId('day-day')).toBeNull();
    fireEvent.change(field, { target: { value: '2026-12-21' } });
    expect(screen.queryByTestId('day-day')).toBeNull();
    fireEvent.blur(field);
    expect(screen.getByTestId('day-day').textContent).toBe('21 Dec 2026');
  });

  it.each(['Tab', 'Escape'])('shows the digits before the first edit to a person who arrives by %s', (key) => {
    render(<Form initial="2026-12-20" />);
    const field = screen.getByRole('textbox');
    fireEvent.focus(field);
    expect(screen.queryByTestId('day-day')).not.toBeNull();
    fireEvent.keyUp(field, { key });
    expect(screen.queryByTestId('day-day')).toBeNull();
    fireEvent.blur(field);
    expect(screen.queryByTestId('day-day')).not.toBeNull();
  });

  it.each(['', '2026-12', '2026-02-31'])('leaves %j as it is: it names no day', (value) => {
    render(<Form initial={value} />);
    expect(screen.queryByTestId('day-day')).toBeNull();
  });
});
