import request from 'supertest';
import app from '../src/app';
import pool from '../src/config/database';

type Person = { id: number; username: string; cookie: string };
const get = (url: string, p: Person) => request(app).get(`/api${url}`).set('Cookie', p.cookie);
const send = (url: string, p: Person, body: object = {}, method: 'post' | 'patch' | 'put' | 'delete' = 'post') => request(app)[method](`/api${url}`).set('Cookie', p.cookie).set('X-Moodie-Request', '1').send(body);
const register = async (username: string): Promise<Person> => {
  const result = await request(app).post('/api/auth/register').set('X-Moodie-Request', '1').send({ username, email: `${username}@example.test`, password: 'tonight-test-password', acceptTerms: true, confirmAge: true });
  expect(result.status).toBe(201);
  return { id: Number(result.body.user.id), username, cookie: result.headers['set-cookie'][0].split(';')[0] };
};
const today = new Date().toISOString().slice(0, 10);
const shift = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const recommend = async (from: Person, to: Person, movieId: number, reason = 'This one is for you.') => {
  // Only someone you follow can send you a film.
  await pool.query('INSERT INTO follows(follower_id,followed_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [to.id, from.id]);
  return Number((await send('/suggestions', from, { origin: 'sent', movieId, recipientId: to.id, reason })).body.suggestion.id);
};
const inbox = async (p: Person) => (await get('/notifications', p)).body.notifications as { kind: string; title: string; body: string }[];

beforeEach(async () => {
  await pool.query('TRUNCATE users, movies, auth_attempts, moderation_actions RESTART IDENTITY CASCADE');
  await pool.query(`INSERT INTO movies(id,title,poster_path,runtime,tmdb_data) VALUES(10,'First','/a.jpg',101,'{"id":10}'),(11,'Second','/b.jpg',95,'{"id":11}'),
    (12,'Third','/c.jpg',NULL,'{"id":12}'),(13,'Fourth','/d.jpg',120,'{"id":13}')`);
});

describe('tonight', () => {
  it('deals films from what friends sent and what was saved, each with who it came through, and leaves out what was watched', async () => {
    const [viewer, friend] = [await register('tonight_viewer'), await register('tonight_friend')];
    await recommend(friend, viewer, 10, 'The ending made me think of you.');
    await recommend(friend, viewer, 11);
    expect((await send('/library/saved', viewer, { movieId: 12 })).status).toBeLessThan(300);
    await send('/library/saved', viewer, { movieId: 13 });
    await pool.query(`INSERT INTO diary_entries(user_id, movie_id, note, watched_on, visibility) VALUES ($1, 13, '', CURRENT_DATE, 'private')`, [viewer.id]);

    const dealt = await get(`/tonight?day=${today}`, viewer);
    expect(dealt.status).toBe(200);
    expect(dealt.body.pick).toBeNull();
    const films = dealt.body.films as { film: { id: number; runtime: number | null }; source: string; person: { username: string } | null; words: string; suggestion_id: number | null }[];
    expect(films.map(item => item.film.id).sort()).toEqual([10, 11, 12]);
    const first = films.find(item => item.film.id === 10)!;
    expect(first).toMatchObject({ source: 'friend', person: { username: 'tonight_friend' }, words: 'The ending made me think of you.' });
    expect(first.film.runtime).toBe(101);
    expect(films.find(item => item.film.id === 12)).toMatchObject({ source: 'saved', person: null, suggestion_id: null });
    // With ninety minutes to spare, the film known to run longer is left out; one whose length is not known stays.
    const short = await get(`/tonight?day=${today}&within=90`, viewer);
    expect(short.body.within).toBe(90);
    expect(short.body.films.map((item: { film: { id: number } }) => item.film.id).sort()).toEqual([12]);
    expect((await get(`/tonight?day=${today}&within=100`, viewer)).body.films.map((item: { film: { id: number } }) => item.film.id).sort()).toEqual([11, 12]);
    expect((await get(`/tonight?day=${today}&within=5`, viewer)).status).toBe(400);
    expect(dealt.body.within).toBeNull();
    // The same hand an hour later.
    expect((await get(`/tonight?day=${today}`, viewer)).body.films.map((item: { film: { id: number } }) => item.film.id)).toEqual(films.map(item => item.film.id));
  });

  it('keeps one choice a day, tells the sender only when asked to, and takes the word back with the choice', async () => {
    const [viewer, friend] = [await register('tonight_chooser'), await register('tonight_sender')];
    const first = await recommend(friend, viewer, 10, 'Watch it late.');
    const second = await recommend(friend, viewer, 11);

    const quiet = await send('/tonight/pick', viewer, { day: today, movieId: 10, suggestionId: first }, 'put');
    expect(quiet.status).toBe(200);
    expect(quiet.body.pick).toMatchObject({ film: { id: 10 }, told: false, can_tell: true, person: { username: 'tonight_sender' } });
    expect(quiet.body.films.map((item: { film: { id: number } }) => item.film.id)).not.toContain(10);
    expect((await inbox(friend)).filter(item => item.kind === 'tonight')).toEqual([]);

    const told = await send('/tonight/pick', viewer, { day: today, movieId: 10, suggestionId: first, tell: true }, 'put');
    expect(told.body.pick.told).toBe(true);
    const heard = (await inbox(friend)).filter(item => item.kind === 'tonight');
    expect(heard).toHaveLength(1);
    expect(heard[0].title).toBe('tonight_chooser is watching First tonight');
    expect(heard[0].body).toContain('Watch it late.');
    expect((await get('/today', viewer)).body.tonight.pick.film.id).toBe(10);

    // Changing to another film takes the first word back.
    await send('/tonight/pick', viewer, { day: today, movieId: 11, suggestionId: second }, 'put');
    expect((await inbox(friend)).filter(item => item.kind === 'tonight')).toEqual([]);
    expect((await pool.query('SELECT movie_id FROM tonight_picks WHERE user_id = $1', [viewer.id])).rows).toEqual([expect.objectContaining({ movie_id: 11 })]);

    const cleared = await send(`/tonight/pick?day=${today}`, viewer, {}, 'delete');
    expect(cleared.body.pick).toBeNull();
    expect(cleared.body.films.map((item: { film: { id: number } }) => item.film.id).sort()).toEqual([10, 11]);
  });

  it('refuses a recommendation that is not yours, a day that is over, and a film that does not exist', async () => {
    const [viewer, friend, other] = [await register('tonight_one'), await register('tonight_two'), await register('tonight_three')];
    const theirs = await recommend(friend, other, 10);
    expect((await send('/tonight/pick', viewer, { day: today, movieId: 10, suggestionId: theirs, tell: true }, 'put')).status).toBe(404);
    expect((await send('/tonight/pick', viewer, { day: shift(-3), movieId: 10 }, 'put')).status).toBe(409);
    expect((await send('/tonight/pick', viewer, { day: today, movieId: 999 }, 'put')).status).toBe(404);
    expect((await request(app).get('/api/tonight')).status).toBe(401);
  });

  it('asks about last night until the film is written about or the choice is taken back', async () => {
    const viewer = await register('tonight_after');
    await pool.query(`INSERT INTO tonight_picks(user_id, day, movie_id) VALUES ($1, $2::date, 10), ($1, $3::date, 11)`, [viewer.id, shift(-1), shift(-3)]);
    const asked = await get(`/tonight?day=${today}`, viewer);
    expect(asked.body.last).toMatchObject({ day: shift(-1), film: { id: 10 }, logged: false });
    expect((await get(`/today?day=${today}`, viewer)).body.tonight.last.film.id).toBe(10);

    await pool.query(`INSERT INTO diary_entries(user_id, movie_id, note, watched_on, visibility) VALUES ($1, 10, '', CURRENT_DATE, 'private')`, [viewer.id]);
    expect((await get(`/tonight?day=${today}`, viewer)).body.last).toMatchObject({ day: shift(-3), film: { id: 11 } });
    const gone = await send(`/tonight/pick?day=${shift(-3)}&today=${today}`, viewer, {}, 'delete');
    expect(gone.body.last).toBeNull();
    expect(gone.body.day).toBe(today);
  });
});
