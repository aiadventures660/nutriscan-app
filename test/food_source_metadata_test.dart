import 'package:flutter_test/flutter_test.dart';
import 'package:nutriscan/models/food_models.dart';

void main() {
  test(
    'nutrition source and estimate status survive saved scan round-trips',
    () {
      final scan = ScanData(
        foodName: 'Apple',
        nutritionInfo: 'Calories: 95 kcal, Protein: 0.5g',
        healthScore: 'Good',
        recommendations: 'A balanced snack.',
        vitaminsAndMinerals: const [],
        imagePath: '',
        nutritionSource: 'USDA FoodData Central',
        isEstimate: false,
      );

      final restored = ScanData.fromJson(scan.toJson());

      expect(restored.nutritionSource, 'USDA FoodData Central');
      expect(restored.isEstimate, isFalse);
      expect(restored.copyWith(isEstimate: true).isEstimate, isTrue);
    },
  );
}
