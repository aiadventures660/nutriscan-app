import assert from 'assert';
import { Response } from 'express';
import { aiController } from '../controllers/ai.controller.js';
import { aiService } from '../services/ai.service.js';
import { foodDatabaseService } from '../services/food-database.service.js';
import { storageService } from '../services/storage.service.js';
import {
  scanQuotaService,
  quotaDate,
  nextResetAt,
  ScanQuota,
} from '../services/scan-quota.service.js';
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

const quota = (used: number): ScanQuota => ({
  limit: 10,
  used,
  remaining: Math.max(0, 10 - used),
  resetsAt: '2026-12-03T18:30:00.000Z',
});

const foodResult = {
  foodName: 'Apple',
  itemCount: 1,
  unitName: 'apple',
  servingSize: '1 medium',
  unitWeightGrams: 180,
  calories: 95,
  protein: 0.5,
  carbs: 25,
  fat: 0.3,
  recommendations: [],
};

const nonFoodResult = { ...foodResult, foodName: 'Unrecognized item', unitWeightGrams: 0, calories: 0, protein: 0, carbs: 0, fat: 0 };

const textReq = (body: unknown) =>
  ({ body, user: { id: 'user-1' } }) as unknown as AuthenticatedRequest;

const imageReq = () =>
  ({
    body: {},
    user: { id: 'user-1' },
    file: {
      buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
      mimetype: 'image/jpeg',
      originalname: 'a.jpg',
    },
  }) as unknown as AuthenticatedRequest;

async function runTests(): Promise<void> {
  const svc = scanQuotaService as any;
  const ai = aiService as any;
  const food = foodDatabaseService as any;
  const storage = storageService as any;
  const originals = {
    reserve: svc.reserve,
    release: svc.release,
    status: svc.status,
    analyzeFoodText: ai.analyzeFoodText,
    analyzeFoodImage: ai.analyzeFoodImage,
    matchUsda: food.matchUsda,
    uploadFoodImage: storage.uploadFoodImage,
  };

  try {
    let reserveCalls = 0;
    let releaseCalls = 0;
    let aiCalls = 0;
    const reset = () => {
      reserveCalls = 0;
      releaseCalls = 0;
      aiCalls = 0;
    };
    svc.release = async () => {
      releaseCalls++;
      return quota(4);
    };
    food.matchUsda = async () => null;
    storage.uploadFoodImage = async () => ({ url: 'http://img/a.jpg', storagePath: 'a.jpg' });

    // Limit reached: text
    svc.reserve = async () => {
      reserveCalls++;
      return { status: 'limit_reached', quota: quota(10) };
    };
    ai.analyzeFoodText = async () => {
      aiCalls++;
      return foodResult;
    };
    ai.analyzeFoodImage = async () => {
      aiCalls++;
      return foodResult;
    };
    let res = createResponse();
    await aiController.analyzeText(textReq({ query: 'apple' }), res as unknown as Response);
    assert.strictEqual(res.statusCode, 429);
    assert.strictEqual(res.body?.code, 'daily_scan_limit');
    assert.strictEqual(res.body?.success, false);
    assert.ok(String(res.body?.message).includes('10'));
    assert.strictEqual(res.body?.data.remaining, 0);
    assert.strictEqual(aiCalls, 0);

    // Limit reached: image
    res = createResponse();
    await aiController.analyzeImage(imageReq(), res as unknown as Response);
    assert.strictEqual(res.statusCode, 429);
    assert.strictEqual(res.body?.code, 'daily_scan_limit');
    assert.strictEqual(aiCalls, 0);
    assert.strictEqual(releaseCalls, 0);

    // Success: no release, quota included
    reset();
    svc.reserve = async () => {
      reserveCalls++;
      return { status: 'reserved', quota: quota(3) };
    };
    res = createResponse();
    await aiController.analyzeText(textReq({ query: 'apple' }), res as unknown as Response);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(releaseCalls, 0);
    assert.deepStrictEqual(res.body?.quota, quota(3));

    res = createResponse();
    await aiController.analyzeImage(imageReq(), res as unknown as Response);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(releaseCalls, 0);
    assert.deepStrictEqual(res.body?.quota, quota(3));

    // AI throws: release once, error propagates
    reset();
    ai.analyzeFoodText = async () => {
      throw new Error('AI down');
    };
    await assert.rejects(
      () => aiController.analyzeText(textReq({ query: 'apple' }), createResponse() as unknown as Response),
      /AI down/
    );
    assert.strictEqual(releaseCalls, 1);

    reset();
    ai.analyzeFoodImage = async () => {
      throw new Error('AI down');
    };
    await assert.rejects(
      () => aiController.analyzeImage(imageReq(), createResponse() as unknown as Response),
      /AI down/
    );
    assert.strictEqual(releaseCalls, 1);

    // Non-food: release once, response carries the released quota
    reset();
    ai.analyzeFoodText = async () => nonFoodResult;
    res = createResponse();
    await aiController.analyzeText(textReq({ query: 'xyz' }), res as unknown as Response);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(releaseCalls, 1);
    assert.deepStrictEqual(res.body?.quota, quota(4));

    reset();
    ai.analyzeFoodImage = async () => nonFoodResult;
    res = createResponse();
    await aiController.analyzeImage(imageReq(), res as unknown as Response);
    assert.strictEqual(releaseCalls, 1);

    // Invalid body: rejected, no reserve
    reset();
    await assert.rejects(() =>
      aiController.analyzeText(textReq({ query: '' }), createResponse() as unknown as Response)
    );
    await assert.rejects(() =>
      aiController.analyzeText(textReq({}), createResponse() as unknown as Response)
    );
    assert.strictEqual(reserveCalls, 0);

    // Invalid image bytes: 400, no reserve
    const badImage = imageReq();
    (badImage.file as any).buffer = Buffer.from('not an image at all');
    res = createResponse();
    await aiController.analyzeImage(badImage, res as unknown as Response);
    assert.strictEqual(res.statusCode, 400);
    assert.strictEqual(reserveCalls, 0);

    // Fail open: unavailable storage proceeds uncounted
    reset();
    svc.reserve = async () => ({ status: 'unavailable' });
    ai.analyzeFoodText = async () => foodResult;
    res = createResponse();
    await aiController.analyzeText(textReq({ query: 'apple' }), res as unknown as Response);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body?.success, true);
    assert.ok(!('quota' in (res.body ?? {})));
    assert.strictEqual(releaseCalls, 0);

    // GET /ai/scan-quota
    svc.status = async () => quota(7);
    res = createResponse();
    await aiController.getScanQuota(textReq({}), res as unknown as Response);
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(res.body, {
      success: true,
      data: { limit: 10, used: 7, remaining: 3, resetsAt: '2026-12-03T18:30:00.000Z' },
    });

    // Date boundary at Asia/Kolkata midnight
    assert.strictEqual(quotaDate(new Date('2026-12-03T18:29:00Z')), '2026-12-03');
    assert.strictEqual(quotaDate(new Date('2026-12-03T18:30:00Z')), '2026-12-04');
    assert.strictEqual(
      new Date(nextResetAt(new Date('2026-12-03T10:00:00Z'))).getTime(),
      new Date('2026-12-03T18:30:00.000Z').getTime()
    );

    console.log('Scan quota tests passed.');
  } finally {
    svc.reserve = originals.reserve;
    svc.release = originals.release;
    svc.status = originals.status;
    ai.analyzeFoodText = originals.analyzeFoodText;
    ai.analyzeFoodImage = originals.analyzeFoodImage;
    food.matchUsda = originals.matchUsda;
    storage.uploadFoodImage = originals.uploadFoodImage;
  }
}

runTests().catch((error) => {
  console.error('Scan quota test failed:', error);
  process.exitCode = 1;
});
