import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

type JsonRecord = Record<string, any>;
type Fetcher = (input: string | URL, init?: RequestInit) => Promise<Response>;

interface CacheEntry {
  expiresAt: number;
  value: unknown;
}

interface NutrientValues {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
  sugar: number;
  sodium: number;
  vitaminsAndMinerals: Array<{ name: string; amount: string; dailyValue: string }>;
}

const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<unknown>>();
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const MISSING_TTL_MS = 10 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 5000;
const MAX_CACHE_ENTRIES = 300;

const nutrientAliases: Record<keyof Omit<NutrientValues, 'vitaminsAndMinerals'>, string[]> = {
  calories: ['energy', 'energy (atwater general factors)', 'energy (kcal)'],
  protein: ['protein'],
  carbs: ['carbohydrate, by difference', 'carbohydrate'],
  fat: ['total lipid (fat)', 'total fat'],
  fiber: ['fiber, total dietary', 'dietary fiber'],
  sugar: ['sugars, total including nlea', 'total sugars', 'sugars'],
  sodium: ['sodium, na', 'sodium'],
};

const micronutrientNames = new Set([
  'calcium, ca', 'iron, fe', 'magnesium, mg', 'phosphorus, p', 'potassium, k',
  'zinc, zn', 'copper, cu', 'manganese, mn', 'selenium, se',
  'vitamin c, total ascorbic acid', 'vitamin a, rae', 'vitamin d (d2 + d3)',
  'vitamin e (alpha-tocopherol)', 'vitamin k (phylloquinone)', 'thiamin',
  'riboflavin', 'niacin', 'pantothenic acid', 'vitamin b-6', 'folate, total',
  'choline, total',
].map((name) => name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()));

function normalizedName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function cacheKey(url: string): string {
  const parsed = new URL(url);
  parsed.searchParams.delete('api_key');
  return parsed.toString();
}

function nutrientNumber(foodNutrients: JsonRecord[], names: string[]): { amount: number; unit: string } | null {
  const accepted = new Set(names.map(normalizedName));
  const match = foodNutrients.find((entry) => {
    const name = normalizedName(String(
      entry.nutrient?.name ?? entry.nutrientName ?? entry.name ?? ''
    ));
    return accepted.has(name);
  });
  const rawAmount = match?.amount ?? match?.value;
  const amount = rawAmount == null || rawAmount === '' ? Number.NaN : Number(rawAmount);
  if (!Number.isFinite(amount)) return null;
  return { amount, unit: String(match?.nutrient?.unitName ?? match?.unitName ?? 'g') };
}

function scale(amount: number | null, factor: number): number {
  return amount == null ? 0 : Number((amount * factor).toFixed(2));
}

function parseFdcNutrients(foodNutrients: JsonRecord[], factor: number): NutrientValues {
  const read = (key: keyof typeof nutrientAliases) => {
    const values = nutrientNumber(foodNutrients, nutrientAliases[key]);
    if (!values) return 0;
    const amount = values.unit.toLowerCase() === 'kj' && key === 'calories'
      ? values.amount / 4.184
      : values.amount;
    return scale(amount, factor);
  };
  const micros = foodNutrients
    .map((entry) => {
      const name = String(entry.nutrient?.name ?? entry.nutrientName ?? entry.name ?? '');
      const amount = Number(entry.amount ?? entry.value);
      const unit = String(entry.nutrient?.unitName ?? entry.unitName ?? '');
      if (!micronutrientNames.has(normalizedName(name)) || !Number.isFinite(amount) || amount <= 0) return null;
      return {
        name,
        amount: `${scale(amount, factor)} ${unit}`.trim(),
        dailyValue: '',
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  return {
    calories: read('calories'),
    protein: read('protein'),
    carbs: read('carbs'),
    fat: read('fat'),
    fiber: read('fiber'),
    sugar: read('sugar'),
    sodium: read('sodium'),
    vitaminsAndMinerals: micros,
  };
}

function nameMatchScore(query: string, candidate: string): number {
  const q = normalizedName(query);
  const c = normalizedName(candidate);
  if (!q || !c) return 0;
  if (q === c || c.includes(q)) return 1;
  const compositeDish = /\b(salad|bowl|sandwich|pizza|soup|curry|pasta|casserole|biryani|stir fry|meal|wrap|burger|burrito|sushi|lasagna)\b/i;
  if (compositeDish.test(query)) return 0;
  const modifiers = new Set(['raw', 'cooked', 'fresh', 'red', 'green', 'medium', 'large', 'small', 'whole', 'sliced', 'organic', 'boiled']);
  const tokens = (value: string) => value.split(' ')
    .filter((word) => word.length > 2)
    .map((word) => word.endsWith('s') ? word.slice(0, -1) : word);
  const qTokens = new Set(tokens(q).filter((word) => !modifiers.has(word)));
  const cTokens = new Set(tokens(c));
  if (qTokens.size === 0) return 0;
  const overlap = [...qTokens].filter((word) => cTokens.has(word)).length;
  return overlap / qTokens.size;
}

export class FoodDatabaseService {
  constructor(
    private readonly apiKey = env.USDA_API_KEY,
    private readonly fetcher: Fetcher = fetch,
  ) {}

  get usdaConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  private async getJson(key: string, url: string): Promise<unknown | null> {
    const existing = cache.get(key);
    if (existing && existing.expiresAt > Date.now()) return existing.value;
    if (existing) cache.delete(key);
    const pending = inFlight.get(key);
    if (pending) return pending;

    const request = (async () => {
      try {
        const response = await this.fetcher(url, {
          headers: { Accept: 'application/json', 'User-Agent': 'NutriScan/1.0 (food nutrition lookup)' },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        if (response.status === 404) {
          this.store(key, null, MISSING_TTL_MS);
          return null;
        }
        if (response.status === 429) {
          logger.warn('Food database rate limit reached');
          this.store(key, null, MISSING_TTL_MS);
          return null;
        }
        if (!response.ok) {
          logger.warn('Food database request failed', { status: response.status });
          return null;
        }
        const value = await response.json();
        this.store(key, value, CACHE_TTL_MS);
        return value;
      } catch {
        logger.warn('Food database request timed out or failed');
        return null;
      } finally {
        inFlight.delete(key);
      }
    })();
    inFlight.set(key, request);
    return request;
  }

  private store(key: string, value: unknown, ttl: number): void {
    if (cache.size >= MAX_CACHE_ENTRIES) {
      const firstKey = cache.keys().next().value;
      if (firstKey) cache.delete(firstKey);
    }
    cache.set(key, { value, expiresAt: Date.now() + ttl });
  }

  async searchUsda(query: string, limit = 10): Promise<JsonRecord[]> {
    if (!this.apiKey || !query.trim()) return [];
    const params = new URLSearchParams({
      query: query.trim().slice(0, 120),
      pageSize: String(Math.max(1, Math.min(20, limit))),
      dataType: 'Foundation,SR Legacy',
      api_key: this.apiKey,
    });
    const url = `https://api.nal.usda.gov/fdc/v1/foods/search?${params}`;
    const key = `usda-search:${cacheKey(url)}`;
    const result = await this.getJson(key, url) as JsonRecord | null;
    if (Array.isArray(result?.foods) && result.foods.length === 0) {
      this.store(key, result, MISSING_TTL_MS);
    }
    return Array.isArray(result?.foods) ? result.foods : [];
  }

  async matchUsda(query: string): Promise<JsonRecord | null> {
    const foods = await this.searchUsda(query, 10);
    let best: JsonRecord | null = null;
    let bestScore = 0;
    for (const food of foods) {
      const score = nameMatchScore(query, String(food.description ?? ''));
      if (score > bestScore) {
        best = food;
        bestScore = score;
      }
    }
    return bestScore >= 0.6 ? best : null;
  }

  usdaFoodNutrition(food: JsonRecord, grams = 100): JsonRecord {
    const perUnitFactor = Math.max(0, grams) / 100;
    return {
      foodName: String(food.description ?? ''),
      fdcId: food.fdcId,
      servingSize: `${Math.round(grams)} g`,
      unitWeightGrams: grams,
      ...parseFdcNutrients(Array.isArray(food.foodNutrients) ? food.foodNutrients : [], perUnitFactor),
      nutritionSource: 'USDA FoodData Central',
      isEstimate: false,
      disclaimer: 'Nutrient values are calculated from the USDA FoodData Central record for the AI-estimated portion weight. Food identity and portion weight may be approximate.',
    };
  }

  async barcodeProduct(barcode: string): Promise<JsonRecord | null> {
    const url = `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(barcode)}.json?fields=code,status,product_name,brands,quantity,serving_size,serving_quantity,nutriments,ingredients_text,ingredients_text_en,allergens_tags,allergens,image_front_url,nova_group`;
    const key = `off-barcode:${barcode}`;
    const result = await this.getJson(key, url) as JsonRecord | null;
    if (!result || result.status !== 1 || !result.product || typeof result.product !== 'object') {
      this.store(key, null, MISSING_TTL_MS);
      return null;
    }
    return this.mapOpenFoodFacts(result.product as JsonRecord, barcode);
  }

  private mapOpenFoodFacts(product: JsonRecord, barcode: string): JsonRecord {
    const n = (product.nutriments ?? {}) as JsonRecord;
    const servingGrams = Number(product.serving_quantity);
    const factor = Number.isFinite(servingGrams) && servingGrams > 0 ? servingGrams / 100 : 1;
    const get = (base: string, serving: string, fallbackFactor = factor) => {
      const fromServing = n[serving] == null || n[serving] === ''
        ? Number.NaN
        : Number(n[serving]);
      if (Number.isFinite(fromServing)) return Number(fromServing.toFixed(2));
      const per100 = n[base] == null || n[base] === ''
        ? Number.NaN
        : Number(n[base]);
      return Number.isFinite(per100) ? scale(per100, fallbackFactor) : 0;
    };
    const allergens = Array.isArray(product.allergens_tags)
      ? product.allergens_tags.map((value: unknown) => String(value).replace(/^en:/, '').replace(/-/g, ' '))
      : String(product.allergens ?? '').split(',').map((value: string) => value.trim()).filter(Boolean);
    const vitaminsAndMinerals = Object.entries(n)
      .filter(([key, value]) => /_(?:100g|serving)$/.test(key) && /(vitamin|calcium|iron|magnesium|potassium|zinc|folate)/i.test(key) && Number(value) > 0)
      .filter(([key]) => key.endsWith('_serving') || !Object.prototype.hasOwnProperty.call(n, key.replace(/_100g$/, '_serving')))
      .map(([key, value]) => ({
        name: key.replace(/_(?:100g|serving)$/, '').replace(/-/g, ' '),
        amount: `${Number((Number(value) * (key.endsWith('_100g') ? factor : 1)).toFixed(2))} ${key.includes('_ug_') ? 'μg' : 'mg'}`,
        dailyValue: '',
      }));
    return {
      foodName: String(product.product_name ?? product.brands ?? `Packaged food (${barcode})`),
      barcode,
      servingSize: String(product.serving_size ?? (servingGrams > 0 ? `${servingGrams} g` : '100 g')),
      unitWeightGrams: servingGrams > 0 ? servingGrams : 100,
      calories: get('energy-kcal_100g', 'energy-kcal_serving'),
      protein: get('proteins_100g', 'proteins_serving'),
      carbs: get('carbohydrates_100g', 'carbohydrates_serving'),
      fat: get('fat_100g', 'fat_serving'),
      fiber: get('fiber_100g', 'fiber_serving'),
      sugar: get('sugars_100g', 'sugars_serving'),
      sodium: get('sodium_100g', 'sodium_serving') * 1000,
      ingredients: String(product.ingredients_text_en ?? product.ingredients_text ?? '')
        .split(/[,;]+/).map((value: string) => value.trim()).filter(Boolean),
      allergens,
      vitaminsAndMinerals,
      novaGroup: Number(product.nova_group) || 0,
      imageUrl: typeof product.image_front_url === 'string' ? product.image_front_url : '',
      nutritionSource: 'Open Food Facts',
      isEstimate: false,
      disclaimer: 'Nutrition facts are from the Open Food Facts product record; serving values depend on the product label and may be incomplete.',
      recommendations: 'Product-label nutrition information from Open Food Facts. Check the package for the latest ingredient and allergen details.',
    };
  }
}

export const foodDatabaseService = new FoodDatabaseService();
