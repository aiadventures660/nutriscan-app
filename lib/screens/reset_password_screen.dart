import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:url_launcher/url_launcher.dart';
import '../config/app_theme.dart';
import '../services/supabase_auth_service.dart';

/// Screen for initiating password reset via email link and displaying
/// the "Password Reset Link Sent" confirmation state with resend cooldown and email launcher.
class ForgotPasswordScreen extends StatefulWidget {
  final String? initialEmail;

  const ForgotPasswordScreen({super.key, this.initialEmail});

  @override
  State<ForgotPasswordScreen> createState() => _ForgotPasswordScreenState();
}

class _ForgotPasswordScreenState extends State<ForgotPasswordScreen>
    with SingleTickerProviderStateMixin {
  late final TextEditingController _emailController;
  bool _linkSent = false;
  bool _isLoading = false;
  bool _isResending = false;
  String? _errorMessage;
  String? _statusMessage;
  bool _isSuccessMessage = false;

  int _cooldownSeconds = 0;
  Timer? _cooldownTimer;

  late final AnimationController _pulseController;
  late final Animation<double> _scaleAnimation;

  @override
  void initState() {
    super.initState();
    _emailController = TextEditingController(text: widget.initialEmail ?? '');

    _pulseController = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1400),
    );

    _scaleAnimation = Tween<double>(begin: 0.96, end: 1.04).animate(
      CurvedAnimation(parent: _pulseController, curve: Curves.easeInOut),
    );
  }

  @override
  void dispose() {
    _emailController.dispose();
    _cooldownTimer?.cancel();
    _pulseController.dispose();
    super.dispose();
  }

  void _startCooldownTimer() {
    _cooldownTimer?.cancel();
    setState(() => _cooldownSeconds = 60);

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

  void _showMessage(String text, {required bool isSuccess}) {
    if (!mounted) return;
    setState(() {
      _statusMessage = text;
      _isSuccessMessage = isSuccess;
    });
  }

  Future<void> _sendResetLink() async {
    final email = _emailController.text.trim();
    if (email.isEmpty) {
      setState(() => _errorMessage = 'Please enter your email address.');
      return;
    }
    if (!RegExp(r'^[\w\.\-]+@([\w\-]+\.)+[\w\-]{2,4}$').hasMatch(email)) {
      setState(() => _errorMessage = 'Please enter a valid email address.');
      return;
    }

    setState(() {
      _isLoading = true;
      _errorMessage = null;
    });
    HapticFeedback.mediumImpact();

    try {
      await SupabaseAuthService.instance.resetPasswordForEmail(
        email,
        redirectTo: 'com.nutriscanpro.ai://auth-callback',
      );

      if (mounted) {
        setState(() {
          _linkSent = true;
          _isLoading = false;
        });
        _pulseController.repeat(reverse: true);
        _startCooldownTimer();
      }
    } on AuthException catch (ae) {
      if (mounted) {
        setState(() {
          _errorMessage = ae.message;
          _isLoading = false;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _errorMessage = 'Failed to send reset link. Please check your network connection.';
          _isLoading = false;
        });
      }
    }
  }

  Future<void> _resendResetLink() async {
    if (_isResending || _cooldownSeconds > 0) return;
    HapticFeedback.mediumImpact();

    final email = _emailController.text.trim();
    setState(() {
      _isResending = true;
      _statusMessage = null;
    });

    try {
      await SupabaseAuthService.instance.resetPasswordForEmail(
        email,
        redirectTo: 'com.nutriscanpro.ai://auth-callback',
      );

      if (mounted) {
        _showMessage('Password reset link resent! Check your inbox and spam.', isSuccess: true);
        _startCooldownTimer();
      }
    } on AuthException catch (ae) {
      if (mounted) {
        final msg = ae.message.toLowerCase();
        if (msg.contains('rate limit')) {
          _showMessage('Rate limit reached. Please wait a moment before trying again.', isSuccess: false);
        } else {
          _showMessage(ae.message, isSuccess: false);
        }
      }
    } catch (_) {
      if (mounted) {
        _showMessage('Failed to resend link. Please check your connection.', isSuccess: false);
      }
    } finally {
      if (mounted) setState(() => _isResending = false);
    }
  }

  Future<void> _openEmailApp() async {
    HapticFeedback.lightImpact();
    final Uri mailtoUri = Uri(scheme: 'mailto');
    try {
      final launched = await launchUrl(mailtoUri, mode: LaunchMode.externalApplication);
      if (!launched && mounted) {
        _showMessage(
          'Could not find a default email app. Please check your inbox manually.',
          isSuccess: false,
        );
      }
    } catch (_) {
      if (mounted) {
        _showMessage('Could not launch email app. Please check your inbox manually.', isSuccess: false);
      }
    }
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
          onPressed: () => Navigator.of(context).pop(),
        ),
      ),
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.symmetric(horizontal: 28, vertical: 16),
            child: _linkSent ? _buildLinkSentView() : _buildInputEmailView(),
          ),
        ),
      ),
    );
  }

  /// Initial view: Enter email to receive password reset link
  Widget _buildInputEmailView() {
    return Column(
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        // Lock Icon Container
        Container(
          width: 88,
          height: 88,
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
            border: Border.all(
              color: AppTheme.primaryGreen.withValues(alpha: 0.3),
              width: 1.5,
            ),
          ),
          child: Center(
            child: Icon(
              Icons.lock_reset_rounded,
              color: AppTheme.primaryGreen,
              size: 44,
            ),
          ),
        ),
        const SizedBox(height: 24),

        const Text(
          'Forgot Password',
          style: TextStyle(
            color: Color(0xFF0F1A14),
            fontSize: 26,
            fontWeight: FontWeight.w800,
            letterSpacing: -0.5,
          ),
        ),
        const SizedBox(height: 8),

        const Text(
          'Enter the email address associated with your NutriScan account and we will send you a secure link to reset your password.',
          textAlign: TextAlign.center,
          style: TextStyle(
            color: Color(0xFF64748B),
            fontSize: 14.5,
            height: 1.45,
          ),
        ),
        const SizedBox(height: 28),

        if (_errorMessage != null) ...[
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
            margin: const EdgeInsets.only(bottom: 20),
            decoration: BoxDecoration(
              color: AppTheme.error.withValues(alpha: 0.1),
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: AppTheme.error.withValues(alpha: 0.25)),
            ),
            child: Row(
              children: [
                const Icon(Icons.error_outline_rounded, color: AppTheme.error, size: 20),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    _errorMessage!,
                    style: const TextStyle(color: AppTheme.error, fontSize: 13, fontWeight: FontWeight.w500),
                  ),
                ),
              ],
            ),
          ),
        ],

        // Email Pill Input
        Container(
          height: 56,
          decoration: BoxDecoration(
            color: const Color(0xFFF8FAFC),
            borderRadius: BorderRadius.circular(28),
            border: Border.all(
              color: const Color(0xFFE2E8F0),
              width: 1.2,
            ),
          ),
          padding: const EdgeInsets.symmetric(horizontal: 20),
          child: Row(
            children: [
              const Icon(Icons.mail_outline_rounded, color: Color(0xFF94A3B8), size: 22),
              const SizedBox(width: 12),
              Expanded(
                child: TextField(
                  controller: _emailController,
                  keyboardType: TextInputType.emailAddress,
                  style: const TextStyle(
                    color: Color(0xFF0F1A14),
                    fontSize: 15,
                    fontWeight: FontWeight.w500,
                  ),
                  decoration: const InputDecoration(
                    hintText: 'Enter your email address',
                    hintStyle: TextStyle(
                      color: Color(0xFF94A3B8),
                      fontSize: 15,
                    ),
                    border: InputBorder.none,
                    isDense: true,
                    contentPadding: EdgeInsets.zero,
                  ),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 24),

        // Send Reset Link Button
        _buildPrimaryButton(
          title: 'Send Reset Link',
          isLoading: _isLoading,
          onTap: _sendResetLink,
        ),
        const SizedBox(height: 16),

        // Back to Login
        TextButton(
          onPressed: () => Navigator.of(context).pop(),
          child: const Text(
            'Back to Login',
            style: TextStyle(
              color: Color(0xFF64748B),
              fontSize: 14,
              fontWeight: FontWeight.w600,
            ),
          ),
        ),
      ],
    );
  }

  /// Second view: "Password Reset Link Sent" state (No OTP)
  Widget _buildLinkSentView() {
    final email = _emailController.text.trim();

    return Column(
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        ScaleTransition(
          scale: _scaleAnimation,
          child: Container(
            width: 100,
            height: 100,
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
              border: Border.all(
                color: AppTheme.primaryGreen.withValues(alpha: 0.35),
                width: 2,
              ),
            ),
            child: Center(
              child: Icon(
                Icons.mark_email_read_rounded,
                color: AppTheme.primaryGreen,
                size: 50,
              ),
            ),
          ),
        ),
        const SizedBox(height: 26),

        const Text(
          'Password Reset Link Sent',
          style: TextStyle(
            color: Color(0xFF0F1A14),
            fontSize: 24,
            fontWeight: FontWeight.w800,
            letterSpacing: -0.5,
          ),
        ),
        const SizedBox(height: 10),

        const Text(
          'We have sent a secure password reset link to:',
          textAlign: TextAlign.center,
          style: TextStyle(
            color: Color(0xFF64748B),
            fontSize: 14,
          ),
        ),
        const SizedBox(height: 10),

        // Email pill
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 8),
          decoration: BoxDecoration(
            color: AppTheme.primaryGreen.withValues(alpha: 0.08),
            borderRadius: BorderRadius.circular(20),
            border: Border.all(
              color: AppTheme.primaryGreen.withValues(alpha: 0.25),
            ),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(Icons.email_outlined, color: AppTheme.primaryGreen, size: 16),
              const SizedBox(width: 8),
              Flexible(
                child: Text(
                  email,
                  style: const TextStyle(
                    color: Color(0xFF0F1A14),
                    fontSize: 14,
                    fontWeight: FontWeight.w700,
                  ),
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 18),

        const Text(
          'Click the link in the email to securely choose a new password. If you do not see the email within a couple of minutes, check your spam folder.',
          textAlign: TextAlign.center,
          style: TextStyle(
            color: Color(0xFF64748B),
            fontSize: 13.5,
            height: 1.45,
          ),
        ),
        const SizedBox(height: 26),

        if (_statusMessage != null) ...[
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
            margin: const EdgeInsets.only(bottom: 20),
            decoration: BoxDecoration(
              color: _isSuccessMessage
                  ? AppTheme.primaryGreen.withValues(alpha: 0.1)
                  : AppTheme.error.withValues(alpha: 0.1),
              borderRadius: BorderRadius.circular(16),
              border: Border.all(
                color: _isSuccessMessage
                    ? AppTheme.primaryGreen.withValues(alpha: 0.25)
                    : AppTheme.error.withValues(alpha: 0.25),
              ),
            ),
            child: Row(
              children: [
                Icon(
                  _isSuccessMessage ? Icons.check_circle_rounded : Icons.info_outline_rounded,
                  color: _isSuccessMessage ? AppTheme.primaryGreen : AppTheme.error,
                  size: 20,
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    _statusMessage!,
                    style: TextStyle(
                      color: _isSuccessMessage ? const Color(0xFF0F1A14) : AppTheme.error,
                      fontSize: 13,
                      fontWeight: FontWeight.w500,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ],

        // 1. Open Email App Button
        _buildPrimaryButton(
          title: 'Open Email App',
          icon: Icons.launch_rounded,
          onTap: _openEmailApp,
        ),
        const SizedBox(height: 14),

        // 2. Resend Reset Link Button (with 60s cooldown)
        TextButton(
          onPressed: (_isResending || _cooldownSeconds > 0) ? null : _resendResetLink,
          child: _isResending
              ? Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    SizedBox(
                      width: 14,
                      height: 14,
                      child: CircularProgressIndicator(strokeWidth: 2, color: AppTheme.primaryGreen),
                    ),
                    const SizedBox(width: 8),
                    Text(
                      'Resending reset link...',
                      style: TextStyle(color: AppTheme.primaryGreen, fontSize: 13, fontWeight: FontWeight.w600),
                    ),
                  ],
                )
              : Text(
                  _cooldownSeconds > 0
                      ? 'Resend link in ${_cooldownSeconds}s'
                      : "Didn't receive email? Resend Reset Link",
                  style: TextStyle(
                    color: _cooldownSeconds > 0 ? const Color(0xFF94A3B8) : AppTheme.primaryGreen,
                    fontSize: 13.5,
                    fontWeight: FontWeight.w700,
                  ),
                ),
        ),
        const SizedBox(height: 10),

        // 3. Back to Login Button
        TextButton(
          onPressed: () => Navigator.of(context).pop(),
          child: const Text(
            'Back to Login',
            style: TextStyle(
              color: Color(0xFF64748B),
              fontSize: 14,
              fontWeight: FontWeight.w600,
            ),
          ),
        ),
      ],
    );
  }

  Widget _buildPrimaryButton({
    required String title,
    IconData? icon,
    bool isLoading = false,
    required VoidCallback onTap,
  }) {
    return GestureDetector(
      onTap: isLoading ? null : onTap,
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
        child: Center(
          child: isLoading
              ? const SizedBox(
                  width: 22,
                  height: 22,
                  child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2.5),
                )
              : Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (icon != null) ...[
                      Icon(icon, color: Colors.white, size: 18),
                      const SizedBox(width: 8),
                    ],
                    Text(
                      title,
                      style: const TextStyle(
                        color: Colors.white,
                        fontSize: 16,
                        fontWeight: FontWeight.w700,
                        letterSpacing: 0.3,
                      ),
                    ),
                  ],
                ),
        ),
      ),
    );
  }
}

/// Screen allowing the user to enter and confirm a new password after opening
/// the Supabase password recovery link.
class UpdatePasswordScreen extends StatefulWidget {
  const UpdatePasswordScreen({super.key});

  @override
  State<UpdatePasswordScreen> createState() => _UpdatePasswordScreenState();
}

class _UpdatePasswordScreenState extends State<UpdatePasswordScreen> {
  final _passwordController = TextEditingController();
  final _confirmPasswordController = TextEditingController();
  bool _obscurePassword = true;
  bool _obscureConfirm = true;
  bool _isLoading = false;
  String? _errorMessage;

  @override
  void initState() {
    super.initState();
    // Check if a valid Supabase authenticated recovery session exists
    if (!SupabaseAuthService.instance.isAuthenticated) {
      _errorMessage = 'Password recovery link has expired or has already been used. Please request a new reset link.';
    }
  }

  @override
  void dispose() {
    _passwordController.dispose();
    _confirmPasswordController.dispose();
    super.dispose();
  }

  Future<void> _handleUpdatePassword() async {
    // Only allow password updates with a valid Supabase recovery session
    if (!SupabaseAuthService.instance.isAuthenticated) {
      setState(() {
        _errorMessage = 'Password recovery session is expired or invalid. Please request a new reset link.';
        _isLoading = false;
      });
      return;
    }

    final password = _passwordController.text;
    final confirm = _confirmPasswordController.text;

    if (password.length < 8) {
      setState(() => _errorMessage = 'Password must be at least 8 characters long.');
      return;
    }
    if (password != confirm) {
      setState(() => _errorMessage = 'Passwords do not match.');
      return;
    }

    setState(() {
      _isLoading = true;
      _errorMessage = null;
    });
    HapticFeedback.mediumImpact();

    try {
      await SupabaseAuthService.instance.updatePassword(password);

      // Sign out recovery session so user can log in freshly
      await SupabaseAuthService.instance.signOut();

      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: const Text('Password updated successfully! Please log in with your new password.'),
            backgroundColor: AppTheme.primaryGreen,
            duration: const Duration(seconds: 4),
          ),
        );
        Navigator.of(context).popUntil((route) => route.isFirst);
      }
    } on AuthException catch (ae) {
      if (mounted) {
        setState(() {
          _errorMessage = ae.message;
          _isLoading = false;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _errorMessage = 'Failed to update password. Please request a new reset link.';
          _isLoading = false;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.white,
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        title: const Text(
          'Set New Password',
          style: TextStyle(color: Color(0xFF0F1A14), fontWeight: FontWeight.w700),
        ),
      ),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.symmetric(horizontal: 28, vertical: 20),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.center,
            children: [
              const SizedBox(height: 10),
              Container(
                width: 80,
                height: 80,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: AppTheme.primaryGreen.withValues(alpha: 0.1),
                ),
                child: Center(
                  child: Icon(Icons.shield_outlined, color: AppTheme.primaryGreen, size: 40),
                ),
              ),
              const SizedBox(height: 20),
              const Text(
                'Choose a New Password',
                style: TextStyle(
                  color: Color(0xFF0F1A14),
                  fontSize: 22,
                  fontWeight: FontWeight.w800,
                ),
              ),
              const SizedBox(height: 8),
              const Text(
                'Your new password must be at least 8 characters long.',
                textAlign: TextAlign.center,
                style: TextStyle(color: Color(0xFF64748B), fontSize: 14),
              ),
              const SizedBox(height: 28),

              if (_errorMessage != null) ...[
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                  margin: const EdgeInsets.only(bottom: 20),
                  decoration: BoxDecoration(
                    color: AppTheme.error.withValues(alpha: 0.1),
                    borderRadius: BorderRadius.circular(16),
                  ),
                  child: Row(
                    children: [
                      const Icon(Icons.error_outline_rounded, color: AppTheme.error, size: 20),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Text(
                          _errorMessage!,
                          style: const TextStyle(color: AppTheme.error, fontSize: 13),
                        ),
                      ),
                    ],
                  ),
                ),
              ],

              // New Password Field
              _buildPasswordField(
                controller: _passwordController,
                hintText: 'New password (min 8 chars)',
                obscure: _obscurePassword,
                onToggleObscure: () => setState(() => _obscurePassword = !_obscurePassword),
              ),
              const SizedBox(height: 16),

              // Confirm Password Field
              _buildPasswordField(
                controller: _confirmPasswordController,
                hintText: 'Confirm new password',
                obscure: _obscureConfirm,
                onToggleObscure: () => setState(() => _obscureConfirm = !_obscureConfirm),
              ),
              const SizedBox(height: 28),

              // Update Password Button
              GestureDetector(
                onTap: _isLoading ? null : _handleUpdatePassword,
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
                    ),
                  ),
                  child: Center(
                    child: _isLoading
                        ? const SizedBox(
                            width: 22,
                            height: 22,
                            child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2.5),
                          )
                        : const Text(
                            'Update Password',
                            style: TextStyle(
                              color: Colors.white,
                              fontSize: 16,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildPasswordField({
    required TextEditingController controller,
    required String hintText,
    required bool obscure,
    required VoidCallback onToggleObscure,
  }) {
    return Container(
      height: 56,
      decoration: BoxDecoration(
        color: const Color(0xFFF8FAFC),
        borderRadius: BorderRadius.circular(28),
        border: Border.all(color: const Color(0xFFE2E8F0), width: 1.2),
      ),
      padding: const EdgeInsets.symmetric(horizontal: 20),
      child: Row(
        children: [
          const Icon(Icons.lock_outline_rounded, color: Color(0xFF94A3B8), size: 22),
          const SizedBox(width: 12),
          Expanded(
            child: TextField(
              controller: controller,
              obscureText: obscure,
              style: const TextStyle(color: Color(0xFF0F1A14), fontSize: 15),
              decoration: InputDecoration(
                hintText: hintText,
                hintStyle: const TextStyle(color: Color(0xFF94A3B8), fontSize: 15),
                border: InputBorder.none,
                isDense: true,
                contentPadding: EdgeInsets.zero,
              ),
            ),
          ),
          IconButton(
            icon: Icon(
              obscure ? Icons.visibility_off_outlined : Icons.visibility_outlined,
              color: const Color(0xFF94A3B8),
              size: 20,
            ),
            onPressed: onToggleObscure,
          ),
        ],
      ),
    );
  }
}
