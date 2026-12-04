import { Router } from 'express';
import { aiController } from '../controllers/ai.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { uploadSingleImage } from '../middleware/upload.middleware.js';
import { aiRateLimiter } from '../middleware/rateLimiter.js';

const router = Router();

router.use(requireAuth);
router.use(aiRateLimiter);

router.post('/analyze-image', uploadSingleImage.single('image'), (req, res, next) =>
  aiController.analyzeImage(req, res).catch(next)
);

router.post('/analyze-text', (req, res, next) =>
  aiController.analyzeText(req, res).catch(next)
);

router.get('/scan-quota', (req, res, next) =>
  aiController.getScanQuota(req, res).catch(next)
);

router.get('/foods/search', (req, res, next) =>
  aiController.searchFoods(req, res).catch(next)
);

router.get('/barcode/:barcode', (req, res, next) =>
  aiController.lookupBarcode(req, res).catch(next)
);

router.post('/meal-plan', (req, res, next) =>
  aiController.generateMealPlan(req, res).catch(next)
);

router.post('/coach', (req, res, next) =>
  aiController.generateNutritionCoachReply(req, res).catch(next)
);

router.post('/tips', (req, res, next) =>
  aiController.generateNutritionTips(req, res).catch(next)
);

export default router;
