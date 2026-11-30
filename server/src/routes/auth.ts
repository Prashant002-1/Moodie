import express from 'express';
import { authenticateToken } from '../middleware/auth';
import { register, login, logout, me, updateProfile, updatePreferences, changePassword, recover, deleteAccount, exportData, rateLimitAuth, requirements, listSessions, endSessions } from '../controllers/authController';

const router = express.Router();
router.post('/register', rateLimitAuth, register);
router.post('/login', rateLimitAuth, login);
router.post('/recover', rateLimitAuth, recover);
router.post('/logout', logout);
router.get('/requirements', requirements);
router.get('/me', authenticateToken, me);
router.get('/sessions', authenticateToken, listSessions);
router.delete('/sessions/:id', authenticateToken, endSessions);
router.patch('/profile', authenticateToken, updateProfile);
router.patch('/preferences', authenticateToken, updatePreferences);
router.post('/password', authenticateToken, rateLimitAuth, changePassword);
router.get('/export', authenticateToken, rateLimitAuth, exportData);
router.delete('/account', authenticateToken, rateLimitAuth, deleteAccount);
export default router;
