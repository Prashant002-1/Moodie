import express from 'express';
import { getRecommendations } from '../controllers/recommendationController';
import { authenticateToken } from '../middleware/auth';

const router = express.Router();
// Recommendations are built from what people wrote, so they are for people who are signed in.
router.post('/', authenticateToken, getRecommendations);

export default router;
