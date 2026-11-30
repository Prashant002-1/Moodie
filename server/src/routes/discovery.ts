import { getResponse, getPersonConnections } from '../controllers/discoveryController';
import { getSharedFilms } from '../controllers/sharedFilmsController';
import express from 'express';
import { addEntryComment, deleteEntryComment, getActivity, markActivitySeen, getCommunityPulse, getEntryComments, getFeed, getFilmEntries, getPeople, getPersonProfile, followPerson, likeEntry, removeLike, unfollowPerson } from '../controllers/discoveryController';
import { authenticateToken } from '../middleware/auth';

const router = express.Router();
router.get('/feed', authenticateToken, getFeed);
router.get('/activity', authenticateToken, getActivity);
router.post('/activity/seen', authenticateToken, markActivitySeen);
router.get('/pulse', authenticateToken, getCommunityPulse);
router.get('/films/:movieId', authenticateToken, getFilmEntries);
router.get('/people', authenticateToken, getPeople);
router.get('/people/:username/connections', authenticateToken, getPersonConnections);
router.get('/people/:username/shared', authenticateToken, getSharedFilms);
router.get('/people/:username', authenticateToken, getPersonProfile);
router.post('/people/:personId/follow', authenticateToken, followPerson);
router.delete('/people/:personId/follow', authenticateToken, unfollowPerson);
router.post('/entries/:entryId/like', authenticateToken, likeEntry);
router.delete('/entries/:entryId/like', authenticateToken, removeLike);
router.get('/entries/:entryId/comments', authenticateToken, getEntryComments);
router.post('/entries/:entryId/comments', authenticateToken, addEntryComment);
router.delete('/comments/:commentId', authenticateToken, deleteEntryComment);

router.get('/entries/:entryId', authenticateToken, getResponse);

export default router;
