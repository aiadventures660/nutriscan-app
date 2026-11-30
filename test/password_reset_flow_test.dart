import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nutriscan/screens/reset_password_screen.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('Password Reset & Recovery Flow Tests (No OTP)', () {
    testWidgets('ForgotPasswordScreen renders email field, send link button, and no OTP input', (tester) async {
      tester.view.physicalSize = const Size(1080, 2400);
      tester.view.devicePixelRatio = 2.0;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });

      await tester.pumpWidget(
        const MaterialApp(
          home: ForgotPasswordScreen(
            initialEmail: 'user@example.com',
          ),
        ),
      );

      // Verify title & description
      expect(find.text('Forgot Password'), findsOneWidget);
      expect(find.textContaining('Enter the email address associated with your NutriScan account'), findsOneWidget);

      // Verify prefilled email input
      expect(find.text('user@example.com'), findsOneWidget);

      // Verify Send Reset Link button
      expect(find.text('Send Reset Link'), findsOneWidget);
      expect(find.text('Back to Login'), findsOneWidget);

      // Ensure NO OTP inputs or references
      expect(find.textContaining('6-digit'), findsNothing);
      expect(find.textContaining('code'), findsNothing);
    });

    testWidgets('UpdatePasswordScreen renders password fields and update button', (tester) async {
      tester.view.physicalSize = const Size(1080, 2400);
      tester.view.devicePixelRatio = 2.0;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });

      await tester.pumpWidget(
        const MaterialApp(
          home: UpdatePasswordScreen(),
        ),
      );

      // Verify title & prompts
      expect(find.text('Set New Password'), findsOneWidget);
      expect(find.text('Choose a New Password'), findsOneWidget);

      // Verify password fields
      expect(find.text('New password (min 8 chars)'), findsOneWidget);
      expect(find.text('Confirm new password'), findsOneWidget);
      expect(find.text('Update Password'), findsOneWidget);

      // Ensure NO OTP inputs or references
      expect(find.textContaining('6-digit'), findsNothing);
    });
  });
}
