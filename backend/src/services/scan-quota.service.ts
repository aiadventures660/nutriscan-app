import { env } from '../config/env.js';
import { getSupabase, isSupabaseConfigured } from '../config/supabase.js';
import { logger } from '../utils/logger.js';

export interface ScanQuota {
  limit: number;
  used: number;
  remaining: number;
  resetsAt: string;
}

/** Result of a reservation attempt. */
export type ReserveResult =
  | { status: 'reserved'; quota: ScanQuota }
  | { status: 'limit_reached'; quota: ScanQuota }
  /** Quota storage unavailable; the scan proceeds uncounted. */
  | { status: 'unavailable' };

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const dateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Current calendar date (YYYY-MM-DD) in Asia/Kolkata. */
export function quotaDate(now: Date = new Date()): string {
  return dateFormatter.format(now);
}

/** ISO (UTC) time of the next midnight in Asia/Kolkata (UTC+05:30, no DST). */
export function nextResetAt(now: Date = new Date()): string {
  const istMs = now.getTime() + IST_OFFSET_MS;
  const nextIstMidnight = (Math.floor(istMs / DAY_MS) + 1) * DAY_MS;
  return new Date(nextIstMidnight - IST_OFFSET_MS).toISOString();
}

function buildQuota(used: number, now: Date = new Date()): ScanQuota {
  const limit = env.DAILY_SCAN_LIMIT;
  const safeUsed = Math.max(0, used);
  return {
    limit,
    used: safeUsed,
    remaining: Math.max(0, limit - safeUsed),
    resetsAt: nextResetAt(now),
  };
}

function asCount(data: unknown): number | null {
  return typeof data === 'number' && Number.isFinite(data) ? data : null;
}

export const scanQuotaService = {
  /** Takes one scan for today. Fails open when storage is unavailable. */
  async reserve(profileId: string): Promise<ReserveResult> {
    if (!isSupabaseConfigured()) {
      logger.warn('Scan quota not enforced: Supabase is not configured');
      return { status: 'unavailable' };
    }
    try {
      const now = new Date();
      const { data, error } = await getSupabase().rpc('reserve_scan', {
        p_profile: profileId,
        p_date: quotaDate(now),
        p_limit: env.DAILY_SCAN_LIMIT,
      });
      if (error) throw error;
      if (data === null || data === undefined) {
        return { status: 'limit_reached', quota: buildQuota(env.DAILY_SCAN_LIMIT, now) };
      }
      const used = asCount(data);
      if (used === null) throw new Error('Unexpected reserve_scan result');
      return { status: 'reserved', quota: buildQuota(used, now) };
    } catch (err: any) {
      logger.warn(`Scan quota reserve failed; allowing scan uncounted: ${err?.message || err}`);
      return { status: 'unavailable' };
    }
  },

  /** Gives one scan back. Returns the updated quota, or null if unavailable. */
  async release(profileId: string): Promise<ScanQuota | null> {
    if (!isSupabaseConfigured()) return null;
    try {
      const now = new Date();
      const { data, error } = await getSupabase().rpc('release_scan', {
        p_profile: profileId,
        p_date: quotaDate(now),
      });
      if (error) throw error;
      const used = asCount(data);
      return used === null ? null : buildQuota(used, now);
    } catch (err: any) {
      logger.warn(`Scan quota release failed: ${err?.message || err}`);
      return null;
    }
  },

  /** Today's quota, or null if unavailable. */
  async status(profileId: string): Promise<ScanQuota | null> {
    if (!isSupabaseConfigured()) return null;
    try {
      const now = new Date();
      const { data, error } = await getSupabase().rpc('scan_usage_today', {
        p_profile: profileId,
        p_date: quotaDate(now),
      });
      if (error) throw error;
      const used = asCount(data);
      return used === null ? null : buildQuota(used, now);
    } catch (err: any) {
      logger.warn(`Scan quota status failed: ${err?.message || err}`);
      return null;
    }
  },
};
