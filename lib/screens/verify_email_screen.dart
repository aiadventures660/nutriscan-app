import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:url_launcher/url_launcher.dart';
import '../config/app_theme.dart';
import '../services/supabase_auth_service.dart';

/// Professional Check Your Email screen for NutriScan Pro.
/// Implements Supabase confirmation link flow (no 6-digit OTP),
/// with system email app launcher, 60s cooldown resend, and verification check.
class VerifyEmailScreen extends StatefulWidget {
  final String email;
  final void Function(User user, Session session)? onVerified;
  final VoidCallback? onBackToLogin;

  const VerifyEmailScreen({
    super.key,
    required this.email,
    this.onVerified,
    this.onBackToLogin,
  });

  @override
  State<VerifyEmailScreen> createState() => _VerifyEmailScreenState();
}

class _VerifyEmailScreenState extends State<VerifyEmailScreen>
    with SingleTickerProviderStateMixin {
  int _cooldownSeconds = 60;
  Timer? _cooldownTimer;
  bool _isResending = false;
  bool _isChecking = false;
  String? _statusMessage;
  bool _isSuccessMessage = false;

  late final AnimationController _pulseController;
  late final Animation<double> _scaleAnimation;

  @override
  void initState() {
    super.initState();
    _startCooldownTimer();

    _pulseController = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1400),
    )..repeat(reverse: true);

    _scaleAnimation = Tween<double>(begin: 0.96, end: 1.04).animate(
      CurvedAnimation(parent: _pulseController, curve: Curves.easeInOut),
    );
  }

  void _startCooldownTimer() {
    _cooldownTimer?.cancel();
    if (mounted) {
      setState(() => _cooldownSeconds = 60);
    } else {
      _cooldownSeconds = 60;
    }

    _cooldownTimer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (!mounted) {
        timer.cancel();
        return;
      }
      if (_cooldownSeconds > 1) {
        setState(() => _cooldownSeconds--);
      } else {
        setState(() => _cooldownSeconds = 0);
        timer.cancel();
      }
    });
  }

  @override
  void dispose() {
    _cooldownTimer?.cancel();
    _pulseController.dispose();
    super.dispose();
  }

  void _showMessage(String text, {required bool isSuccess}) {
    if (!mounted) return;
    setState(() {
      _statusMessage = text;
      _isSuccessMessage = isSuccess;
    });
  }

  /// Open an available email client app on the device
  Future<void> _openEmailApp() async {
    HapticFeedback.lightImpact();
    final Uri mailtoUri = Uri(scheme: 'mailto');
    try {
      final launched = await launchUrl(
        mailtoUri,
        mode: LaunchMode.externalApplication,
      );
      if (!launched && mounted) {
        _showMessage(
          'Could not find a default email app. Please open your email inbox in your browser or email client.',
          isSuccess: false,
        );
      }
    } catch (_) {
      if (mounted) {
        _showMessage(
          'Could not launch email app. Please check your email inbox manually.',
          isSuccess: false,
        );
      }
    }
  }

  /// Check current Supabase session and user verification status
  Future<void> _checkVerificationStatus() async {
    if (_isChecking) return;
    HapticFeedback.mediumImpact();
    setState(() {
      _isChecking = true;
      _statusMessage = null;
    });

    try {
      // Refresh Supabase session to fetch updated email_confirmed_at claim
      try {
        await SupabaseAuthService.instance.refreshCurrentSession();
      } catch (_) {
        // Ignored if session is not yet active on client
      }

      final client = Supabase.instance.client;
      final currentUser = client.auth.currentUser;
      final currentSession = client.auth.currentSession;

      if (currentUser != null &&
          currentUser.emailConfirmedAt != null &&
          currentSession != null) {
        // User is verified and has active session
        _showMessage('Email verified successfully! Opening NutriScan...', isSuccess: true);
        await Future.delayed(const Duration(milliseconds: 600));
        if (mounted) {
          if (widget.onVerified != null) {
            widget.onVerified!(currentUser, currentSession);
          } else {
            Navigator.of(context).pop(true);
          }
        }
        return;
      }

      // If user clicked link in external browser, client might not have session yet.
      // Instruct them to log in with their confirmed credentials.
      if (mounted) {
        _showMessage(
          'If you already clicked the link in your email, please return to Login and enter your password.',
          isSuccess: true,
        );
      }
    } catch (e) {
      if (mounted) {
        _showMessage(
          'Unable to verify status. Please ensure you clicked the link in your email, then log in.',
          isSuccess: false,
        );
      }
    } finally {
      if (mounted) {
        setState(() => _isChecking = false);
      }
    }
  }

  /// Resend verification email with Supabase Auth
  Future<void> _resendVerificationEmail() async {
    if (_isResending || _cooldownSeconds > 0) return;
    HapticFeedback.mediumImpact();

    setState(() {
      _isResending = true;
      _statusMessage = null;
    });

    try {
      await SupabaseAuthService.instance.resendSignupEmail(widget.email);

      if (mounted) {
        _showMessage(
          'Verification email resent! Please check your inbox and spam folder.',
          isSuccess: true,
        );
        _startCooldownTimer();
      }
    } on AuthException catch (ae) {
      final msg = ae.message.toLowerCase();
      if (msg.contains('rate limit') || msg.contains('over_email_send_rate_limit')) {
        _showMessage(
          'Rate limit reached. Please wait a minute before requesting another email.',
          isSuccess: false,
        );
      } else {
        _showMessage(ae.message, isSuccess: false);
      }
    } catch (e) {
      if (mounted) {
        _showMessage(
          'Failed to resend verification email. Please check your network connection.',
          isSuccess: false,
        );
      }
    } finally {
      if (mounted) {
        setState(() => _isResending = false);
      }
    }
  }

  void _handleBackToLogin() {
    HapticFeedback.lightImpact();
    if (widget.onBackToLogin != null) {
      widget.onBackToLogin!();
    }
    Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.white,
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        leading: IconButton(
          icon: const Icon(Icons.arrow_back_ios_new_rounded, color: Color(0xFF0F1A14), size: 20),
          onPressed: _handleBackToLogin,
        ),
      ),
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.symmetric(horizontal: 28, vertical: 16),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.center,
              children: [
                // 1. Email Illustration with Pulse Effect
                ScaleTransition(
                  scale: _scaleAnimation,
                  child: Container(
                    width: 104,
                    height: 104,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      gradient: LinearGradient(
                        colors: [
                          AppTheme.primaryGreen.withValues(alpha: 0.15),
                          AppTheme.primaryGreen.withValues(alpha: 0.05),
                        ],
                        begin: Alignment.topLeft,
                        end: Alignment.bottomRight,
                      ),
                      boxShadow: [
                        BoxShadow(
                          color: AppTheme.primaryGreen.withValues(alpha: 0.12),
                          blurRadius: 28,
                          offset: const Offset(0, 10),
                        ),
                      ],
                    ),
                    child: Center(
                      child: Container(
                        width: 72,
                        height: 72,
                        decoration: BoxDecoration(
                          shape: BoxShape.circle,
                          color: AppTheme.primaryGreen,
                        ),
                        child: const Icon(
                          Icons.mark_email_unread_rounded,
                          color: Colors.white,
                          size: 38,
                        ),
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 28),

                // 2. Header
                const Text(
                  'Verify Your Email',
                  style: TextStyle(
                    fontSize: 26,
                    fontWeight: FontWeight.w800,
                    letterSpacing: -0.5,
                    color: Color(0xFF0F1A14),
                  ),
                ),
                const SizedBox(height: 12),

                // 3. Description
                const Text(
                  "We've sent a verification link to your email address. Open your inbox and click the link to activate your NutriScan account.",
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    fontSize: 15,
                    height: 1.5,
                    color: Color(0xFF55655D),
                  ),
                ),
                const SizedBox(height: 20),

                // 4. User Email Display Pill
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                  decoration: BoxDecoration(
                    color: const Color(0xFFF4F7F5),
                    borderRadius: BorderRadius.circular(16),
                    border: Border.all(color: const Color(0xFFE2EBE5)),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(Icons.alternate_email_rounded, size: 18, color: AppTheme.primaryGreen),
                      const SizedBox(width: 8),
                      Flexible(
                        child: Text(
                          widget.email,
                          style: const TextStyle(
                            fontSize: 14,
                            fontWeight: FontWeight.w600,
                            color: Color(0xFF14241B),
                          ),
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 24),

                // 5. Status / Error / Success Message
                if (_statusMessage != null) ...[
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                    decoration: BoxDecoration(
                      color: _isSuccessMessage
                          ? const Color(0xFFE8F8F0)
                          : const Color(0xFFFDE8E8),
                      borderRadius: BorderRadius.circular(14),
                      border: Border.all(
                        color: _isSuccessMessage
                            ? const Color(0xFFB5EAD0)
                            : const Color(0xFFF8B4B4),
                      ),
                    ),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Icon(
                          _isSuccessMessage
                              ? Icons.check_circle_outline_rounded
                              : Icons.info_outline_rounded,
                          size: 18,
                          color: _isSuccessMessage
                              ? AppTheme.primaryGreen
                              : AppTheme.errorRed,
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            _statusMessage!,
                            style: TextStyle(
                              fontSize: 13,
                              height: 1.4,
                              color: _isSuccessMessage
                                  ? const Color(0xFF0F5132)
                                  : const Color(0xFF842029),
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 20),
                ],

                // 6. Primary Action: Open Email App
                SizedBox(
                  width: double.infinity,
                  height: 52,
                  child: ElevatedButton.icon(
                    onPressed: _openEmailApp,
                    style: ElevatedButton.styleFrom(
                      backgroundColor: AppTheme.primaryGreen,
                      foregroundColor: Colors.white,
                      elevation: 0,
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(16),
                      ),
                    ),
                    icon: const Icon(Icons.mail_outline_rounded, size: 20),
                    label: const Text(
                      'Open Email App',
                      style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
                    ),
                  ),
                ),
                const SizedBox(height: 12),

                // 7. Secondary Action: I've Verified My Email
                SizedBox(
                  width: double.infinity,
                  height: 52,
                  child: OutlinedButton.icon(
                    onPressed: _isChecking ? null : _checkVerificationStatus,
                    style: OutlinedButton.styleFrom(
                      foregroundColor: AppTheme.primaryGreen,
                      side: BorderSide(color: AppTheme.primaryGreen, width: 1.5),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(16),
                      ),
                    ),
                    icon: _isChecking
                        ? const SizedBox(
                            width: 18,
                            height: 18,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : const Icon(Icons.check_circle_outline_rounded, size: 20),
                    label: Text(
                      _isChecking ? 'Checking Status...' : "I've Verified My Email",
                      style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700),
                    ),
                  ),
                ),
                const SizedBox(height: 16),

                // 8. Resend Verification Email with 60s Cooldown
                SizedBox(
                  height: 44,
                  child: TextButton.icon(
                    onPressed: (_isResending || _cooldownSeconds > 0)
                        ? null
                        : _resendVerificationEmail,
                    icon: _isResending
                        ? const SizedBox(
                            width: 14,
                            height: 14,
                            child: CircularProgressIndicator(strokeWidth: 1.8),
                          )
                        : const Icon(Icons.refresh_rounded, size: 18),
                    label: Text(
                      _isResending
                          ? 'Resending...'
                          : (_cooldownSeconds > 0
                              ? 'Resend email in ${_cooldownSeconds}s'
                              : 'Resend Verification Email'),
                      style: TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w600,
                        color: _cooldownSeconds > 0
                            ? const Color(0xFF88988F)
                            : AppTheme.primaryGreen,
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 12),

                // 9. Back to Login
                TextButton(
                  onPressed: _handleBackToLogin,
                  child: const Text(
                    'Back to Login',
                    style: TextStyle(
                      fontSize: 14,
                      fontWeight: FontWeight.w600,
                      color: Color(0xFF55655D),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Professional screen displayed when an email confirmation link is clicked and verified.
class EmailVerifiedSuccessScreen extends StatelessWidget {
  final String? email;
  final VoidCallback? onContinue;

  const EmailVerifiedSuccessScreen({
    super.key,
    this.email,
    this.onContinue,
  });

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.white,
      body: SafeArea(
        child: Center(
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 28, vertical: 24),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.center,
              children: [
                // Emerald Success Badge
                Container(
                  width: 108,
                  height: 108,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    gradient: LinearGradient(
                      colors: [
                        AppTheme.primaryGreen.withValues(alpha: 0.2),
                        AppTheme.primaryGreen.withValues(alpha: 0.05),
                      ],
                      begin: Alignment.topLeft,
                      end: Alignment.bottomRight,
                    ),
                    border: Border.all(
                      color: AppTheme.primaryGreen.withValues(alpha: 0.35),
                      width: 2,
                    ),
                  ),
                  child: Center(
                    child: Container(
                      width: 76,
                      height: 76,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: AppTheme.primaryGreen,
                      ),
                      child: const Icon(
                        Icons.check_rounded,
                        color: Colors.white,
                        size: 44,
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 28),

                const Text(
                  'Email Verified Successfully!',
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    color: Color(0xFF0F1A14),
                    fontSize: 24,
                    fontWeight: FontWeight.w800,
                    letterSpacing: -0.5,
                  ),
                ),
                const SizedBox(height: 12),

                const Text(
                  'Your email address has been verified. Welcome to NutriScan Pro!',
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    color: Color(0xFF64748B),
                    fontSize: 14.5,
                    height: 1.45,
                  ),
                ),
                if (email != null && email!.isNotEmpty) ...[
                  const SizedBox(height: 16),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
                    decoration: BoxDecoration(
                      color: AppTheme.primaryGreen.withValues(alpha: 0.08),
                      borderRadius: BorderRadius.circular(20),
                      border: Border.all(
                        color: AppTheme.primaryGreen.withValues(alpha: 0.25),
                      ),
                    ),
                    child: Text(
                      email!,
                      style: const TextStyle(
                        color: Color(0xFF0F1A14),
                        fontSize: 14,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                ],
                const SizedBox(height: 36),

                // Continue Button
                GestureDetector(
                  onTap: () {
                    HapticFeedback.mediumImpact();
                    if (onContinue != null) {
                      onContinue!();
                    } else {
                      Navigator.of(context).popUntil((r) => r.isFirst);
                    }
                  },
                  child: Container(
                    height: 56,
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(28),
                      gradient: const LinearGradient(
                        colors: [
                          Color(0xFF00E676),
                          Color(0xFF00C853),
                          Color(0xFF009624),
                        ],
                        begin: Alignment.centerLeft,
                        end: Alignment.centerRight,
                      ),
                      boxShadow: [
                        BoxShadow(
                          color: const Color(0xFF00C853).withValues(alpha: 0.35),
                          blurRadius: 18,
                          offset: const Offset(0, 6),
                        ),
                      ],
                    ),
                    child: const Center(
                      child: Text(
                        'Continue to NutriScan',
                        style: TextStyle(
                          color: Colors.white,
                          fontSize: 16,
                          fontWeight: FontWeight.w700,
                          letterSpacing: 0.3,
                        ),
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
