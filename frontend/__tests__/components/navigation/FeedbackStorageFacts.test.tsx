import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import FeedbackForm from '@/components/navigation/FeedbackForm';

jest.mock('@locales/i18n', () => ({}), { virtual: true });

afterEach(() => { Reflect.deleteProperty(navigator, 'storage'); });

/** The report is built once, at the press of Send: a measurement started only then would always arrive empty. */
it('the first report a person sends already says what the browser promised about the storage', async () => {
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: jest.fn(() => ({ matches: false })) });
  Object.defineProperty(navigator, 'storage', { configurable: true,
    value: { persisted: async () => false, estimate: async () => ({ usage: 10, quota: 20 }) } });
  const onSubmit = jest.fn(async (..._sent: unknown[]) => true);
  render(<FeedbackForm onSubmit={onSubmit} onCancel={jest.fn()} />);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'My words did not arrive' } });
  fireEvent.click(screen.getByText('feedback.submitButton'));
  await waitFor(() => expect(onSubmit).toHaveBeenCalled());
  expect(onSubmit.mock.calls[0][3]).toMatchObject({ browserStorage: { persisted: false, usageBytes: 10, quotaBytes: 20 } });
});
