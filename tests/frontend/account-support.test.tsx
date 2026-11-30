import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../../src/App';
const mocks = vi.hoisted(() => ({ me: vi.fn(), feedback: vi.fn(), sessions: vi.fn(), endSession: vi.fn(), summary: vi.fn(), savedPage: vi.fn() }));
vi.mock('../../src/services/authService', () => ({ authService: { ...mocks, clear: vi.fn() } }));
vi.mock('../../src/services/diaryService', () => ({ diaryService: { summary: mocks.summary, savedPage: mocks.savedPage } }));
const member = { id: 3, username: 'member', email: 'member@example.test', bio: '', ai_mode: 'off', usage_analytics: 'off' };
const session = (id: number, app: string, current = false) => ({ id, app, signed_in_at: '2026-11-20T10:00:00.000Z', last_seen_at: null, current });
beforeEach(() => {
  vi.resetAllMocks();
  mocks.me.mockResolvedValue(member);
  mocks.summary.mockResolvedValue({ entries: 0, public_entries: 0, saved: 0 });
  mocks.savedPage.mockResolvedValue({ films: [], nextOffset: null });
  mocks.sessions.mockResolvedValue([]);
});
afterEach(() => { window.history.replaceState({}, '', '/'); });

it('sends feedback with what kind of thing it is, and clears the box once it has gone', async () => {
  window.history.replaceState({}, '', '/account?view=feedback');
  mocks.feedback.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined);
  render(<App />);
  const box = await screen.findByLabelText('What would you like to say?');
  // Feedback is no longer a tab of its own: it is under Account, opened by the old address or by whoever looks.
  expect(screen.getByRole('button', { name: 'Account' })).toHaveAttribute('aria-pressed', 'true');
  expect(within(screen.getByRole('group', { name: 'Account views' })).getAllByRole('button').map(tab => tab.textContent)).toEqual(['Profile', 'Preferences', 'Privacy', 'Account']);
  expect(screen.getByText('Tell us something', { selector: 'summary' }).closest('details')).toHaveAttribute('open');
  expect(screen.getByText('Change password', { selector: 'summary' }).closest('details')).not.toHaveAttribute('open');
  expect(screen.getByText('Delete account', { selector: 'summary' }).closest('details')).not.toHaveAttribute('open');
  expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  expect(screen.getByRole('radio', { name: 'Something is wrong' })).toBeChecked();
  await userEvent.click(screen.getByRole('radio', { name: 'An idea' }));
  await userEvent.type(box, 'Television, please.');
  await userEvent.click(screen.getByRole('button', { name: 'Send' }));
  // A failure keeps the words.
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(box).toHaveValue('Television, please.');
  await userEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(await screen.findByText('Thank you. It has been sent.')).toBeInTheDocument();
  expect(mocks.feedback).toHaveBeenLastCalledWith({ kind: 'idea', message: 'Television, please.', screen: 'account' });
  expect(box).toHaveValue('');
});

it('shows where the account is signed in and signs out another place, or all the others', async () => {
  window.history.replaceState({}, '', '/account?view=account');
  mocks.sessions.mockResolvedValueOnce([session(1, 'web', true), session(2, 'ios/1.2.0'), session(3, 'ios/1.1.0')])
    .mockResolvedValueOnce([session(1, 'web', true), session(3, 'ios/1.1.0')]).mockResolvedValueOnce([session(1, 'web', true)]);
  mocks.endSession.mockResolvedValue(1);
  render(<App />);
  const list = within(await screen.findByRole('region', { name: 'Where you’re signed in' }));
  expect(await list.findByText('A web browser')).toBeInTheDocument();
  expect(list.getByText('· this one')).toBeInTheDocument();
  // This session has no button to end it here; signing out does that.
  expect(list.getAllByRole('button', { name: /^Sign out iPhone app/ })).toHaveLength(2);
  await userEvent.click(list.getByRole('button', { name: /^Sign out iPhone app 1\.2\.0/ }));
  expect(mocks.endSession).toHaveBeenLastCalledWith(2);
  expect(await screen.findByText('That session is signed out.')).toBeInTheDocument();
  await userEvent.click(list.getByRole('button', { name: 'Sign out everywhere else' }));
  expect(mocks.endSession).toHaveBeenLastCalledWith('others');
  expect(await screen.findByText('Signed out everywhere else.')).toBeInTheDocument();
  expect(list.queryByRole('button', { name: 'Sign out everywhere else' })).not.toBeInTheDocument();
});
