import assert from 'assert';
import { FoodDatabaseService } from '../services/food-database.service.js';

async function runFoodDatabaseTests(): Promise<void> {
  let usdaCalls = 0;
  const usda = new FoodDatabaseService('test-key', async () => {
    usdaCalls += 1;
    return new Response(JSON.stringify({
      foods: [{
        fdcId: 167782,
        description: 'Apples, raw, with skin',
        foodNutrients: [
          { nutrientName: 'Energy', unitName: 'kcal', value: 52 },
          { nutrientName: 'Protein', unitName: 'g', value: 0.26 },
          { nutrientName: 'Carbohydrate, by difference', unitName: 'g', value: 13.81 },
          { nutrientName: 'Vitamin C, total ascorbic acid', unitName: 'mg', value: 4.6 },
        ],
      }],
    }), { status: 200 });
  });

  const [resultsA, resultsB] = await Promise.all([
    usda.searchUsda('red apple'),
    usda.searchUsda('red apple'),
  ]);
  assert.strictEqual(usdaCalls, 1, 'Concurrent USDA searches should share one request');
  assert.strictEqual(resultsA.length, 1);
  assert.strictEqual(resultsB.length, 1);
  const match = await usda.matchUsda('red apple');
  assert.ok(match, 'A close USDA match should be selected');
  const portion = usda.usdaFoodNutrition(match!, 91);
  assert.strictEqual(portion.calories, 47.32);
  assert.strictEqual(portion.protein, 0.24);
  assert.strictEqual(portion.nutritionSource, 'USDA FoodData Central');
  assert.strictEqual(portion.isEstimate, false);
  assert.strictEqual(
    (portion.vitaminsAndMinerals as Array<{ name: string }>)[0].name,
    'Vitamin C, total ascorbic acid',
  );

  let offCalls = 0;
  const off = new FoodDatabaseService('', async () => {
    offCalls += 1;
    return new Response(JSON.stringify({
      status: 1,
      product: {
        product_name: 'Sample oat drink',
        serving_size: '1 glass (200 ml)',
        serving_quantity: 200,
        nutriments: {
          'energy-kcal_100g': 46,
          proteins_100g: 1,
          carbohydrates_100g: 6.7,
          fat_100g: 1.5,
          sodium_100g: 0.04,
          'vitamin-c_100g': 6,
        },
        ingredients_text: 'water, oats, sunflower oil',
        allergens_tags: ['en:oats'],
        nova_group: 3,
      },
    }), { status: 200 });
  });
  const [productA, productB] = await Promise.all([
    off.barcodeProduct('0123456789012'),
    off.barcodeProduct('0123456789012'),
  ]);
  assert.strictEqual(offCalls, 1, 'Concurrent barcode lookups should share one request');
  assert.strictEqual(productA?.calories, 92);
  assert.strictEqual(productA?.protein, 2);
  assert.strictEqual(productA?.sodium, 80);
  assert.deepStrictEqual(productA?.ingredients, ['water', 'oats', 'sunflower oil']);
  assert.deepStrictEqual(productA?.allergens, ['oats']);
  assert.deepStrictEqual(productA?.vitaminsAndMinerals, [
    { name: 'vitamin c', amount: '12 mg', dailyValue: '' },
  ]);
  assert.strictEqual(productB?.nutritionSource, 'Open Food Facts');
  assert.strictEqual(productB?.isEstimate, false);

  let rateLimitedCalls = 0;
  const limited = new FoodDatabaseService('test-key', async () => {
    rateLimitedCalls += 1;
    return new Response('{}', { status: 429 });
  });
  await limited.searchUsda('rate limited item');
  await limited.searchUsda('rate limited item');
  assert.strictEqual(rateLimitedCalls, 1, 'Rate-limited lookups should be briefly cached');
}

runFoodDatabaseTests()
  .then(() => console.log('✓ USDA and Open Food Facts tests passed'))
  .catch((error: unknown) => {
    console.error('✗ Food database tests failed', error);
    process.exitCode = 1;
  });
