import { Response, NextFunction } from 'express';
import { getSupabase } from '../config/supabase.js';
import { db } from '../services/db.service.js';
import { AuthenticatedRequest } from '../types/index.js';
import { logger } from '../utils/logger.js';

/**
 * Pure Supabase Authentication Middleware for NutriScan Pro.
 * Cryptographically verifies Supabase JWT access tokens via GoTrue API,
 * maps authenticated Supabase user UUIDs to dedicated public.profiles.id,
 * and enforces strict multi-tenant isolation across all routes.
 */
export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({
        success: false,
        error: 'Unauthorized',
        message: 'Missing or malformed Authorization header with Bearer token.',
      });
      return;
    }

    const token = authHeader.substring(7).trim();
    if (!token) {
      res.status(401).json({
        success: false,
        error: 'Unauthorized',
        message: 'Empty Bearer token provided.',
      });
      return;
    }

    // Cryptographically verify token with Supabase Auth
    const { data, error } = await getSupabase().auth.getUser(token);
    if (error || !data?.user) {
      logger.warn('Supabase token cryptographic verification failed', { error: error?.message });
      res.status(401).json({
        success: false,
        error: 'Unauthorized',
        message: 'Invalid, expired, or revoked Supabase session token.',
      });
      return;
    }

    const sbUser = data.user;
    const supabaseUserId = sbUser.id;

    // Server-Side Verification Enforcement: Reject unverified email/password accounts
    const isGoogleAuth =
      sbUser.app_metadata?.providers?.includes('google') ||
      sbUser.app_metadata?.provider === 'google';

    if (!isGoogleAuth && !sbUser.email_confirmed_at && sbUser.email) {
      logger.warn(`Access rejected for unconfirmed email: ${sbUser.email} (${supabaseUserId})`);
      res.status(403).json({
        success: false,
        error: 'Forbidden',
        code: 'email_not_confirmed',
        message: 'Please verify your email address before signing in. Check your inbox for the confirmation link.',
      });
      return;
    }

    // 1. Direct lookup by supabase_user_id
    let profile = await db.getProfileBySupabaseId(supabaseUserId);

    // 2. Fresh profile creation for new Supabase user
    if (!profile) {
      logger.info(`Creating fresh profile for Supabase user: ${supabaseUserId}`);
      const userEmail = sbUser.email || `${supabaseUserId}@user.nutriscan.app`;
      const name =
        sbUser.user_metadata?.full_name ||
        sbUser.user_metadata?.name ||
        userEmail.split('@')[0];
      const profileImageUrl =
        sbUser.user_metadata?.avatar_url || sbUser.user_metadata?.picture;

      profile = await db.createProfile({
        supabaseUserId,
        email: userEmail,
        name,
        profileImageUrl,
      });
    }

    // Attach verified user to request
    req.user = {
      id: profile.id,
      supabaseUserId,
      email: profile.email,
      name: profile.name || undefined,
      authProvider: 'supabase',
    };

    next();
  } catch (error: any) {
    logger.error('Authentication middleware unhandled error', { error: error?.message });
    res.status(500).json({
      success: false,
      error: 'Internal Server Error',
      message: 'Failed to authenticate request.',
    });
  }
}
