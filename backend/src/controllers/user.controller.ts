import { Response } from 'express';
import { db } from '../services/db.service.js';
import { clerkClient } from '../config/clerk.js';
import { AuthenticatedRequest } from '../types/index.js';
import { getSupabase } from '../config/supabase.js';
import { storageService } from '../services/storage.service.js';
import { logger } from '../utils/logger.js';

export class UserController {
  async exportData(req: AuthenticatedRequest, res: Response): Promise<void> {
    const userId = req.user!.id;
    const exportBundle = await db.exportUserData(userId);

    res.setHeader('Content-Type', 'application/json');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="nutriscan_export_${Date.now()}.json"`
    );
    res.json({
      success: true,
      data: exportBundle,
    });
  }

  async deleteAccount(req: AuthenticatedRequest, res: Response): Promise<void> {
    const { id, clerkUserId, supabaseUserId, authProvider } = req.user!;
    const activeIdentityExists = authProvider === 'clerk'
      ? Boolean(clerkUserId)
      : authProvider === 'supabase' && Boolean(supabaseUserId);

    if (!activeIdentityExists) {
      res.status(409).json({
        success: false,
        message: 'Your sign-in identity could not be confirmed. Contact support to complete deletion.',
      });
      return;
    }

    if (supabaseUserId) {
      const { error } = await getSupabase().auth.admin.getUserById(supabaseUserId);
      this.checkSupabaseAuthError('preflight', error);
    }

    await storageService.deleteUserStorage(id);

    // Keep the active sign-in usable for retries until associated data is removed.
    if (authProvider === 'clerk' && supabaseUserId) {
      await this.deleteSupabaseIdentity(supabaseUserId);
    }
    if (authProvider === 'supabase' && clerkUserId) {
      await this.deleteClerkIdentity(clerkUserId);
    }

    await db.deleteUserAccount(id);

    if (authProvider === 'clerk' && clerkUserId) {
      await this.deleteClerkIdentity(clerkUserId);
    }
    if (authProvider === 'supabase' && supabaseUserId) {
      await this.deleteSupabaseIdentity(supabaseUserId);
    }

    res.json({
      success: true,
      message: 'Account and associated nutrition data permanently deleted.',
    });
  }

  private async deleteClerkIdentity(userId: string): Promise<void> {
    try {
      await clerkClient.users.deleteUser(userId);
    } catch (error) {
      if ((error as { status?: number })?.status !== 404) {
        throw new Error('Clerk account deletion could not be confirmed.');
      }
    }
  }

  private async deleteSupabaseIdentity(userId: string): Promise<void> {
    const { error } = await getSupabase().auth.admin.deleteUser(userId);
    if (error?.status === 404 && error.code === 'user_not_found') return;
    this.checkSupabaseAuthError('delete', error);
  }

  private checkSupabaseAuthError(
    operation: 'preflight' | 'delete',
    error: { status?: number; code?: string } | null,
  ): void {
    if (!error) return;
    logger.warn('Supabase Auth account deletion failed', {
      operation,
      status: error.status,
      code: error.code,
    });
    throw new Error('Supabase account deletion could not be confirmed.');
  }

  async getFavorites(req: AuthenticatedRequest, res: Response): Promise<void> {
    const userId = req.user!.id;
    const favorites = await db.getFavoriteMeals(userId);
    res.json({
      success: true,
      data: favorites,
    });
  }

  async addFavorite(req: AuthenticatedRequest, res: Response): Promise<void> {
    const userId = req.user!.id;
    const meal = req.body;
    if (!meal || !meal.name) {
      res.status(400).json({ success: false, error: 'Bad Request', message: 'Meal data is required' });
      return;
    }

    const fav = await db.addFavoriteMeal(userId, meal);
    res.status(201).json({
      success: true,
      data: fav,
      message: 'Meal added to favorites',
    });
  }

  async removeFavorite(req: AuthenticatedRequest, res: Response): Promise<void> {
    const userId = req.user!.id;
    const favoriteId = String(req.params.id);

    const removed = await db.removeFavoriteMeal(userId, favoriteId);
    if (!removed) {
      res.status(404).json({ success: false, error: 'Not Found', message: 'Favorite not found' });
      return;
    }

    res.json({
      success: true,
      message: 'Favorite removed successfully',
    });
  }
}

export const userController = new UserController();
