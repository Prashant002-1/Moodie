import request from 'supertest';
import app from '../src/app';

describe('Current HTTP contract', () => {
  it('exposes the diary API health boundary', async () => {
    const response = await request(app).get('/api/health');
    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Moodie diary API is running');
  });

  it('does not expose the removed user-movie API', async () => {
    const response = await request(app).get('/api/user-movies');
    expect(response.status).toBe(404);
  });

  it('does not expose the removed emotion-mapping API', async () => {
    const response = await request(app).get('/api/emotion-mappings/1');
    expect(response.status).toBe(404);
  });

  it('protects the diary route', async () => {
    const response = await request(app).get('/api/diary');
    expect(response.status).toBe(401);
  });

  it('builds recommendations only for people who are signed in', async () => {
    const response = await request(app).post('/api/recommendations').set('X-Moodie-Request', '1').send({ signal: { happy: 2 } });
    expect(response.status).toBe(401);
  });

  it('shows what people wrote only to people who are signed in', async () => {
    // "Everyone" on a response means everyone on Moodie. Without an account nothing of anyone's is readable.
    for (const path of ['/feed', '/feed?limit=0', '/pulse', '/people', '/people/someone', '/people/someone/connections', '/films/1', '/entries/1', '/entries/1/comments']) {
      expect((await request(app).get(`/api/discovery${path}`)).status).toBe(401);
    }
  });

  it('uses likes instead of the retired reaction route', async () => {
    const oldRoute = await request(app).post('/api/discovery/entries/1/reaction').set('X-Moodie-Request', '1');
    const likeRoute = await request(app).post('/api/discovery/entries/1/like').set('X-Moodie-Request', '1');
    expect(oldRoute.status).toBe(404);
    expect(likeRoute.status).toBe(401);
  });

  it('protects response comments', async () => {
    const response = await request(app).post('/api/discovery/entries/1/comments').set('X-Moodie-Request', '1').send({ body: 'This stayed with me too.' });
    expect(response.status).toBe(401);
  });
});
