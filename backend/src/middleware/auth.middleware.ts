import { Response, NextFunction } from 'express';
import { clerkClient, verifyClerkSessionToken, VerifiedClerkToken } from '../config/clerk.js';
import { getSupabase } from '../config/supabase.js';
import { db } from '../services/db.service.js';
import { AuthenticatedRequest } from '../types/index.js';
import { logger } from '../utils/logger.js';

/**
 * Universal Authentication Middleware for NutriScan Pro.
 * Supports both Clerk session tokens (primary) and Supabase Auth JWTs (fallback/legacy).
 * Maps authenticated user IDs to dedicated public.profiles.id,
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

    // 1. First attempt Clerk session token verification
    let clerkToken: VerifiedClerkToken | null = null;
    try {
      clerkToken = await verifyClerkSessionToken(token);
    } catch (_) {
      // Not a valid Clerk token, will attempt Supabase next
    }

    if (clerkToken && clerkToken.sub) {
      const clerkUserId = clerkToken.sub;
      let profile = await db.getProfileByClerkId(clerkUserId);

      if (!profile) {
        logger.info(`Bootstrapping new database profile for Clerk user: ${clerkUserId}`);
        let email = clerkToken.email;
        let name: string | undefined;
        let profileImageUrl: string | undefined;

        try {
          const clerkUser = await clerkClient.users.getUser(clerkUserId);
          if (clerkUser) {
            email = clerkUser.emailAddresses?.[0]?.emailAddress || email;
            const firstName = clerkUser.firstName || '';
            const lastName = clerkUser.lastName || '';
            name = `${firstName} ${lastName}`.trim() || undefined;
            profileImageUrl = clerkUser.imageUrl || undefined;
          }
        } catch (clerkErr) {
          logger.warn('Could not fetch Clerk user details during bootstrap', { clerkErr });
        }

        profile = await db.createProfile({
          clerkUserId,
          email: email || `${clerkUserId}@user.nutriscan.app`,
          name,
          profileImageUrl,
        });
      }

      req.user = {
        id: profile.id,
        clerkUserId,
        supabaseUserId: profile.supabaseUserId || undefined,
        email: profile.email,
        name: profile.name || undefined,
        authProvider: 'clerk',
      };

      next();
      return;
    }

    // 2. Fallback to Supabase GoTrue JWT verification
    const { data, error } = await getSupabase().auth.getUser(token);
    if (error || !data?.user) {
      logger.warn('Token cryptographic verification failed (neither Clerk nor Supabase)', {
        error: error?.message,
      });
      res.status(401).json({
        success: false,
        error: 'Unauthorized',
        message: 'Invalid, expired, or revoked session token.',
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

    let profile = await db.getProfileBySupabaseId(supabaseUserId);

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

    req.user = {
      id: profile.id,
      supabaseUserId,
      clerkUserId: profile.clerkUserId?.startsWith('user_') ? profile.clerkUserId : undefined,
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
