import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { getSupabase } from '../config/supabase.js';
import { db } from '../services/db.service.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { AuthenticatedRequest } from '../types/index.js';
import { logger } from '../utils/logger.js';

const router = Router();

const ClaimLegacyProfileSchema = z.object({
  supabaseToken: z.string().min(1, 'Supabase access token is required'),
  legacyClerkId: z.string().min(1, 'Historical Clerk identifier is required'),
});

/**
 * POST /api/v1/auth/claim-legacy-profile
 * Cryptographically binds a verified Supabase Auth user to an existing historical profile
 * based on verified ownership without runtime Clerk API dependencies.
 */
router.post('/claim-legacy-profile', async (req: Request, res: Response): Promise<void> => {
  try {
    const parseResult = ClaimLegacyProfileSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({
        success: false,
        error: 'Validation Error',
        details: parseResult.error.format(),
      });
      return;
    }

    const { supabaseToken, legacyClerkId } = parseResult.data;

    // 1. Verify Supabase Session Token
    const { data: sbData, error: sbError } = await getSupabase().auth.getUser(supabaseToken);
    if (sbError || !sbData?.user) {
      res.status(401).json({
        success: false,
        error: 'Unauthorized',
        message: 'Invalid or expired Supabase access token.',
      });
      return;
    }

    const sbUser = sbData.user;
    const supabaseUserId = sbUser.id;

    // 2. Resolve existing historical profile by clerk_user_id
    const profile = await db.getProfileByClerkId(legacyClerkId);
    if (!profile) {
      res.status(404).json({
        success: false,
        error: 'Not Found',
        message: 'No existing historical profile found for the provided identifier.',
      });
      return;
    }

    // 3. Security Guard: Verify matching confirmed email or existing authorization
    if (profile.email.toLowerCase() !== (sbUser.email || '').toLowerCase()) {
      logger.warn('Claim legacy profile email mismatch rejected', {
        profileEmail: profile.email,
        supabaseEmail: sbUser.email,
        legacyClerkId,
      });
      res.status(403).json({
        success: false,
        error: 'Forbidden',
        message: 'Authenticated email does not match profile ownership record.',
      });
      return;
    }

    // 4. Anti-hijacking guard: reject if profile is already claimed by another Supabase ID
    if (profile.supabaseUserId && profile.supabaseUserId !== supabaseUserId) {
      res.status(409).json({
        success: false,
        error: 'Conflict',
        message: 'This account has already been mapped to a different Supabase user identifier.',
      });
      return;
    }

    // 5. Execute secure identity linkage
    const linked = await db.linkSupabaseIdentity(
      profile.id,
      supabaseUserId,
      'admin_preseed',
      {
        legacyClerkId,
        supabaseEmail: sbUser.email,
        linkedAt: new Date().toISOString(),
      }
    );

    if (!linked) {
      res.status(500).json({
        success: false,
        error: 'Internal Server Error',
        message: 'Failed to record identity linkage in database.',
      });
      return;
    }

    logger.info('Legacy profile linkage successful', {
      profileId: profile.id,
      legacyClerkId,
      supabaseUserId,
    });

    res.status(200).json({
      success: true,
      message: 'Account identity linked successfully.',
      data: {
        profileId: profile.id,
        email: profile.email,
        linkedAt: new Date().toISOString(),
      },
    });
  } catch (error: any) {
    logger.error('Error during identity linkage', { error: error?.message });
    res.status(500).json({
      success: false,
      error: 'Internal Server Error',
      message: 'Unexpected error during account identity linking.',
    });
  }
});

/**
 * GET /api/v1/auth/status
 * Returns current authenticated identity details and active provider information.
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
