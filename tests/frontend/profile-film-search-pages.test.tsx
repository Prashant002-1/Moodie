import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import MemberProfile from '../../src/pages/MemberProfile';
import MovieDetails from '../../src/pages/MovieDetails';
import Search from '../../src/pages/Search';
import { ResponseComments } from '../../src/components/discovery/ResponseComments';

const mocks = vi.hoisted(() => ({ profile: vi.fn(), connections: vi.fn(), filmEntriesPage: vi.fn(), commentsPage: vi.fn(), addComment: vi.fn(), deleteComment: vi.fn(), movie: vi.fn(), related: vi.fn(), search: vi.fn(), peoplePage: vi.fn(), pulse: vi.fn(), follow: vi.fn(), refresh: vi.fn() }));
vi.mock('../../src/contexts/UserContext', () => ({ useUser: () => ({ user: { id: 1, username: 'viewer' } }) }));
vi.mock('../../src/contexts/DiaryContext', () => ({ useDiary: () => ({ revision: 0, savedFilms: [], refresh: mocks.refresh }) }));
vi.mock('../../src/hooks/useLibraryState', () => ({ useLibraryState: () => ({ get: () => ({ saved: false, viewing_count: 0 }) }) }));
vi.mock('../../src/services/discoveryService', () => ({ discoveryService: mocks }));
vi.mock('../../src/services/catalogService', () => ({ catalogService: mocks }));
vi.mock('../../src/components/suggestions/SuggestionPreview', () => ({ SuggestionPreview: () => null }));
vi.mock('../../src/components/suggestions/KeepRecommendation', () => ({ KeepRecommendation: () => null }));
vi.mock('../../src/components/discovery/SafetyActions', () => ({ SafetyActions: () => null }));

const entry = { id: 11, movie_id: 101, user_id: 2, username: 'peer', title: 'A film', watched_on: '2026-09-01', created_at: '2026-09-01T00:00:00Z', note: 'The first response', happy: 1, neutral: 0, sad: 0, angry: 0, fearful: 0, disgusted: 0, surprised: 0, visibility: 'public' };
const film = { id: 101, title: 'A film', overview: 'Cached synopsis', release_date: '2020-01-01', poster_path: null, backdrop_path: null };
const person = { id: 2, username: 'peer', bio: 'A person', entries: 80, films: 45, followers: 40, following_count: 70, follows_you: true, following: false };
const comment = { id: 1, entry_id: 11, user_id: 1, username: 'viewer', body: 'First comment', created_at: '2026-09-01T00:00:00Z', own: true };
const ui = (element: React.ReactNode, path = '/') => render(<MemoryRouter initialEntries={[path]}><Routes><Route path="/member/:username" element={element} /><Route path="/movie/:id" element={element} /><Route path="/" element={element} /></Routes></MemoryRouter>);
beforeEach(() => {
  vi.resetAllMocks();
  mocks.profile.mockResolvedValue({ person, entries: [entry], nextOffset: 30 });
  mocks.connections.mockResolvedValue({ people: [{ id: 3, username: 'third', following: false }], nextOffset: 30 });
  mocks.filmEntriesPage.mockResolvedValue({ entries: [entry], nextOffset: 30, summary: { total: 80, happy: .25, sad: .75 }, film });
  mocks.movie.mockResolvedValue(film); mocks.related.mockResolvedValue([]);
  mocks.commentsPage.mockResolvedValue({ comments: [comment], total: 70, nextOffset: 30 });
  mocks.peoplePage.mockResolvedValue({ people: [], nextOffset: null }); mocks.pulse.mockResolvedValue([]);
});

it('shows a profile as the person and their words, with one filter and no counts, and requests distinct film pages on the server', async () => {
  ui(<MemberProfile />, '/member/peer');
  await screen.findByText('The first response');
  // No scoreboard: how many responses, films, followers and following are not drawn anywhere.
  expect(screen.queryByRole('group', { name: 'Profile counts' })).not.toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(/\b(80|45|40|70)\b/);
  expect(document.querySelector('.stat, .stats, .badge, .tabs')).toBeNull();
  expect(screen.queryByText(/Follows you/)).not.toBeInTheDocument();
  // What is shown is one choice.
  const show = screen.getByLabelText('Show');
  expect(show.tagName).toBe('SELECT');
  expect(show).toHaveValue('responses');
  expect(within(show).getAllByRole('option').map(option => option.textContent)).toEqual(['Responses', 'Films', 'Films you share', 'Followers', 'Following']);
  expect(screen.getByRole('link', { name: 'Recommend a film' })).toHaveAttribute('href', '/suggestions/new?recipientId=2&recipient=peer');
  expect(screen.getByRole('button', { name: 'Follow @peer' })).toHaveAttribute('aria-pressed', 'false');
  expect(mocks.connections).not.toHaveBeenCalled();
  mocks.profile.mockResolvedValueOnce({ person, entries: [{ ...entry, id: 12, movie_id: 102, title: 'Another film' }], nextOffset: null });
  await userEvent.selectOptions(show, 'Films');
  await screen.findByText('Another film');
  expect(mocks.profile).toHaveBeenLastCalledWith('peer', { view: 'films', offset: undefined }, expect.any(AbortSignal));
  expect(screen.queryByText('A film')).not.toBeInTheDocument();
});

it('loads connections only when opened and continues independently from profile responses', async () => {
  ui(<MemberProfile />, '/member/peer');
  await screen.findByText('The first response');
  await userEvent.selectOptions(screen.getByLabelText('Show'), 'Followers');
  await screen.findByText('@third');
  expect(screen.getByRole('region', { name: 'Followers' })).toBeInTheDocument();
  expect(mocks.connections).toHaveBeenCalledTimes(1);
  mocks.connections.mockResolvedValueOnce({ people: [{ id: 4, username: 'fourth', following: true }], nextOffset: null });
  await userEvent.click(screen.getByRole('button', { name: 'Load more people' }));
  await screen.findByText('@fourth');
  expect(mocks.connections).toHaveBeenLastCalledWith('peer', 'followers', 30, expect.any(AbortSignal));
  expect(mocks.profile).toHaveBeenCalledTimes(1);
});

it('keeps cached film and public responses when catalog fails, with feelings as words, no count, no tabs and no filter', async () => {
  mocks.movie.mockRejectedValue(new Error('catalog offline'));
  mocks.related.mockRejectedValue(new Error('related offline'));
  const view = ui(<MovieDetails />, '/movie/101');
  await screen.findByText('The first response');
  expect(screen.getByRole('heading', { level: 1, name: 'A film 2020' })).toBeInTheDocument();
  // How many people responded is not a fact about the film worth a place beside its title.
  expect(document.body.textContent).not.toMatch(/\b80\b|\d+ responses?\b/);
  expect(screen.getByText('Cached synopsis')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Log A film' })).toHaveAttribute('href', '/log?movieId=101');
  expect(screen.getByRole('link', { name: 'Recommend' })).toHaveAttribute('href', '/suggestions/new?movieId=101');
  expect(screen.getByRole('button', { name: 'Save' })).toHaveAttribute('aria-pressed', 'false');
  expect(screen.queryByText(/%/)).not.toBeInTheDocument();
  expect(screen.queryByText('What people felt')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Feelings: Joy')).toBeInTheDocument();
  // One read of everyone's responses, people the viewer follows first. Nothing to switch between.
  expect(mocks.filmEntriesPage).toHaveBeenCalledTimes(1);
  expect(mocks.filmEntriesPage).toHaveBeenLastCalledWith(101, { scope: 'everyone', offset: undefined }, expect.any(AbortSignal));
  expect(screen.queryByRole('button', { name: /Following|Everyone|More films/ })).not.toBeInTheDocument();
  expect(document.querySelector('.tabs')).toBeNull();
  // Older responses are read only when asked for.
  mocks.filmEntriesPage.mockResolvedValueOnce({ entries: [{ ...entry, id: 12, note: 'An older response' }], nextOffset: null, summary: { total: 80 }, film });
  await userEvent.click(screen.getByRole('button', { name: 'More responses' }));
  await screen.findByText('An older response');
  expect(mocks.filmEntriesPage).toHaveBeenLastCalledWith(101, { scope: 'everyone', offset: 30 }, expect.any(AbortSignal));
  expect(screen.getByText('The first response')).toBeInTheDocument();
  // Related films that cannot be read, or that do not exist, are simply not there: no report and no retry.
  await waitFor(() => expect(mocks.related).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole('heading', { name: 'More films' })).not.toBeInTheDocument();
  expect(screen.queryByText(/related films/i)).not.toBeInTheDocument();
  view.unmount();
  mocks.related.mockResolvedValue([{ ...film, id: 202, title: 'A related film' }]);
  ui(<MovieDetails />, '/movie/101');
  expect(await screen.findByRole('heading', { level: 2, name: 'More films' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /A related film/ })).toHaveAttribute('href', expect.stringContaining('/movie/202'));
});

it('preserves comment totals across pages and acknowledges a successful post when refresh fails', async () => {
  ui(<ResponseComments entryId={11} initialCount={70} />);
  expect(mocks.commentsPage).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: '70 comments' }));
  await screen.findByText('First comment');
  mocks.commentsPage.mockResolvedValueOnce({ comments: [{ ...comment, id: 2, body: 'Second page comment' }], total: 70, nextOffset: null });
  await userEvent.click(screen.getByRole('button', { name: 'Load more comments' }));
  await screen.findByText('Second page comment');
  expect(screen.getByRole('button', { name: '70 comments' })).toBeInTheDocument();
  mocks.addComment.mockResolvedValueOnce({ ...comment, id: 71 });
  mocks.commentsPage.mockRejectedValueOnce(new Error('read offline'));
  await userEvent.type(screen.getByRole('textbox', { name: 'Write a comment' }), 'A new thought');
  await userEvent.click(screen.getByRole('button', { name: 'Post comment' }));
  await screen.findByText('Comment posted.');
  await screen.findByRole('button', { name: 'Retry comments' });
  expect(screen.getByRole('textbox', { name: 'Write a comment' })).toHaveValue('');
  expect(mocks.addComment).toHaveBeenCalledTimes(1);
});

it('clears comments and disables posting after access is revoked', async () => {
  ui(<ResponseComments entryId={11} initialCount={70} />);
  await userEvent.click(screen.getByRole('button', { name: '70 comments' }));
  await screen.findByText('First comment');
  mocks.commentsPage.mockRejectedValueOnce({ isAxiosError: true, response: { status: 404, data: { error: 'Response unavailable' } } });
  await userEvent.click(screen.getByRole('button', { name: 'Load more comments' }));
  await screen.findByText('Response unavailable');
  expect(screen.queryByText('First comment')).not.toBeInTheDocument();
  await userEvent.type(screen.getByRole('textbox', { name: 'Write a comment' }), 'A new thought');
  expect(screen.getByRole('button', { name: 'Post comment' })).toBeDisabled();
});

it('ignores an old film search result and pages the current query only on request', async () => {
  let resolveOld!: (value: unknown) => void;
  mocks.search.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }))
    .mockResolvedValueOnce({ results: [{ ...film, id: 102, title: 'New query film' }], page: 1, total_pages: 2 })
    .mockResolvedValueOnce({ results: [{ ...film, id: 103, title: 'Page two film' }], page: 2, total_pages: 2 });
  ui(<Search />);
  const input = screen.getByRole('searchbox', { name: 'Search films' });
  await userEvent.type(input, 'old'); await userEvent.click(screen.getByRole('button', { name: 'Search', exact: true }));
  await userEvent.clear(input); await userEvent.type(input, 'new'); await userEvent.click(screen.getByRole('button', { name: 'Search', exact: true }));
  await screen.findByRole('heading', { name: 'New query film' });
  // Results are a wall of posters, each with its own Save and Log.
  expect(screen.getByRole('link', { name: 'New query film' })).toHaveAttribute('href', '/movie/102');
  expect(screen.getByRole('link', { name: 'Log New query film' })).toHaveAttribute('href', '/log?movieId=102');
  expect(screen.getByRole('button', { name: 'Save' })).toHaveAttribute('aria-pressed', 'false');
  await act(async () => resolveOld({ results: [{ ...film, title: 'Stale query film' }], page: 1, total_pages: 1 }));
  expect(screen.queryByText('Stale query film')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Load more films' }));
  await screen.findByRole('heading', { name: 'Page two film' });
  expect(mocks.search).toHaveBeenLastCalledWith('new', 2, expect.any(AbortSignal));
  expect(mocks.peoplePage).not.toHaveBeenCalled();
});

it('searches people on the server without requiring the community catalog', async () => {
  mocks.pulse.mockRejectedValue(new Error('offline'));
  ui(<Search />);
  await userEvent.click(screen.getByRole('button', { name: 'People', exact: true }));
  await userEvent.type(screen.getByRole('searchbox', { name: 'Search people' }), 'peer');
  await userEvent.click(screen.getByRole('button', { name: 'Search', exact: true }));
  await waitFor(() => expect(mocks.peoplePage).toHaveBeenLastCalledWith({ q: 'peer', offset: undefined }, expect.any(AbortSignal)));
  expect(screen.queryByRole('button', { name: 'Retry recent responses' })).not.toBeInTheDocument();
});
