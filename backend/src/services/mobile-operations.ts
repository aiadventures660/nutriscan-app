import { Response } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { getSupabase } from '../config/supabase.js';
import { AuthenticatedRequest } from '../types/index.js';

export async function bridge(action: string, body?: object, query: Record<string, string> = {}): Promise<globalThis.Response | null> {
  const base = process.env.NUTRISCAN_ADMIN_BRIDGE_URL;
  const key = body || action === 'ticket' ? process.env.NUTRISCAN_ADMIN_INTAKE_KEY : process.env.NUTRISCAN_ADMIN_CONFIG_KEY;
  if (!base || !key) return null;
  const url = new URL(base);
  const local = url.protocol === 'http:' && env.NODE_ENV !== 'production' && ['127.0.0.1', 'localhost'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !local) || url.username || url.password) return null;
  url.searchParams.set('resource', action);
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
  const response = await fetch(url, {
    method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(4500),
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return response;
}

const intake = z.object({
  kind: z.enum(['feedback', 'ai-reports', 'tickets']),
  submission: z.string().uuid(),
  title: z.string().trim().min(1).max(180),
  details: z.string().trim().min(1).max(4000),
  category: z.string().trim().min(1).max(160),
  contentId: z.string().trim().max(160).optional(),
});

export async function submitMobileIntake(req: AuthenticatedRequest, res: Response): Promise<void> {
  const request = intake.safeParse(req.body);
  if (!request.success || !req.user || (request.data.kind === 'ai-reports' && !request.data.contentId)) {
    res.status(400).json({ error: 'Invalid submission' });
    return;
  }

  const report = request.data;
  try {
    if (process.env.NUTRISCAN_ADMIN_BRIDGE_URL || process.env.NUTRISCAN_ADMIN_INTAKE_KEY) {
      const response = await bridge('intake', { ...report, reporter: req.user.id });
      if (!response?.ok) throw new Error('Admin intake unavailable');
    } else {
      const { error } = await getSupabase().from('mobile_operation_submissions').upsert({
        reporter_id: req.user.id,
        submission_id: report.submission,
        kind: report.kind,
        title: report.title,
        details: report.details,
        category: report.category,
        content_id: report.contentId ?? null,
      }, { onConflict: 'reporter_id,submission_id', ignoreDuplicates: true })
        .abortSignal(AbortSignal.timeout(4000));
      if (error) throw error;
    }
    res.status(202).json({ accepted: true });
  } catch {
    res.status(503).json({ error: 'Submission service unavailable' });
  }
}
