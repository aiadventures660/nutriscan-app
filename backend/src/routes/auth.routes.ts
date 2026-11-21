import { Router, Response } from 'express';
import { requireAuth } from '../middleware/auth.middleware.js';
import { AuthenticatedRequest } from '../types/index.js';

const router = Router();

/**
 * GET /api/v1/auth/status
 * Returns current authenticated Supabase identity details.
 */
router.get('/status', requireAuth, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  res.status(200).json({
    success: true,
    data: {
      user: req.user,
      authenticated: true,
      timestamp: new Date().toISOString(),
    },
  });
});

export default router;
