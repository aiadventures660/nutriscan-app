import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nutriscan/screens/verify_email_screen.dart';
import 'package:nutriscan/screens/auth_screen.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('Email Verification Link Flow & Screen Tests', () {
    testWidgets('VerifyEmailScreen renders header, description, and user email', (tester) async {
      tester.view.physicalSize = const Size(1080, 2400);
      tester.view.devicePixelRatio = 2.0;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });

      const testEmail = 'alex.nutrition@example.com';
      bool backToLoginTapped = false;

      await tester.pumpWidget(
        MaterialApp(
          home: VerifyEmailScreen(
            email: testEmail,
            onBackToLogin: () {
              backToLoginTapped = true;
            },
          ),
        ),
      );

      // Verify title & description
      expect(find.text('Verify Your Email'), findsOneWidget);
      expect(
        find.textContaining("We've sent a verification link to your email address"),
        findsOneWidget,
      );

      // Verify email display
      expect(find.text(testEmail), findsOneWidget);

      // Verify buttons
      expect(find.text('Open Email App'), findsOneWidget);
      expect(find.text("I've Verified My Email"), findsOneWidget);
      expect(find.textContaining('Resend email in'), findsOneWidget);
      expect(find.text('Back to Login'), findsOneWidget);

      // Tap Back to Login after scrolling it into view
      await tester.ensureVisible(find.text('Back to Login'));
      await tester.tap(find.text('Back to Login'));
      await tester.pumpAndSettle();
      expect(backToLoginTapped, isTrue);
    });

    testWidgets('VerifyEmailScreen resend cooldown button states', (tester) async {
      await tester.pumpWidget(
        const MaterialApp(
          home: VerifyEmailScreen(
            email: 'test@example.com',
          ),
        ),
      );

      // Initially cooldown is active (60 seconds)
      expect(find.textContaining('Resend email in 60s'), findsOneWidget);

      // Advance clock by 5 seconds
      await tester.pump(const Duration(seconds: 5));
      expect(find.textContaining('Resend email in 55s'), findsOneWidget);
    });

    test('AuthScreen error parser handles email_not_confirmed correctly', () {
      final unconfirmedError = Exception('Email not confirmed');
      final parsed = AuthScreen.parseAuthError(unconfirmedError);
      expect(parsed, contains('Please verify your email address before signing in'));
    });

    testWidgets('EmailVerifiedSuccessScreen renders checkmark, email badge, and continue button', (tester) async {
      bool continueTapped = false;
      await tester.pumpWidget(
        MaterialApp(
          home: EmailVerifiedSuccessScreen(
            email: 'verified.user@nutriscan.ai',
            onContinue: () {
              continueTapped = true;
            },
          ),
        ),
      );

      expect(find.text('Email Verified Successfully!'), findsOneWidget);
      expect(find.text('verified.user@nutriscan.ai'), findsOneWidget);
      expect(find.text('Continue to NutriScan'), findsOneWidget);

      await tester.tap(find.text('Continue to NutriScan'));
      await tester.pump();
      expect(continueTapped, isTrue);
    });
  });
}
