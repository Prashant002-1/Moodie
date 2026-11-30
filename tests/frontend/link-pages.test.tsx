import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { ConfirmProvider } from '../../src/components/common/Confirm';
import { OwnLinks } from '../../src/components/suggestions/OwnLinks';
import RecommendationLink from '../../src/pages/RecommendationLink';
import SendSuggestion from '../../src/pages/SendSuggestion';

// A recommendation as a link: made in the composer, read by anyone, kept by joining, taken back by its sender.
const mocks = vi.hoisted(() => ({ read: vi.fn(), accept: vi.fn(), create: vi.fn(), list: vi.fn(), revoke: vi.fn(), movie: vi.fn(), recipients: vi.fn(), followers: vi.fn(), send: vi.fn(),
  user: null as null | { id: number; username: string } }));
vi.mock('../../src/services/linkService', async original => ({ ...(await original<typeof import('../../src/services/linkService')>()), linkService: mocks }));
vi.mock('../../src/contexts/UserContext', () => ({ useUser: () => ({ user: mocks.user, loading: false }) }));
vi.mock('../../src/services/catalogService', () => ({ catalogService: { movie: mocks.movie, search: vi.fn() } }));
vi.mock('../../src/services/pathService', () => ({ pathService: { recipients: mocks.recipients } }));
vi.mock('../../src/services/suggestionService', () => ({ suggestionService: { create: mocks.send, recipients: mocks.followers } }));

const film = { id: 10, title: 'Past Lives', release_date: '2023-06-02', poster_path: null, backdrop_path: null, runtime: 106, overview: 'Two childhood friends reconnect.' };
const open = (over: object = {}) => ({ sender: { username: 'hiro' }, film, reason: 'The last scene is for you.', created_at: '2026-11-30T10:00:00Z', yours: false, suggestion_id: null, ...over });
const Where = () => { const location = useLocation(); return <p data-testid="where">{location.pathname}{location.search}{(location.state as { from?: string } | null)?.from ? ` from ${(location.state as { from: string }).from}` : ''}</p>; };
const at = (path: string, route: string, element: React.ReactNode) => render(<ConfirmProvider><MemoryRouter initialEntries={[path]}><Routes><Route path={route} element={element} /><Route path="*" element={<Where />} /></Routes></MemoryRouter></ConfirmProvider>);

beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  mocks.user = null;
  mocks.movie.mockResolvedValue({ ...film, genres: [] });
  mocks.recipients.mockResolvedValue({ people: [{ id: 2, username: 'friend', bio: '', reason: null }], wrote: [] });
  mocks.followers.mockResolvedValue([{ id: 2, username: 'friend', bio: '' }]);
});

it('shows someone with no account who chose the film and why, and carries the link through joining', async () => {
  mocks.read.mockResolvedValue(open());
  at('/r/abc', '/r/:token', <RecommendationLink />);
  expect(await screen.findByRole('heading', { name: 'Past Lives' })).toBeInTheDocument();
  expect(screen.getByText('The last scene is for you.')).toBeInTheDocument();
  expect(screen.getByText('recommends')).toBeInTheDocument();
  expect(screen.getByText(/Join to keep this one, follow hiro, and tell them how it landed/)).toBeInTheDocument();
  expect(mocks.read).toHaveBeenCalledWith('abc', expect.anything());
  await waitFor(() => expect(document.title).toBe('hiro recommends Past Lives · Moodie'));
  expect(document.querySelector('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
  await userEvent.click(screen.getByRole('link', { name: 'Sign up' }));
  expect(screen.getByTestId('where')).toHaveTextContent('/signup from /r/abc');
});

it('lets someone signed in keep the film, says what keeping does, and opens the recommendation', async () => {
  mocks.user = { id: 5, username: 'guest' };
  mocks.read.mockResolvedValue(open());
  mocks.accept.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ id: 31 });
  at('/r/abc', '/r/:token', <RecommendationLink />);
  expect(await screen.findByText(/You will follow hiro, which is what lets them send you films/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Keep it' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('That could not be saved. Try again.');
  await userEvent.click(screen.getByRole('button', { name: 'Keep it' }));
  await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/suggestions/31'));
  expect(mocks.accept).toHaveBeenCalledWith('abc');
});

it('keeps the film without asking twice for someone who joined from the link, and only for them', async () => {
  mocks.read.mockResolvedValue(open());
  mocks.accept.mockResolvedValue({ id: 31 });
  // They pressed Sign up on this page, in this tab, a moment ago.
  const out = at('/r/abc', '/r/:token', <RecommendationLink />);
  await userEvent.click(await screen.findByRole('link', { name: 'Sign up' }));
  expect(sessionStorage.getItem('moodie:keep:abc')).toBe('1');
  out.unmount();
  mocks.user = { id: 5, username: 'guest' };
  at('/r/abc', '/r/:token', <RecommendationLink />);
  await waitFor(() => expect(mocks.accept).toHaveBeenCalledWith('abc'));
  await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/suggestions/31'));
  expect(sessionStorage.getItem('moodie:keep:abc')).toBeNull();
  // Someone who simply opens a link while signed in is asked.
  mocks.accept.mockClear();
  at('/r/other', '/r/:token', <RecommendationLink />);
  expect(await screen.findByRole('button', { name: 'Keep it' })).toBeInTheDocument();
  expect(mocks.accept).not.toHaveBeenCalled();
});

it('says so when the film is already kept, when the link is the reader’s own, and when it opens nothing', async () => {
  mocks.user = { id: 5, username: 'guest' };
  mocks.read.mockResolvedValue(open({ suggestion_id: 31 }));
  const kept = at('/r/abc', '/r/:token', <RecommendationLink />);
  expect(await screen.findByText('It is in your recommendations.')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Open it' })).toHaveAttribute('href', '/suggestions/31');
  expect(screen.queryByRole('button', { name: 'Keep it' })).not.toBeInTheDocument();
  kept.unmount();
  mocks.read.mockResolvedValue(open({ yours: true }));
  const own = at('/r/own', '/r/:token', <RecommendationLink />);
  expect(await screen.findByText(/This is your own link/)).toBeInTheDocument();
  own.unmount();
  mocks.read.mockRejectedValue({ isAxiosError: true, response: { status: 404, data: { error: 'This link no longer opens anything. Ask whoever sent it for a new one.' } } });
  at('/r/gone', '/r/:token', <RecommendationLink />);
  expect(await screen.findByRole('heading', { name: 'This link opens nothing now' })).toBeInTheDocument();
  expect(screen.getByText('This link no longer opens anything. Ask whoever sent it for a new one.')).toBeInTheDocument();
});

it('makes a link from the composer for someone who is not on Moodie, shows its address once, and says what it shows', async () => {
  mocks.user = { id: 1, username: 'viewer' };
  mocks.create.mockResolvedValue({ id: 4, token: 'tok', path: '/r/tok', film, reason: 'For you.', created_at: 'x', expires_at: 'y' });
  at('/suggestions/new?movieId=10', '/suggestions/new', <SendSuggestion />);
  await userEvent.click(await screen.findByRole('button', { name: 'Send it as a link' }));
  expect(screen.getByText(/Anyone you give the link to/)).toBeInTheDocument();
  const make = screen.getByRole('button', { name: 'Make the link' });
  expect(make).toBeDisabled();
  await userEvent.type(screen.getByRole('textbox', { name: 'Why this film for them?' }), 'For you.');
  await userEvent.click(make);
  expect(mocks.create).toHaveBeenCalledWith(10, 'For you.');
  expect(mocks.send).not.toHaveBeenCalled();
  const made = await screen.findByRole('region', { name: 'Your link' });
  expect(within(made).getByRole('textbox', { name: 'The link' })).toHaveValue(`${window.location.origin}/r/tok`);
  expect(made).toHaveTextContent('Whoever has it can read your name, the film and your words, and nothing else of yours.');
  expect(within(made).getByRole('link', { name: 'Your links' })).toHaveAttribute('href', '/suggestions?box=links');
});

it('lists the links a person made with what came of each, and takes one back only after asking', async () => {
  mocks.user = { id: 1, username: 'viewer' };
  mocks.list.mockResolvedValue([
    { id: 4, film, reason: 'For you.', created_at: '2026-11-30T10:00:00Z', expires_at: '2027-01-29T10:00:00Z', state: 'open', opened: 2, accepted: 1 },
    { id: 3, film: { ...film, id: 11, title: 'Scream' }, reason: 'Older.', created_at: '2026-09-01T10:00:00Z', expires_at: '2026-10-31T10:00:00Z', state: 'expired', opened: 0, accepted: 0 }]);
  mocks.revoke.mockResolvedValue(undefined);
  at('/suggestions', '/suggestions', <OwnLinks />);
  const list = await screen.findByRole('list');
  expect(list).toHaveTextContent('2 readings');
  expect(list).toHaveTextContent('1 person kept it');
  expect(screen.getAllByRole('button', { name: /Take it back/ })).toHaveLength(1);
  await userEvent.click(screen.getByRole('button', { name: /Take it back.*Past Lives/ }));
  expect(mocks.revoke).not.toHaveBeenCalled();
  await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Take it back' }));
  await waitFor(() => expect(mocks.revoke).toHaveBeenCalledWith(4));
  await waitFor(() => expect(screen.queryByRole('button', { name: /Take it back/ })).not.toBeInTheDocument());
  expect(list).toHaveTextContent('Taken back');
});
