import request from 'supertest';
import app from '../src/app';
import pool from '../src/config/database';
import { linkRules, withPreview } from '../src/routes/links';

type Person = { id: number; username: string; cookie: string };
const get = (url: string, p?: Person) => { const call = request(app).get(`/api${url}`); return p ? call.set('Cookie', p.cookie) : call; };
const send = (url: string, p: Person, body: object = {}, method: 'post' | 'delete' = 'post') => request(app)[method](`/api${url}`).set('Cookie', p.cookie).set('X-Moodie-Request', '1').send(body);
const register = async (username: string): Promise<Person> => {
  const result = await request(app).post('/api/auth/register').set('X-Moodie-Request', '1').send({ username, email: `${username}@example.test`, password: 'links-test-password', acceptTerms: true, confirmAge: true });
  expect(result.status).toBe(201);
  return { id: Number(result.body.user.id), username, cookie: result.headers['set-cookie'][0].split(';')[0] };
};
const make = async (sender: Person, movieId = 10, reason = 'The last scene is for you.') => (await send('/links', sender, { movieId, reason })).body.link as { id: number; token: string; path: string };

beforeEach(async () => {
  await pool.query('TRUNCATE users, movies, auth_attempts, moderation_actions RESTART IDENTITY CASCADE');
  await pool.query(`INSERT INTO movies(id,title,poster_path,overview,runtime,tmdb_data) VALUES(10,'First','/a.jpg','A film.',101,'{"id":10}'),(11,'Second','/b.jpg','',95,'{"id":11}')`);
});

describe('a recommendation as a link', () => {
  it('is read without an account: the sender, the film and their words, and nothing else', async () => {
    const sender = await register('link_sender');
    await pool.query(`INSERT INTO diary_entries(user_id, movie_id, note, visibility) VALUES ($1, 11, 'A private thought.', 'private')`, [sender.id]);
    const made = await send('/links', sender, { movieId: 10, reason: 'The last scene is for you.' });
    expect(made.status).toBe(201);
    expect(made.body.link.path).toBe(`/r/${made.body.link.token}`);
    expect(made.body.link.token).toMatch(/^[A-Za-z0-9_-]{24}$/);
    // Only a hash of the address is kept.
    expect((await pool.query('SELECT token_hash FROM recommendation_links')).rows[0].token_hash).not.toContain(made.body.link.token);

    const read = await get(`/links/open/${made.body.link.token}`);
    expect(read.status).toBe(200);
    expect(read.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(read.body).toEqual({ sender: { username: 'link_sender' }, film: { id: 10, title: 'First', release_date: null, poster_path: '/a.jpg', backdrop_path: null, runtime: 101, overview: 'A film.' },
      reason: 'The last scene is for you.', created_at: expect.any(String), yours: false, suggestion_id: null });
    expect(JSON.stringify(read.body)).not.toMatch(/example\.test|private thought|"id":\s*\d+,"username"/);
    expect((await get('/links/open/not-a-real-link-at-all-0000')).status).toBe(404);
    expect((await get('/links/open/x')).status).toBe(404);
    // Reading counts how many times, never who.
    expect((await get('/links', sender)).body.links).toEqual([expect.objectContaining({ id: made.body.link.id, state: 'open', opened: 1, accepted: 0, film: expect.objectContaining({ title: 'First' }) })]);
    expect(JSON.stringify((await get('/links', sender)).body)).not.toContain(made.body.link.token);
  });

  it('becomes an ordinary recommendation for someone who joins through it, who then follows the sender, once', async () => {
    const sender = await register('link_host'), guest = await register('link_guest');
    const link = await make(sender);
    expect((await request(app).post(`/api/links/open/${link.token}/accept`).set('X-Moodie-Request', '1')).status).toBe(401);
    const kept = await send(`/links/open/${link.token}/accept`, guest);
    expect(kept.status).toBe(201);
    expect(kept.body.suggestion).toMatchObject({ sender_username: 'link_host', recipient_username: 'link_guest', movie_id: 10, origin: 'sent', reason: 'The last scene is for you.', status: 'suggested' });
    expect((await pool.query('SELECT 1 FROM follows WHERE follower_id = $1 AND followed_id = $2', [guest.id, sender.id])).rowCount).toBe(1);
    // The guest is told about the film; the sender hears that someone follows them, with the film as the reason.
    expect((await get('/notifications', guest)).body.notifications.map((n: { kind: string }) => n.kind)).toEqual(['recommendation']);
    expect((await get('/notifications', sender)).body.notifications).toEqual([expect.objectContaining({ kind: 'follow', title: 'link_guest follows you', body: 'They kept First from your link.' })]);

    const again = await send(`/links/open/${link.token}/accept`, guest);
    expect(again.body.suggestion.id).toBe(kept.body.suggestion.id);
    expect((await pool.query('SELECT accepted FROM recommendation_links WHERE id = $1', [link.id])).rows[0].accepted).toBe(1);
    // Signed in, the link says it is already theirs, and the sender is told it is their own.
    expect((await get(`/links/open/${link.token}`, guest)).body.suggestion_id).toBe(kept.body.suggestion.id);
    expect((await get(`/links/open/${link.token}`, sender)).body.yours).toBe(true);
    expect((await send(`/links/open/${link.token}/accept`, sender)).status).toBe(400);
    // The reply has a place, as with any recommendation.
    expect((await get(`/suggestions/${kept.body.suggestion.id}`, sender)).status).toBe(200);
  });

  it('opens nothing once taken back, expired, or when its sender is blocked or removed', async () => {
    const sender = await register('link_owner'), other = await register('link_other'), third = await register('link_third');
    const first = await make(sender), second = await make(sender, 11, 'And this one.');
    expect((await send(`/links/${first.id}`, other, {}, 'delete')).status).toBe(404);
    expect((await send(`/links/${first.id}`, sender, {}, 'delete')).status).toBe(204);
    expect((await get(`/links/open/${first.token}`)).status).toBe(404);
    expect((await send(`/links/open/${first.token}/accept`, other)).status).toBe(404);
    expect((await get('/links', sender)).body.links.map((link: { state: string }) => link.state)).toEqual(['open', 'taken_back']);

    await pool.query('INSERT INTO user_blocks(blocker_id, blocked_id) VALUES ($1, $2)', [sender.id, other.id]);
    expect((await get(`/links/open/${second.token}`, other)).status).toBe(404);
    expect((await send(`/links/open/${second.token}/accept`, other)).status).toBe(404);
    expect((await get(`/links/open/${second.token}`, third)).status).toBe(200);

    await pool.query(`UPDATE recommendation_links SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 minute' WHERE id = $1`, [second.id]);
    expect((await get(`/links/open/${second.token}`)).status).toBe(404);
    expect((await get('/links', sender)).body.links[0].state).toBe('expired');

    const third_ = await make(sender, 11, 'Still open.');
    await pool.query(`INSERT INTO moderation_actions(target_kind, target_id, reason) VALUES ('person', $1, 'test')`, [sender.id]);
    expect((await get(`/links/open/${third_.token}`)).status).toBe(404);
  });

  it('refuses words that would be refused anywhere, a film that does not exist, and more people than a link allows', async () => {
    const sender = await register('link_maker');
    expect((await send('/links', sender, { movieId: 10, reason: '' })).status).toBe(400);
    expect((await send('/links', sender, { movieId: 999, reason: 'Watch it.' })).status).toBe(404);
    expect((await send('/links', sender, { movieId: 10, reason: 'Watch it.', recipientId: 4 })).status).toBe(400);
    expect((await request(app).post('/api/links').set('X-Moodie-Request', '1').send({ movieId: 10, reason: 'Watch it.' })).status).toBe(401);
    const link = await make(sender);
    await pool.query('UPDATE recommendation_links SET accepted = $2 WHERE id = $1', [link.id, linkRules.accepts]);
    const late = await register('link_late');
    const full = await send(`/links/open/${link.token}/accept`, late);
    expect(full.status).toBe(409);
    expect((await pool.query('SELECT 1 FROM follows WHERE follower_id = $1', [late.id])).rowCount).toBe(0);
  });

  it('lets the operator see a person\'s open links and take one down, on the record', async () => {
    process.env.OPERATOR_TOKEN = 'links-test-operator-token-0123456789abcdef';
    const operator = (method: 'get' | 'post', url: string) => request(app)[method](`/api/operator${url}`).set('Authorization', `Bearer ${process.env.OPERATOR_TOKEN}`).set('X-Moodie-Request', '1');
    const sender = await register('link_watched');
    const link = await make(sender, 10, 'Words anyone with the link can read.');
    const seen = await operator('get', '/people/link_watched');
    expect(seen.status).toBe(200);
    expect(seen.body.open_links).toEqual([expect.objectContaining({ id: link.id, film: 'First', reason: 'Words anyone with the link can read.' })]);
    expect((await operator('post', `/links/${link.id}/take-down`)).body).toEqual({ taken_down: link.id });
    expect((await get(`/links/open/${link.token}`)).status).toBe(404);
    expect((await operator('get', '/people/link_watched')).body.open_links).toEqual([]);
    expect((await operator('post', '/links/99999/take-down')).status).toBe(404);
    expect((await pool.query("SELECT detail FROM operator_log WHERE action = 'link.take_down'")).rows[0].detail).toEqual({ link: link.id });
    delete process.env.OPERATOR_TOKEN;
  });

  it('writes the film and the sender into the page a messaging app previews, with nothing that could run', () => {
    const page = '<html><head><title>Moodie</title>\n<meta name="description" content="Films and shows." />\n</head><body></body></html>';
    const shown = withPreview(page, { sender: 'hiro', title: 'Past "Lives" <script>', reason: 'For you & me.\n\n<img src=x onerror=alert(1)>', poster_path: '/k3waqV.jpg' });
    expect(shown).toContain('<title>hiro recommends Past &quot;Lives&quot; &lt;script&gt; · Moodie</title>');
    expect(shown).toContain('<meta property="og:description" content="For you &amp; me. &lt;img src=x onerror=alert(1)&gt;" />');
    expect(shown).toContain('<meta property="og:image" content="https://image.tmdb.org/t/p/w500/k3waqV.jpg" />');
    expect(shown).toContain('<meta name="robots" content="noindex, nofollow" />');
    expect(shown).not.toMatch(/<script>|<img /);
    // Artwork that is not a plain path is left out, and a link that opens nothing leaves the page as it was.
    expect(withPreview(page, { sender: 'a', title: 'b', reason: 'c', poster_path: '/x.jpg"><script>' })).not.toContain('og:image');
    expect(withPreview(page, null)).toContain('<title>Moodie</title>');
    expect(withPreview(page, null)).toContain('noindex');
  });
});
