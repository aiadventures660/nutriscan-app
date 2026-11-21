import { Response, NextFunction } from 'express';
import { getSupabase } from '../config/supabase.js';
import { db } from '../services/db.service.js';
import { AuthenticatedRequest } from '../types/index.js';
import { logger } from '../utils/logger.js';

/**
 * Pure Supabase Authentication Middleware for NutriScan Pro.
 * Cryptographically verifies Supabase JWT access tokens via GoTrue server API,
 * maps authenticated Supabase user UUIDs to internal public.profiles.id (UUID),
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

    // 1. Direct lookup by supabase_user_id
    let profile = await db.getProfileBySupabaseId(supabaseUserId);

    // 2. Cryptographic account linkage for existing historical profiles
    if (!profile && sbUser.email) {
      const isVerified =
        sbUser.email_confirmed_at != null ||
        sbUser.app_metadata?.provider === 'google' ||
        (Array.isArray(sbUser.identities) && sbUser.identities.some((i: any) => i.provider === 'google'));

      if (isVerified) {
        const existingProfile = await db.getProfileByEmail(sbUser.email);
        if (existingProfile) {
          // Anti-hijacking guard: reject if profile is already claimed by another Supabase ID
          if (existingProfile.supabaseUserId && existingProfile.supabaseUserId !== supabaseUserId) {
            logger.warn('Rejected conflicting Supabase identity mapping', {
              profileId: existingProfile.id,
              existing: existingProfile.supabaseUserId,
              attempted: supabaseUserId,
            });
            res.status(409).json({
              success: false,
              error: 'Conflict',
              message: 'This account is already linked to another Supabase identity.',
            });
            return;
          }

          const proofType =
            sbUser.app_metadata?.provider === 'google' ? 'verified_oauth_sub' : 'email_otp_verified';
          await db.linkSupabaseIdentity(existingProfile.id, supabaseUserId, proofType, {
            email: sbUser.email,
            provider: sbUser.app_metadata?.provider || 'email',
          });
          logger.info(
            `Safely linked existing profile ${existingProfile.id} (${existingProfile.email}) to Supabase user ${supabaseUserId} via ${proofType}`
          );
          profile = existingProfile;
        }
      }
    }

    // 3. New Supabase user bootstrap
    if (!profile) {
      logger.info(`Bootstrapping new profile for Supabase user: ${supabaseUserId}`);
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
      clerkUserId: profile.clerkUserId || null,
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
