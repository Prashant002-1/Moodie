import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { TodayProvider } from '../../src/contexts/TodayContext';
import Daily from '../../src/pages/Daily';
import Notifications from '../../src/pages/Notifications';
import Tonight from '../../src/pages/Tonight';
import { NotificationChoices } from '../../src/components/today/NotificationChoices';
import { MemoryCard, QuestionCard, TonightCard } from '../../src/components/today/TodayCards';

const mocks = vi.hoisted(() => ({ today: vi.fn(), daily: vi.fn(), answer: vi.fn(), clearAnswer: vi.fn(), tonight: vi.fn(), choose: vi.fn(), unchoose: vi.fn(),
  notifications: vi.fn(), markRead: vi.fn(), opened: vi.fn(), preferences: vi.fn(), setPreferences: vi.fn(), setUsageAnalytics: vi.fn(), search: vi.fn(), pulse: vi.fn(), user: { id: 1, username: 'viewer', usage_analytics: 'unset' as string } }));
vi.mock('../../src/services/todayService', async original => ({ ...(await original<typeof import('../../src/services/todayService')>()), todayService: mocks }));
vi.mock('../../src/contexts/UserContext', () => ({ useUser: () => ({ user: mocks.user, setUsageAnalytics: mocks.setUsageAnalytics }) }));
vi.mock('../../src/contexts/DiaryContext', () => ({ useDiary: () => ({ revision: 0, savedFilms: [] }) }));
vi.mock('../../src/services/catalogService', () => ({ catalogService: { search: mocks.search } }));
vi.mock('../../src/services/discoveryService', () => ({ discoveryService: { pulse: mocks.pulse } }));

const film = (id: number, title: string) => ({ id, title, release_date: '2023-06-02', poster_path: null, backdrop_path: null, runtime: 106, overview: `${title} in a sentence.` });
const sent = { film: film(10, 'Past Lives'), source: 'friend', person: { id: 2, username: 'hiro' }, words: 'The last scene stayed with me.', why: '', suggestion_id: 7, due: false };
const through = { film: film(11, 'Before Sunset'), source: 'people', person: { id: 3, username: 'clara' }, words: '', why: 'You loved Aftersun, which came from clara.', suggestion_id: null, due: false };
const saved = { film: film(12, 'Perfect Days'), source: 'saved', person: null, words: '', why: '', suggestion_id: null, due: false };
const hand = { day: '2026-11-30', pick: null, last: null, films: [sent, through, saved] };
const chosen = (told = false) => ({ day: '2026-11-30', film: film(10, 'Past Lives'), suggestion_id: 7, person: { id: 2, username: 'hiro' }, can_tell: true, told, words: 'The last scene stayed with me.', logged: false, picked_at: '2026-11-30T19:00:00Z' });
const today = (over: object = {}) => ({ day: '2026-11-30', question: { id: 'q', prompt: 'A film that makes a city feel like a person', answered: false, mine: null, friends: [{ id: 2, username: 'hiro' }], total: 1 },
  waiting: { to_watch: 3, reminders_due: 0, to_reply: 1 }, activity: { unseen: 0, new_responses: 0, seen_at: null }, notifications: { unread: 2 }, memory: null, tonight: { pick: null, last: null }, film: null, diary: 5, connected: true, ...over });
const Where = () => { const location = useLocation(); return <p data-testid="where">{location.pathname + location.search}</p>; };
const page = (element: React.ReactNode, at = '/') => render(<MemoryRouter initialEntries={[at]}><TodayProvider><Routes><Route path="*" element={<>{element}<Where /></>} /></Routes></TodayProvider></MemoryRouter>);

beforeEach(() => {
  vi.resetAllMocks();
  mocks.user = { id: 1, username: 'viewer', usage_analytics: 'unset' };
  mocks.today.mockResolvedValue(today());
  mocks.tonight.mockResolvedValue(hand);
  mocks.pulse.mockResolvedValue([]);
});

it('deals tonight’s films one at a time with who each came through, and passing one shows the next', async () => {
  page(<Tonight />);
  expect(await screen.findByRole('heading', { name: 'Past Lives' })).toBeInTheDocument();
  expect(screen.getByText('thought of you')).toBeInTheDocument();
  expect(screen.getByText('The last scene stayed with me.')).toBeInTheDocument();
  expect(screen.getByRole('img', { name: 'Film 1 of 3' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Not tonight' }));
  expect(screen.getByRole('heading', { name: 'Before Sunset' })).toBeInTheDocument();
  expect(screen.getByText('You loved Aftersun, which came from clara.')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Not tonight' }));
  expect(screen.getByRole('heading', { name: 'Perfect Days' })).toBeInTheDocument();
  expect(screen.getByText('You saved this')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Not tonight' }));
  expect(screen.getByText(/That is today’s hand/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Look again' }));
  expect(screen.getByRole('heading', { name: 'Past Lives' })).toBeInTheDocument();
  // Everything the hand was drawn from is one step away, as two plain links: no counts of what is waiting.
  expect(screen.getByRole('link', { name: 'Everything recommended to you' })).toHaveAttribute('href', '/suggestions');
  expect(screen.getByRole('link', { name: 'More through people' })).toHaveAttribute('href', '/recommendations');
  expect(screen.queryByRole('navigation', { name: 'Everything waiting' })).not.toBeInTheDocument();
  expect(screen.queryByText(/to watch|to reply|Reminder due/)).not.toBeInTheDocument();
});

it('leaves out films longer than the time the person has, and keeps that choice in the address', async () => {
  mocks.tonight.mockImplementation(async (_signal: unknown, within?: number) => within ? { ...hand, within, films: within < 100 ? [] : [sent] } : hand);
  page(<Tonight />, '/tonight');
  // How long the person has is one quiet filter in the page's head.
  const lengths = await screen.findByLabelText('How long have you got?');
  expect(lengths.tagName).toBe('SELECT');
  expect(lengths).toHaveValue('0');
  expect(within(lengths).getAllByRole('option').map(option => option.textContent)).toEqual(['Any length', 'Under 2 hours', 'Under 90 minutes']);
  await userEvent.selectOptions(lengths, 'Under 2 hours');
  expect(screen.getByTestId('where')).toHaveTextContent('/tonight?within=120');
  await waitFor(() => expect(mocks.tonight).toHaveBeenLastCalledWith(expect.anything(), 120));
  await waitFor(() => expect(screen.getByRole('img', { name: 'Film 1 of 1' })).toBeInTheDocument());
  await userEvent.selectOptions(screen.getByLabelText('How long have you got?'), 'Under 90 minutes');
  expect(await screen.findByText('Nothing waiting is that short.')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Any length' }));
  expect(await screen.findByRole('img', { name: 'Film 1 of 3' })).toBeInTheDocument();
  expect(screen.getByTestId('where')).toHaveTextContent(/\/tonight$/);
});

it('keeps the film that was chosen, tells its sender only when asked, and lets the choice be taken back', async () => {
  mocks.choose.mockResolvedValueOnce({ ...hand, pick: chosen(), films: [through, saved] }).mockResolvedValueOnce({ ...hand, pick: chosen(true), films: [through, saved] });
  mocks.unchoose.mockResolvedValue(hand);
  page(<Tonight />);
  await userEvent.click(await screen.findByRole('button', { name: 'This one tonight' }));
  expect(mocks.choose).toHaveBeenLastCalledWith({ movieId: 10, suggestionId: 7 });
  const picked = await screen.findByRole('region', { name: 'Tonight’s film' });
  expect(within(picked).getByRole('heading', { name: 'Past Lives' })).toBeInTheDocument();
  // The button says what it does. Nothing beside it explains what has not happened.
  expect(within(picked).queryByText(/Nobody is told/)).not.toBeInTheDocument();
  expect(within(picked).getByRole('link', { name: 'I watched it' })).toHaveAttribute('href', '/log?movieId=10&suggestionId=7');
  await userEvent.click(within(picked).getByRole('button', { name: 'Tell hiro it’s tonight' }));
  expect(mocks.choose).toHaveBeenLastCalledWith({ movieId: 10, suggestionId: 7, tell: true });
  expect(await screen.findByText('hiro knows it is tonight.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /^Tell / })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Choose another' }));
  expect(mocks.unchoose).toHaveBeenCalledTimes(1);
  expect(await screen.findByRole('button', { name: 'This one tonight' })).toBeInTheDocument();
});

it('keeps the hand on screen and says so when a choice cannot be saved, and offers a retry when the hand cannot be read', async () => {
  mocks.choose.mockRejectedValue(new Error('offline'));
  const view = page(<Tonight />);
  await userEvent.click(await screen.findByRole('button', { name: 'This one tonight' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('That could not be saved. Try again.');
  expect(screen.getByRole('heading', { name: 'Past Lives' })).toBeInTheDocument();
  view.unmount();
  mocks.user = { id: 9, username: 'other', usage_analytics: 'off' };
  mocks.tonight.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ ...hand, films: [] });
  page(<Tonight />);
  await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  expect(await screen.findByText(/Nothing is waiting yet/)).toBeInTheDocument();
});

it('asks about the film chosen on an earlier evening, and stops asking when told it was not watched', async () => {
  const last = { ...chosen(), day: '2026-11-29' };
  mocks.tonight.mockResolvedValue({ ...hand, last });
  mocks.unchoose.mockResolvedValue(hand);
  page(<Tonight />);
  const asked = await screen.findByRole('region', { name: 'The film you chose' });
  expect(asked).toHaveTextContent('How did it land? hiro would like to know.');
  expect(within(asked).getByRole('link', { name: 'Write about it' })).toHaveAttribute('href', '/log?movieId=10&suggestionId=7');
  await userEvent.click(within(asked).getByRole('button', { name: 'I didn’t watch it' }));
  expect(mocks.unchoose).toHaveBeenCalledWith('2026-11-29');
  await waitFor(() => expect(screen.queryByRole('region', { name: 'The film you chose' })).not.toBeInTheDocument());
});

it('shows on home the way into tonight, today’s question with who has answered, and a memory, and does not ask about measuring there', async () => {
  const memory = { years: 1, months: 0, entry: { id: 40, movie_id: 12, title: 'Perfect Days', poster_path: null, release_date: null, watched_on: '2025-11-30', enjoyment: 'loved', note: 'I walked home without headphones.' } };
  mocks.setUsageAnalytics.mockResolvedValue(undefined);
  const view = page(<><TonightCard today={today() as never} /><QuestionCard today={today() as never} /><MemoryCard memory={memory as never} /></>);
  const way = await screen.findByRole('link', { name: /What are you watching\?/ });
  expect(way).toHaveAttribute('href', '/tonight');
  expect(way).toHaveTextContent('Through hiro and clara.');
  // Who, not how many: the number of films is Tonight's to show, one at a time.
  expect(way).not.toHaveTextContent(/\d/);
  const question = screen.getByRole('region', { name: 'Today’s question' });
  expect(within(question).getByRole('heading', { name: 'A film that makes a city feel like a person' })).toBeInTheDocument();
  expect(question).toHaveTextContent('hiro has answered.');
  expect(within(question).getByRole('link', { name: 'Answer with a film' })).toHaveAttribute('href', '/daily?answer=1');
  expect(screen.getByRole('link', { name: /A year ago today/ })).toHaveAttribute('href', '/response/40');
  // Whether Moodie may measure is a choice under Account, Privacy. Home does not put the question in the way.
  expect(screen.queryByRole('region', { name: 'Measuring' })).not.toBeInTheDocument();
  view.unmount();
  // Once a film is chosen, the card is that film.
  page(<TonightCard today={today({ tonight: { pick: chosen(), last: null } }) as never} />);
  expect(await screen.findByRole('link', { name: 'Tonight: Past Lives' })).toHaveAttribute('href', '/tonight');
});

it('answers the day’s question with a film, optionally into the diary, and shows what people chose only once answered', async () => {
  const group = { film: { id: 11, title: 'Before Sunset', release_date: '2004-07-02', poster_path: null }, people: [{ id: 2, username: 'hiro', following: true }], you: false, more: 0 };
  const base = { day: '2026-11-30', question: { id: 'q', prompt: 'A film that makes a city feel like a person', lean: null }, open: true, revealed: false, mine: null, answered: { total: 1, following: [{ id: 2, username: 'hiro' }] }, answers: [] };
  const previous = { ...base, day: '2026-11-29', open: false, revealed: true, question: { id: 'p', prompt: 'A film you would show a stranger', lean: null }, answers: [group] };
  mocks.daily.mockResolvedValueOnce({ ...base, previous }).mockResolvedValue({ ...base, revealed: true, mine: { film: group.film, created_at: 'x' }, answers: [{ ...group, you: true }], previous });
  mocks.search.mockResolvedValue({ results: [{ id: 11, title: 'Before Sunset', release_date: '2004-07-02', poster_path: null }], page: 1, total_pages: 1 });
  mocks.answer.mockResolvedValue(undefined);
  page(<Daily />, '/daily');
  expect(await screen.findByText('hiro has answered. Answer to see what they chose.')).toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Yesterday’s question' })).toHaveTextContent('A film you would show a stranger');
  await userEvent.click(screen.getByRole('button', { name: 'Answer with a film' }));
  expect(screen.getByTestId('where')).toHaveTextContent('/daily?answer=1');
  await userEvent.type(screen.getByRole('searchbox', { name: 'Search for the film that answers the question' }), 'sunset{Enter}');
  await userEvent.click(await screen.findByRole('button', { name: /Before Sunset/ }));
  await userEvent.click(screen.getByRole('button', { name: 'Loved it' }));
  await userEvent.click(screen.getByRole('button', { name: 'Answer' }));
  expect(mocks.answer).toHaveBeenCalledWith(11, 'loved');
  const answers = await screen.findByRole('list', { name: 'What people chose' });
  expect(answers).toHaveTextContent('You and hiro');
  expect(screen.getByRole('button', { name: 'Change your answer' })).toBeInTheDocument();
});

it('lists notifications with what is unread, opens one where it leads and marks it opened, and marks all read', async () => {
  const one = { id: 5, kind: 'recommendation', category: 'direct', title: 'hiro thought of you', body: 'Past Lives. The last scene stayed with me.', link: { kind: 'suggestion', id: 7 }, count: 1, read: false, created_at: new Date(Date.now() - 3 * 3_600_000).toISOString(), actor: { id: 2, username: 'hiro' }, film: { id: 10, title: 'Past Lives', release_date: null, poster_path: null } };
  const two = { ...one, id: 4, kind: 'follow', category: 'reactions', title: 'clara follows you', body: '', link: { kind: 'member', username: 'clara' }, read: true, actor: { id: 3, username: 'clara' }, film: null };
  mocks.notifications.mockResolvedValue({ notifications: [one, two], next: null, unread: 1 });
  mocks.markRead.mockResolvedValue(0); mocks.opened.mockResolvedValue(0);
  page(<Notifications />, '/notifications');
  expect(await screen.findByRole('button', { name: 'Unread. hiro thought of you. Past Lives. The last scene stayed with me.' })).toHaveTextContent('3 hours ago');
  expect(screen.getByRole('button', { name: 'clara follows you.' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Notification settings' })).toHaveAttribute('href', '/account?view=notifications');
  await userEvent.click(screen.getByRole('button', { name: 'Mark all read' }));
  expect(mocks.markRead).toHaveBeenCalledWith();
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Mark all read' })).not.toBeInTheDocument());
  await userEvent.click(screen.getByRole('button', { name: /hiro thought of you/ }));
  expect(mocks.opened).toHaveBeenCalledWith(5);
  expect(screen.getByTestId('where')).toHaveTextContent('/suggestions/7');
});

it('lets a person choose what may be sent to their phone and when not, and keeps the choice shown when a change fails', async () => {
  const preferences = { push: true, categories: [{ key: 'direct', push: true }, { key: 'for_you', push: true }], quiet: { start: 22, end: 8 }, timezone: 'Europe/Lisbon' };
  mocks.preferences.mockResolvedValue(preferences);
  mocks.setPreferences.mockResolvedValueOnce({ ...preferences, categories: [{ key: 'direct', push: true }, { key: 'for_you', push: false }] }).mockRejectedValueOnce(new Error('offline'));
  page(<NotificationChoices />);
  const films = await screen.findByRole('checkbox', { name: /Films through people/ });
  expect(films).toBeChecked();
  await userEvent.click(films);
  expect(mocks.setPreferences).toHaveBeenLastCalledWith({ categories: { for_you: false } });
  await waitFor(() => expect(screen.getByRole('checkbox', { name: /Films through people/ })).not.toBeChecked());
  expect(screen.getByText(/in your own time \(Europe\/Lisbon\)/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole('checkbox', { name: 'Hold notifications overnight' }));
  expect(mocks.setPreferences).toHaveBeenLastCalledWith({ quiet: { start: 0, end: 0 } });
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(screen.getByRole('checkbox', { name: 'Hold notifications overnight' })).toBeChecked();
});
