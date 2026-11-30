import request from 'supertest';
import app from '../src/app';
import pool from '../src/config/database';
import { objectionable, objectionableName, REFUSED } from '../src/services/screening';

const post = (url: string, cookie?: string) => { const r = request(app).post(`/api${url}`).set('X-Moodie-Request', '1'); return cookie ? r.set('Cookie', cookie) : r; };
const join = async (username: string) => {
  const result = await post('/auth/register').send({ username, email: `${username}@example.test`, password: 'screening-test-password', acceptTerms: true, confirmAge: true });
  return { status: result.status, error: result.body.error as string | undefined, id: Number(result.body.user?.id), cookie: result.headers['set-cookie']?.[0].split(';')[0] as string };
};
// Built from parts so this file does not spell the words out more than it must.
const slur = ['fag', 'got'].join(''), other = ['re', 'tard'].join('');
const feelings = { neutral: 0, happy: 1, sad: 0, angry: 0, fearful: 0, disgusted: 0, surprised: 0 };

beforeEach(async () => {
  await pool.query('TRUNCATE users, movies, auth_attempts, moderation_actions RESTART IDENTITY CASCADE');
  await pool.query(`INSERT INTO movies(id,title,tmdb_data) VALUES(10,'First','{"id":10}')`);
});

describe('what is refused before anyone else can read it', () => {
  it('catches a slur however it is dressed up, and leaves the language of films alone', () => {
    for (const text of [slur, slur.toUpperCase(), `you ${slur}s`, `what a ${other}.`, slur.replace('a', '4').replace('o', '0'), slur.split('').join(' '), slur.replace('a', 'aaaa'), slur.replace('a', 'á')]) {
      expect([text, objectionable(text)]).toEqual([text, true]);
    }
    // Films are about hard things, and people must be able to write about them. Ordinary words that contain a listed one are not caught.
    for (const text of ['A film about rape, murder and what follows.', 'Kill Bill is a blast.', 'The Niger delta.', 'A racoon steals the scene.', 'Spicy, pakistani wedding scene, a fagging system at the school',
      'It retarded the plot a little', 'Dykes hold back the sea', 'A chink in his armour', 'A Maine Coon', 'Scunthorpe', 'This was shit and I hated every damn minute.', 'I cried like an idiot', '', 'F A B']) {
      expect([text, objectionable(text)]).toEqual([text, false]);
    }
    expect(objectionable(null)).toBe(false);
    expect([objectionableName(`big_${slur}_99`), objectionableName('niger_fan'), objectionableName('fagin_fan'), objectionableName('cinephile')]).toEqual([true, false, false, false]);
  });

  it('refuses it in a username, a bio, a public response, a comment, a recommendation and a message, and never in a private entry', async () => {
    expect(await join(`the_${slur}`)).toMatchObject({ status: 400, error: 'Choose a different username.' });
    const writer = await join('writer'), friend = await join('friend');
    await pool.query('INSERT INTO follows(follower_id,followed_id) VALUES($1,$2)', [friend.id, writer.id]);
    const refused = (response: request.Response) => expect([response.status, response.body.error]).toEqual([400, REFUSED]);

    refused(await request(app).patch('/api/auth/profile').set('Cookie', writer.cookie).set('X-Moodie-Request', '1').send({ bio: `I am a ${slur}` }));
    const entry = (extra: object) => post('/diary', writer.cookie).send({ movieId: 10, watchedOn: '2026-07-01', emotions: feelings, ...extra });
    refused(await entry({ note: `Only a ${other} would like this.`, visibility: 'public' }));
    // A private entry is the person's own: nobody else reads it, so nothing is refused.
    const mine = await entry({ note: `Only a ${other} would like this.`, visibility: 'private' });
    expect(mine.status).toBe(201);
    // Making it public is judged with the words it already has; changing the words first lets it through.
    const edit = (body: object) => request(app).patch(`/api/diary/${mine.body.entry.id}`).set('Cookie', writer.cookie).set('X-Moodie-Request', '1').send(body);
    refused(await edit({ visibility: 'public' }));
    expect((await edit({ visibility: 'public', note: 'Not for me.' })).status).toBe(200);
    refused(await edit({ note: `A ${slur} film.` }));

    refused(await post(`/discovery/entries/${mine.body.entry.id}/comments`, friend.cookie).send({ body: `${slur}` }));
    expect((await post(`/discovery/entries/${mine.body.entry.id}/comments`, friend.cookie).send({ body: 'This one is brutal: murder, grief, the lot.' })).status).toBe(201);
    refused(await post('/suggestions', writer.cookie).send({ origin: 'sent', movieId: 10, recipientId: friend.id, reason: `Watch this, ${other}.` }));
    const sent = await post('/suggestions', writer.cookie).send({ origin: 'sent', movieId: 10, recipientId: friend.id, reason: 'Watch this.' });
    refused(await post(`/suggestions/${sent.body.suggestion.id}/messages`, friend.cookie).send({ body: `no, ${slur}`, clientRequestId: '11111111-1111-4111-8111-111111111111' }));
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM suggestion_messages')).rows[0].n).toBe(0);
  });
});
