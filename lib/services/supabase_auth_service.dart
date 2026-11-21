import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:google_sign_in/google_sign_in.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import '../config/api_config.dart';

/// Comprehensive Supabase Authentication Service
/// Handles Native Google Sign-In, Email/Password, Email OTP, Password Recovery,
/// and secure session lifecycle for NutriScan Pro.
class SupabaseAuthService {
  static final SupabaseAuthService _instance = SupabaseAuthService._internal();
  factory SupabaseAuthService() => _instance;
  static SupabaseAuthService get instance => _instance;

  SupabaseAuthService._internal();

  bool _isInitialized = false;
  bool get isInitialized => _isInitialized;

  SupabaseClient get client => Supabase.instance.client;
  GoTrueClient get auth => Supabase.instance.client.auth;

  User? get currentUser => _isInitialized ? auth.currentUser : null;
  Session? get currentSession => _isInitialized ? auth.currentSession : null;
  String? get accessToken => _isInitialized ? auth.currentSession?.accessToken : null;
  bool get isAuthenticated => currentSession != null && currentUser != null;

  Stream<AuthState> get onAuthStateChange => auth.onAuthStateChange;
  Stream<AuthState> get authStateChanges => auth.onAuthStateChange;

  /// Sign In with ID Token (e.g. Google)
  Future<AuthResponse> signInWithIdToken({
    required String idToken,
    String? accessToken,
    OAuthProvider provider = OAuthProvider.google,
  }) async {
    return await auth.signInWithIdToken(
      provider: provider,
      idToken: idToken,
      accessToken: accessToken,
    );
  }

  /// Initialize Supabase client
  Future<void> initialize() async {
    if (_isInitialized) return;
    try {
      await Supabase.initialize(
        url: ApiConfig.supabaseUrl,
        publishableKey: ApiConfig.supabaseAnonKey,
        authOptions: const FlutterAuthClientOptions(
          authFlowType: AuthFlowType.pkce,
        ),
      );
      _isInitialized = true;
      if (kDebugMode) {
        debugPrint('✅ SupabaseAuthService: Initialized with URL ${ApiConfig.supabaseUrl}');
      }
    } catch (e) {
      debugPrint('⚠️ SupabaseAuthService initialization notice: $e');
      _isInitialized = true; // Still marked initialized if already created
    }
  }

  /// Sign In with Email and Password
  Future<AuthResponse> signInWithPassword({
    required String email,
    required String password,
  }) async {
    try {
      final response = await auth.signInWithPassword(
        email: email.trim(),
        password: password,
      );
      return response;
    } on AuthException catch (e) {
      throw formatAuthException(e);
    } catch (e) {
      throw Exception('Login failed: ${e.toString()}');
    }
  }

  /// Sign Up with Email, Password, and optional Full Name
  Future<AuthResponse> signUp({
    required String email,
    required String password,
    String? name,
    String? emailRedirectTo,
  }) async {
    try {
      final response = await auth.signUp(
        email: email.trim(),
        password: password,
        emailRedirectTo: emailRedirectTo ?? 'com.nutriscanpro.ai://auth-callback',
        data: name != null && name.trim().isNotEmpty
            ? {'full_name': name.trim(), 'name': name.trim()}
            : null,
      );
      return response;
    } on AuthException catch (e) {
      throw formatAuthException(e);
    } catch (e) {
      throw Exception('Signup failed: ${e.toString()}');
    }
  }

  /// Send Passwordless Email OTP code
  Future<void> signInWithOtp({required String email}) async {
    try {
      await auth.signInWithOtp(
        email: email.trim(),
        shouldCreateUser: true,
      );
    } on AuthException catch (e) {
      throw formatAuthException(e);
    } catch (e) {
      throw Exception('Failed to send OTP code: ${e.toString()}');
    }
  }

  /// Verify 6-digit OTP code (Supports Signup, MagicLink, Recovery, EmailChange)
  Future<AuthResponse> verifyOtp({
    required String email,
    required String token,
    required OtpType type,
  }) async {
    try {
      final response = await auth.verifyOTP(
        email: email.trim(),
        token: token.trim(),
        type: type,
      );
      return response;
    } on AuthException catch (e) {
      throw formatAuthException(e);
    } catch (e) {
      throw Exception('OTP verification failed: ${e.toString()}');
    }
  }

  /// Resend verification email OTP / confirmation link
  Future<void> resendOtp({
    required String email,
    required OtpType type,
  }) async {
    try {
      await auth.resend(
        email: email.trim(),
        type: type,
      );
    } on AuthException catch (e) {
      throw formatAuthException(e);
    } catch (e) {
      throw Exception('Failed to resend code: ${e.toString()}');
    }
  }

  /// Resend Supabase signup confirmation email link
  Future<void> resendSignupEmail(String email, {String? emailRedirectTo}) async {
    try {
      await auth.resend(
        email: email.trim(),
        type: OtpType.signup,
        emailRedirectTo: emailRedirectTo ?? 'com.nutriscanpro.ai://auth-callback',
      );
    } on AuthException catch (e) {
      throw formatAuthException(e);
    } catch (e) {
      throw Exception('Failed to resend confirmation email: ${e.toString()}');
    }
  }

  /// Refresh current session from Supabase to fetch updated user claims
  Future<AuthResponse> refreshCurrentSession() async {
    try {
      final response = await auth.refreshSession();
      return response;
    } on AuthException catch (e) {
      throw formatAuthException(e);
    } catch (e) {
      throw Exception('Failed to refresh session: ${e.toString()}');
    }
  }

  /// Send Password Reset Email Link
  Future<void> resetPasswordForEmail(String email, {String? redirectTo}) async {
    try {
      await auth.resetPasswordForEmail(
        email.trim(),
        redirectTo: redirectTo ?? 'com.nutriscanpro.ai://auth-callback',
      );
    } on AuthException catch (e) {
      throw formatAuthException(e);
    } catch (e) {
      throw Exception('Password reset request failed: ${e.toString()}');
    }
  }

  /// Update password for authenticated user (after recovery)
  Future<UserResponse> updatePassword(String newPassword) async {
    try {
      final response = await auth.updateUser(
        UserAttributes(password: newPassword),
      );
      return response;
    } on AuthException catch (e) {
      throw formatAuthException(e);
    } catch (e) {
      throw Exception('Password update failed: ${e.toString()}');
    }
  }

  /// Native Android Google Sign-In with Supabase Auth
  /// Uses official google_sign_in to display native account selection sheet,
  /// obtains Google ID token, and authenticates with Supabase GoTrue without any browser WebView.
  Future<AuthResponse?> signInWithGoogle({String? serverClientId}) async {
    final effectiveServerClientId = (serverClientId != null && serverClientId.isNotEmpty)
        ? serverClientId
        : (ApiConfig.googleWebClientId.isNotEmpty ? ApiConfig.googleWebClientId : null);

    final GoogleSignIn googleSignIn = GoogleSignIn(
      serverClientId: effectiveServerClientId,
      scopes: ['email', 'profile', 'openid'],
    );

    // 1. Interactive native Google account selection
    final GoogleSignInAccount? googleUser = await googleSignIn.signIn();
    if (googleUser == null) {
      // User dismissed or canceled account selection
      return null;
    }

    // 2. Obtain Google authentication tokens
    final GoogleSignInAuthentication googleAuth = await googleUser.authentication;
    final String? idToken = googleAuth.idToken;

    if (idToken == null || idToken.isEmpty) {
      throw Exception(
        'Google Sign-In completed, but no ID token was received. Ensure Google Web Client ID is configured in ApiConfig.googleWebClientId.',
      );
    }

    // 3. Authenticate with Supabase GoTrue using verified Google ID token
    try {
      final response = await auth.signInWithIdToken(
        provider: OAuthProvider.google,
        idToken: idToken,
        accessToken: googleAuth.accessToken,
      );
      return response;
    } on AuthException catch (e) {
      throw formatAuthException(e);
    } catch (e) {
      throw Exception('Supabase Google Sign-In failed: ${e.toString()}');
    }
  }

  /// Sign Out and revoke session
  Future<void> signOut() async {
    try {
      await auth.signOut();
    } catch (e) {
      debugPrint('Supabase signOut notice: $e');
    }
    try {
      await GoogleSignIn().signOut();
    } catch (_) {}
  }

  /// Format Supabase Auth exceptions into clear, actionable UI messages
  static String formatAuthException(AuthException e) {
    final msg = e.message.toLowerCase();
    if (msg.contains('invalid login credentials') || msg.contains('invalid credentials')) {
      return 'Incorrect email or password. Please try again.';
    }
    if (msg.contains('user already registered') || msg.contains('email already in use')) {
      return 'An account with this email already exists. Please sign in instead.';
    }
    if (msg.contains('token has expired') || msg.contains('otp has expired')) {
      return 'The verification code has expired. Please tap Resend to get a new code.';
    }
    if (msg.contains('invalid token') || msg.contains('token is invalid') || msg.contains('invalid code')) {
      return 'Invalid verification code. Please check the code and try again.';
    }
    if (msg.contains('rate limit') || msg.contains('too many requests')) {
      return 'Too many attempts. Please wait a moment before trying again.';
    }
    if (msg.contains('weak password') || msg.contains('password should be at least')) {
      return 'Password is too weak. Please use at least 8 characters with numbers and letters.';
    }
    return e.message;
  }
}
