import assert from 'assert';
import { Response } from 'express';
import { aiController } from '../controllers/ai.controller.js';
import { aiService } from '../services/ai.service.js';
import { AuthenticatedRequest } from '../types/index.js';

type MockResponse = {
  statusCode: number;
  body?: Record<string, any>;
  status(code: number): Response;
  json(payload: Record<string, any>): Response;
};

function createResponse(): MockResponse {
  const response: MockResponse = {
    statusCode: 200,
    status(code) {
      response.statusCode = code;
      return response as unknown as Response;
    },
    json(payload) {
      response.body = payload;
      return response as unknown as Response;
    },
  };
  return response;
}

async function runTests(): Promise<void> {
  const originalTips = aiService.generateNutritionTips;
  const originalCoach = aiService.generateNutritionCoachReply;

  try {
    aiService.generateNutritionTips = async () => null;
    const tipsResponse = createResponse();
    await aiController.generateNutritionTips(
      { body: { count: 2, category: 'Hydration' } } as AuthenticatedRequest,
      tipsResponse as unknown as Response
    );
    assert.strictEqual(tipsResponse.statusCode, 200);
    assert.strictEqual(tipsResponse.body?.data.tips.length, 1);
    assert.strictEqual(tipsResponse.body?.data.tips[0].category, 'Hydration');

    const invalidTipsResponse = createResponse();
    await assert.rejects(() =>
      aiController.generateNutritionTips(
        { body: { count: 7 } } as AuthenticatedRequest,
        invalidTipsResponse as unknown as Response
      )
    );

    aiService.generateNutritionCoachReply = async () => null;
    const unavailableCoachResponse = createResponse();
    await aiController.generateNutritionCoachReply(
      {
        body: {
          foodName: 'Oatmeal',
          nutritionInfo: 'Calories: 150 kcal',
          healthScore: 'Good',
          question: 'What nutrients does this provide?',
        },
      } as AuthenticatedRequest,
      unavailableCoachResponse as unknown as Response
    );
    assert.strictEqual(unavailableCoachResponse.statusCode, 503);

    aiService.generateNutritionCoachReply = async () =>
      'Oatmeal provides carbohydrates and fiber.';
    const coachResponse = createResponse();
    await aiController.generateNutritionCoachReply(
      {
        body: {
          foodName: 'Oatmeal',
          nutritionInfo: 'Calories: 150 kcal',
          healthScore: 'Good',
          question: 'What nutrients does this provide?',
        },
      } as AuthenticatedRequest,
      coachResponse as unknown as Response
    );
    assert.strictEqual(coachResponse.statusCode, 200);
    assert.strictEqual(
      coachResponse.body?.data.answer,
      'Oatmeal provides carbohydrates and fiber.'
    );

    console.log('AI coach and tips endpoint tests passed.');
  } finally {
    aiService.generateNutritionTips = originalTips;
    aiService.generateNutritionCoachReply = originalCoach;
  }
}

runTests().catch((error) => {
  console.error('AI endpoint test failed:', error);
  process.exitCode = 1;
});
