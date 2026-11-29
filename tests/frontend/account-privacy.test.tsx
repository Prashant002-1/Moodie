import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../../src/App';
const mocks = vi.hoisted(() => ({ me: vi.fn(), usageAnalytics: vi.fn(), exportData: vi.fn(), summary: vi.fn(), savedPage: vi.fn() }));
vi.mock('../../src/services/authService', () => ({ authService: { me: mocks.me, usageAnalytics: mocks.usageAnalytics, exportData: mocks.exportData, clear: vi.fn() } }));
vi.mock('../../src/services/diaryService', () => ({ diaryService: { summary: mocks.summary, savedPage: mocks.savedPage } }));
const member = { id: 3, username: 'member', email: 'member@example.test', bio: '', ai_mode: 'off' };
beforeEach(() => {
  vi.resetAllMocks();
  mocks.summary.mockResolvedValue({ entries: 0, public_entries: 0, saved: 0 });
  mocks.savedPage.mockResolvedValue({ films: [], nextOffset: null });
  window.history.replaceState({}, '', '/account?view=privacy');
});
afterEach(() => { window.history.replaceState({}, '', '/'); });

it('asks about measuring with neither answer chosen for them, and says what each answer does', async () => {
  mocks.me.mockResolvedValue({ ...member, usage_analytics: 'unset' });
  mocks.usageAnalytics.mockResolvedValueOnce({ ...member, usage_analytics: 'off' }).mockResolvedValueOnce({ ...member, usage_analytics: 'on' });
  render(<App />);
  const yes = await screen.findByRole('radio', { name: 'Yes' }), no = screen.getByRole('radio', { name: 'No' });
  expect(yes).not.toBeChecked();
  expect(no).not.toBeChecked();
  expect(screen.getByText(/Never your words, the films you choose, or anyone you know/)).toBeInTheDocument();
  expect(screen.getByText(/counts the days you use it, and nothing else unless you say yes/)).toBeInTheDocument();
  await userEvent.click(no);
  expect(mocks.usageAnalytics).toHaveBeenLastCalledWith('off');
  expect(await screen.findByText('Measuring is off, and what was held has been deleted.')).toBeInTheDocument();
  expect(screen.getByRole('radio', { name: 'No' })).toBeChecked();
  expect(screen.getByText('Nothing is counted for your account.')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('radio', { name: 'Yes' }));
  expect(mocks.usageAnalytics).toHaveBeenLastCalledWith('on');
  expect(await screen.findByText('Thank you. Measuring is on.')).toBeInTheDocument();
});

it('downloads the person’s data as a file named for them', async () => {
  mocks.me.mockResolvedValue({ ...member, usage_analytics: 'on' });
  mocks.exportData.mockResolvedValue(new Blob(['{}'], { type: 'application/json' }));
  const made = vi.fn(() => 'blob:moodie'), revoked = vi.fn();
  Object.assign(URL, { createObjectURL: made, revokeObjectURL: revoked });
  const clicked = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { expect(this.download).toBe('moodie-member.json'); });
  render(<App />);
  await userEvent.click(await screen.findByRole('button', { name: 'Download my data' }));
  expect(await screen.findByText('Your file has been downloaded.')).toBeInTheDocument();
  expect(clicked).toHaveBeenCalledTimes(1);
  expect(revoked).toHaveBeenCalledWith('blob:moodie');
  clicked.mockRestore();
});
