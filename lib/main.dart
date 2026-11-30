import 'dart:async';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'providers/app_state_provider.dart';
import 'config/app_theme.dart';
import 'services/storage_service.dart';
import 'services/api_client.dart';
import 'services/app_preloader.dart';
import 'services/supabase_auth_service.dart';
import 'screens/enhanced_home_screen.dart';
import 'screens/onboarding_screen.dart';
import 'screens/user_setup_screen.dart';
import 'package:app_links/app_links.dart';
import 'screens/auth_screen.dart';
import 'screens/reset_password_screen.dart';
import 'screens/verify_email_screen.dart';
import 'widgets/nutri_loading_indicator.dart';

final GlobalKey<NavigatorState> appNavigatorKey = GlobalKey<NavigatorState>();

void main() async {
  // Ensure Flutter engine bindings are initialized
  final binding = WidgetsFlutterBinding.ensureInitialized();

  // Defer first frame: keeps the native splash screen smoothly visible while
  // all user profile data, name, avatar photos, metrics, and branding images load.
  binding.deferFirstFrame();

  final appState = AppStateProvider();
  bool hasSeenOnboarding = false;
  bool hasCompletedProfile = false;

  try {
    // 0. Initialize Supabase Auth client for NutriScan Pro
    await SupabaseAuthService.instance.initialize();

    // 1. Check onboarding and profile setup state
    final storageService = StorageService();
    hasSeenOnboarding = await storageService.hasSeenOnboarding();
    hasCompletedProfile = await storageService.hasCompletedProfileSetup();

    // 2. Pre-load ALL state before the first screen is rendered
    // (User Name, Photo Path, Targets, Hydration, History, Tips, Favorites, Theme)
    await appState.initialize();

    // 3. Pre-cache app brand assets so the login & home screens render without pop-in
    await AppPreloader.precacheEssentialImages(appState);
  } catch (e) {
    debugPrint('App initialization error: $e');
  } finally {
    // Allow the first frame to render smoothly with zero stutter or layout shifts
    binding.allowFirstFrame();
  }

  runApp(NutriScanApp(
    hasSeenOnboarding: hasSeenOnboarding,
    hasCompletedProfile: hasCompletedProfile,
    appStateProvider: appState,
  ));
}

class NutriScanApp extends StatelessWidget {
  final bool hasSeenOnboarding;
  final bool hasCompletedProfile;
  final AppStateProvider? appStateProvider;

  const NutriScanApp({
    super.key,
    required this.hasSeenOnboarding,
    required this.hasCompletedProfile,
    this.appStateProvider,
  });

  @override
  Widget build(BuildContext context) {
    final provider = appStateProvider ?? (AppStateProvider()..initialize());

    return ChangeNotifierProvider.value(
      value: provider,
      child: Selector<AppStateProvider, ThemeMode>(
        selector: (_, p) => p.themeMode,
        builder: (context, themeMode, child) {
          AppTheme.setDarkMode(themeMode == ThemeMode.dark);

          return MaterialApp(
            navigatorKey: appNavigatorKey,
            title: 'NutriScan Pro',
            theme: AppTheme.lightTheme,
            darkTheme: AppTheme.darkTheme,
            themeMode: themeMode,
            debugShowCheckedModeBanner: false,
            home: AuthGate(
              hasSeenOnboarding: hasSeenOnboarding,
              hasCompletedProfile: hasCompletedProfile,
            ),
          );
        },
      ),
    );
  }
}

/// Authentication and onboarding gatekeeper:
/// 1. Unseen Onboarding -> [OnboardingScreen]
/// 2. Incomplete Profile -> [UserSetupScreen]
/// 3. Authenticated -> [EnhancedHomeScreen]
/// 4. Signed Out -> [AuthScreen]
class AuthGate extends StatefulWidget {
  final bool hasSeenOnboarding;
  final bool hasCompletedProfile;

  const AuthGate({
    super.key,
    required this.hasSeenOnboarding,
    required this.hasCompletedProfile,
  });

  @override
  State<AuthGate> createState() => _AuthGateState();
}

class _AuthGateState extends State<AuthGate> {
  String? _syncedAuthId;
  StreamSubscription<AuthState>? _authSub;
  AppLinks? _appLinks;
  StreamSubscription<Uri>? _linkSub;

  @override
  void initState() {
    super.initState();
    _initDeepLinks();

    // Reactively listen to Supabase authentication state transitions
    _authSub = SupabaseAuthService.instance.authStateChanges.listen((data) {
      if (data.event == AuthChangeEvent.passwordRecovery) {
        appNavigatorKey.currentState?.push(
          MaterialPageRoute(
            builder: (_) => const UpdatePasswordScreen(),
          ),
        );
      } else if (mounted) {
        setState(() {});
      }
    });
  }

  void _initDeepLinks() {
    try {
      _appLinks = AppLinks();
      _linkSub = _appLinks!.uriLinkStream.listen((uri) {
        _handleIncomingUri(uri);
      }, onError: (err) {
        debugPrint('⚠️ Deep link error: $err');
      });
    } catch (e) {
      debugPrint('⚠️ AppLinks init notice: $e');
    }
  }

  void _handleIncomingUri(Uri uri) {
    final uriStr = uri.toString();
    final fragment = uri.fragment;
    final queryParams = uri.queryParameters;

    // Check for error parameters in query or fragment (e.g. otp_expired, access_denied)
    final bool hasError = queryParams.containsKey('error') || fragment.contains('error=');
    if (hasError) {
      String desc = queryParams['error_description'] ?? 'This link is invalid or has expired.';
      if (fragment.contains('error_description=')) {
        final match = RegExp(r'error_description=([^&]+)').firstMatch(fragment);
        if (match != null) {
          desc = Uri.decodeComponent(match.group(1)!);
        }
      }
      _showDeepLinkError(desc);
      return;
    }

    // Password recovery deep link
    if (uriStr.contains('type=recovery') || fragment.contains('type=recovery')) {
      appNavigatorKey.currentState?.push(
        MaterialPageRoute(
          builder: (_) => const UpdatePasswordScreen(),
        ),
      );
      return;
    }

    // Email signup confirmation deep link
    if (uriStr.contains('type=signup') || uriStr.contains('type=email_change') || fragment.contains('type=signup')) {
      appNavigatorKey.currentState?.push(
        MaterialPageRoute(
          builder: (_) => EmailVerifiedSuccessScreen(
            email: SupabaseAuthService.instance.currentUser?.email,
          ),
        ),
      );
      return;
    }
  }

  void _showDeepLinkError(String message) {
    final context = appNavigatorKey.currentContext;
    if (context != null) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(message),
          backgroundColor: AppTheme.error,
          duration: const Duration(seconds: 5),
        ),
      );
    }
  }

  @override
  void dispose() {
    _authSub?.cancel();
    _linkSub?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (!widget.hasSeenOnboarding) {
      return const OnboardingScreen();
    }

    if (!widget.hasCompletedProfile) {
      return const UserSetupScreen(isFirstTime: true);
    }

    final isInitialized =
        context.select<AppStateProvider, bool>((p) => p.isInitialized);
    if (!isInitialized) {
      return Scaffold(
        backgroundColor: AppTheme.backgroundDark,
        body: Container(
          decoration: BoxDecoration(gradient: AppTheme.backgroundGradient),
          child: const Center(
            child: NutriLoadingIndicator.fullScreen(
              message: 'Restoring your nutrition dashboard...',
            ),
          ),
        ),
      );
    }

    // Active Supabase Auth Session
    if (SupabaseAuthService.instance.isAuthenticated) {
      final sbUser = SupabaseAuthService.instance.currentUser!;
      ApiClient().setTokenProvider(() async {
        return SupabaseAuthService.instance.accessToken;
      });
      final currentToken = SupabaseAuthService.instance.accessToken;
      if (currentToken != null && currentToken.isNotEmpty) {
        ApiClient().setSessionToken(currentToken);
      }

      if (_syncedAuthId != sbUser.id) {
        _syncedAuthId = sbUser.id;
        final provider = context.read<AppStateProvider>();
        final displayName = sbUser.userMetadata?['full_name'] as String? ??
            sbUser.userMetadata?['name'] as String?;
        final photoUrl = sbUser.userMetadata?['avatar_url'] as String? ??
            sbUser.userMetadata?['picture'] as String?;

        WidgetsBinding.instance.addPostFrameCallback((_) {
          provider.restoreUserDataFromBackend(
            authId: sbUser.id,
            fallbackEmail: sbUser.email,
            fallbackName: displayName,
            photoUrl: photoUrl,
          );
        });
      }

      return const EnhancedHomeScreen();
    }

    _syncedAuthId = null;
    return const AuthScreen();
  }
}
