import { Response } from 'express';
import { z } from 'zod';
import { aiService } from '../services/ai.service.js';
import { foodDatabaseService } from '../services/food-database.service.js';
import { storageService } from '../services/storage.service.js';
import { scanQuotaService, ScanQuota } from '../services/scan-quota.service.js';
import { AuthenticatedRequest } from '../types/index.js';

const analyzeTextSchema = z.object({
  query: z
    .string()
    .trim()
    .min(1, 'Query or meal description is required')
    .max(500, 'Query exceeds maximum limit of 500 characters'),
});

const mealPlanSchema = z.object({
  targetCalories: z.number().positive().max(10000),
  targetProtein: z.number().nonnegative().max(1000),
  dietaryStyle: z.string().trim().min(1).max(100),
});

const foodSearchSchema = z.object({
  query: z.string().trim().min(2).max(120),
});

const nutritionCoachSchema = z.object({
  foodName: z.string().trim().min(1).max(120),
  nutritionInfo: z.string().trim().min(1).max(1000),
  healthScore: z.string().trim().max(80),
  question: z.string().trim().min(1).max(500),
});

const nutritionTipsSchema = z.object({
  count: z.number().int().min(1).max(6).default(6),
  category: z.string().trim().min(1).max(60).optional(),
  recentFoods: z.array(z.string().trim().min(1).max(100)).max(5).default([]),
});

const curatedNutritionTips = [
  {
    id: 'hydration',
    title: 'Make hydration easy',
    description: 'Keep water nearby and drink when you feel thirsty throughout the day.',
    category: 'Hydration',
  },
  {
    id: 'colorful-plates',
    title: 'Add color to meals',
    description: 'Including different colorful fruits and vegetables can add variety to meals.',
    category: 'Nutrition',
  },
  {
    id: 'balanced-snacks',
    title: 'Build a satisfying snack',
    description: 'Pair a fruit or grain with a source of protein or healthy fat for a filling snack.',
    category: 'Balanced Eating',
  },
  {
    id: 'whole-grains',
    title: 'Try a whole grain',
    description: 'Oats, brown rice, and whole-grain breads are convenient ways to add fiber.',
    category: 'Fiber',
  },
  {
    id: 'regular-meals',
    title: 'Choose a steady meal rhythm',
    description: 'Regular meals and snacks can help support energy and concentration.',
    category: 'Meal Planning',
  },
  {
    id: 'enjoy-food',
    title: 'Enjoy a variety of foods',
    description: 'A flexible mix of foods can make everyday eating both nourishing and enjoyable.',
    category: 'Nutrition',
  },
];

function isValidImageFile(buffer: Buffer): boolean {
  if (!buffer || buffer.length < 12) return false;
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return true;
  // PNG: 89 50 4E 47
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return true;
  // GIF: GIF87a or GIF89a
  if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46) return true;
  // WEBP: RIFF....WEBP
  if (
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  )
    return true;
  // HEIF / HEIC: bytes 4-8 are 'ftyp'
  if (buffer.subarray(4, 8).toString('ascii') === 'ftyp') return true;

  return false;
}

function limitMessage(limit: number): string {
  return `You've used today's ${limit} scans. They reset at midnight.`;
}

/** An analysis counts only when it identified real food with nutrition values. */
function isCountableAnalysis(a: {
  foodName?: string;
  unitWeightGrams?: number;
  calories?: number;
  protein?: number;
  carbs?: number;
  fat?: number;
} | null | undefined): boolean {
  if (!a || !a.foodName) return false;
  if (/^(unrecognized|unknown food|non-food)/i.test(a.foodName)) return false;
  if (!(Number(a.unitWeightGrams) > 0)) return false;
  const total =
    Number(a.calories || 0) + Number(a.protein || 0) + Number(a.carbs || 0) + Number(a.fat || 0);
  return total > 0;
}

export class AIController {
  private async enrichWithFoodDatabase(analysis: Awaited<ReturnType<typeof aiService.analyzeFoodText>>) {
    if (analysis.unitWeightGrams <= 0 ||
        /^(unrecognized|unknown food|non-food)/i.test(analysis.foodName)) {
      return { ...analysis, nutritionSource: 'AI estimate' };
    }

    const food = await foodDatabaseService.matchUsda(analysis.foodName);
    if (!food) {
      return {
        ...analysis,
        nutritionSource: 'AI estimate',
        isEstimate: true,
        disclaimer: 'No sufficiently close USDA food record was found. Nutrition values are AI-generated estimates and may be inaccurate; verify with a product label or qualified professional.',
      };
    }
    return {
      ...analysis,
      ...foodDatabaseService.usdaFoodNutrition(food, analysis.unitWeightGrams),
      foodName: analysis.foodName,
      itemCount: analysis.itemCount,
      unitName: analysis.unitName,
      servingSize: analysis.servingSize,
      unitWeightGrams: analysis.unitWeightGrams,
      recommendations: analysis.recommendations,
    };
  }

  async analyzeImage(req: AuthenticatedRequest, res: Response): Promise<void> {
    const userId = req.user!.id;
    if (!req.file) {
      res.status(400).json({
        success: false,
        error: 'Bad Request',
        message: 'Food image file is required for visual analysis.',
      });
      return;
    }

    // Defense-in-depth: Validate magic bytes to prevent masqueraded executable/HTML uploads
    if (!isValidImageFile(req.file.buffer)) {
      res.status(400).json({
        success: false,
        error: 'Bad Request',
        message: 'Invalid file content. Uploaded file is not a supported image format.',
      });
      return;
    }

    const rawHint = req.body.hint || req.body.foodHint;
    const foodHint = typeof rawHint === 'string' ? rawHint.trim().slice(0, 200) : undefined;

    // Reserve one daily scan only after the request is validated.
    const reservation = await scanQuotaService.reserve(userId);
    if (reservation.status === 'limit_reached') {
      this.sendLimitReached(res, reservation.quota);
      return;
    }
    let reserved = reservation.status === 'reserved';
    let quota: ScanQuota | undefined = reservation.status === 'reserved' ? reservation.quota : undefined;
    const releaseOnce = async () => {
      if (!reserved) return;
      reserved = false;
      quota = (await scanQuotaService.release(userId)) ?? undefined;
    };

    try {
      // 1. Upload image securely to Supabase Storage or local secure folder
      const uploadResult = await storageService.uploadFoodImage(
        userId,
        req.file.buffer,
        req.file.mimetype,
        req.file.originalname
      );

      // 2. Perform AI Vision nutritional estimation
      const estimate = await aiService.analyzeFoodImage(
        req.file.buffer,
        req.file.mimetype,
        foodHint
      );
      if (!isCountableAnalysis(estimate)) {
        await releaseOnce();
      }
      const analysis = await this.enrichWithFoodDatabase(estimate);

      // Attach uploaded image URL to the result
      analysis.imageUrl = uploadResult.url;

      res.json({
        success: true,
        data: {
          ...analysis,
          imageUrl: uploadResult.url,
          storagePath: uploadResult.storagePath,
        },
        message: 'Food image analyzed successfully with database-backed nutrition when a close food record is available.',
        ...(quota ? { quota } : {}),
      });
    } catch (error) {
      await releaseOnce();
      throw error;
    }
  }

  private sendLimitReached(res: Response, quota: ScanQuota): void {
    res.status(429).json({
      success: false,
      code: 'daily_scan_limit',
      message: limitMessage(quota.limit),
      data: {
        limit: quota.limit,
        used: quota.used,
        remaining: 0,
        resetsAt: quota.resetsAt,
      },
    });
  }

  async getScanQuota(req: AuthenticatedRequest, res: Response): Promise<void> {
    const quota = await scanQuotaService.status(req.user!.id);
    if (!quota) {
      res.status(503).json({
        success: false,
        message: 'Scan quota is temporarily unavailable.',
      });
      return;
    }
    res.json({ success: true, data: quota });
  }

  async generateMealPlan(req: AuthenticatedRequest, res: Response): Promise<void> {
    const input = mealPlanSchema.parse(req.body);
    const meals = await aiService.generateMealPlan(input);
    if (meals === null) {
      res.status(503).json({
        success: false,
        message: 'AI meal planning is temporarily unavailable. Please try again.',
      });
      return;
    }
    res.json({ success: true, data: { meals } });
  }

  async generateNutritionCoachReply(req: AuthenticatedRequest, res: Response): Promise<void> {
    const input = nutritionCoachSchema.parse(req.body);
    const answer = await aiService.generateNutritionCoachReply(input);
    if (answer === null) {
      res.status(503).json({
        success: false,
        message: 'Nutrition coaching is temporarily unavailable. Please try again.',
      });
      return;
    }
    res.json({ success: true, data: { answer } });
  }

  async generateNutritionTips(req: AuthenticatedRequest, res: Response): Promise<void> {
    const input = nutritionTipsSchema.parse(req.body);
    const generated = await aiService.generateNutritionTips(input);
    const tips = generated?.map((tip, index) => ({
      id: `ai_${Date.now()}_${index}`,
      ...tip,
    }));
    if (tips?.length) {
      res.json({ success: true, data: { tips } });
      return;
    }

    const categoryTips = input.category
      ? curatedNutritionTips.filter(
          (tip) => tip.category.toLowerCase() === input.category!.toLowerCase()
        )
      : [];
    const fallbackTips = categoryTips.length > 0 ? categoryTips : curatedNutritionTips;
    res.json({
      success: true,
      data: { tips: fallbackTips.slice(0, input.count) },
    });
  }

  async analyzeText(req: AuthenticatedRequest, res: Response): Promise<void> {
    const validated = analyzeTextSchema.parse(req.body);
    const userId = req.user!.id;

    const reservation = await scanQuotaService.reserve(userId);
    if (reservation.status === 'limit_reached') {
      this.sendLimitReached(res, reservation.quota);
      return;
    }
    let reserved = reservation.status === 'reserved';
    let quota: ScanQuota | undefined = reservation.status === 'reserved' ? reservation.quota : undefined;
    const releaseOnce = async () => {
      if (!reserved) return;
      reserved = false;
      quota = (await scanQuotaService.release(userId)) ?? undefined;
    };

    try {
      const estimate = await aiService.analyzeFoodText(validated.query);
      if (!isCountableAnalysis(estimate)) {
        await releaseOnce();
      }
      const analysis = await this.enrichWithFoodDatabase(estimate);

      res.json({
        success: true,
        data: analysis,
        message: 'Nutritional estimates retrieved successfully.',
        ...(quota ? { quota } : {}),
      });
    } catch (error) {
      await releaseOnce();
      throw error;
    }
  }
  async searchFoods(req: AuthenticatedRequest, res: Response): Promise<void> {
    const { query } = foodSearchSchema.parse(req.query);
    if (!foodDatabaseService.usdaConfigured) {
      res.status(503).json({
        success: false,
        message: 'USDA food search is not configured. Set USDA_API_KEY on the backend.',
      });
      return;
    }
    const foods = await foodDatabaseService.searchUsda(query);
    res.json({
      success: true,
      data: foods.map((food) => foodDatabaseService.usdaFoodNutrition(food, 100)),
    });
  }

  async lookupBarcode(req: AuthenticatedRequest, res: Response): Promise<void> {
    const barcode = z.string().regex(/^\d{8,14}$/).safeParse(req.params.barcode);
    if (!barcode.success) {
      res.status(400).json({ success: false, message: 'A valid product barcode is required.' });
      return;
    }
    const product = await foodDatabaseService.barcodeProduct(barcode.data);
    if (!product) {
      res.status(404).json({ success: false, message: 'No Open Food Facts product record was found.' });
      return;
    }
    res.json({ success: true, data: product });
  }
}

export const aiController = new AIController();
