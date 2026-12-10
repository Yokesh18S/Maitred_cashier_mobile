import React, { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { ApiError } from '../services/api';
import { usePos } from '../state/PosContext';
import { colors, radii, shadows, spacing } from '../theme';
import { isValidTenDigitPhone, normalizePhoneDigits } from '../utils/billing';

interface LoginScreenProps {
  onOpenServerConfig: () => void;
}

type RoleTab = 'WAITER' | 'CASHIER';
type WaiterMode = 'LOGIN' | 'REGISTER';

export function LoginScreen({ onOpenServerConfig }: LoginScreenProps) {
  const { serverConfig, loginCashier, loginWaiter, registerWaiter } = usePos();
  const [roleTab, setRoleTab] = useState<RoleTab>('WAITER');
  const [waiterMode, setWaiterMode] = useState<WaiterMode>('LOGIN');

  // Cashier fields
  const [email, setEmail] = useState('');
  const [cashierPassword, setCashierPassword] = useState('');

  // Waiter fields
  const [waiterName, setWaiterName] = useState('');
  const [waiterPhone, setWaiterPhone] = useState('');
  const [waiterPassword, setWaiterPassword] = useState('');
  const [waiterConfirmPassword, setWaiterConfirmPassword] = useState('');

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const resetMessages = () => {
    setErrorMsg(null);
    setInfoMsg(null);
  };

  const handleCashierLogin = async () => {
    resetMessages();
    if (!email.trim() || !cashierPassword) {
      setErrorMsg('Please enter your staff email and password.');
      return;
    }
    setLoading(true);
    try {
      await loginCashier(email.trim(), cashierPassword);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setLoading(false);
    }
  };

  const handleWaiterLogin = async () => {
    resetMessages();
    const digits = normalizePhoneDigits(waiterPhone);
    if (!isValidTenDigitPhone(digits)) {
      setErrorMsg('Enter a valid 10-digit waiter mobile number.');
      return;
    }
    if (!waiterPassword) {
      setErrorMsg('Please enter your password.');
      return;
    }

    setLoading(true);
    try {
      await loginWaiter(digits, waiterPassword);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        setErrorMsg(
          err.message ||
            'Your waiter account is PENDING admin approval and hotel assignment.',
        );
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Waiter login failed.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleWaiterRegister = async () => {
    resetMessages();
    const digits = normalizePhoneDigits(waiterPhone);
    if (!waiterName.trim()) {
      setErrorMsg('Please enter your full name.');
      return;
    }
    if (!isValidTenDigitPhone(digits)) {
      setErrorMsg('Please enter a valid 10-digit mobile number.');
      return;
    }
    if (waiterPassword.length < 4) {
      setErrorMsg('Password must be at least 4 characters.');
      return;
    }
    if (waiterPassword !== waiterConfirmPassword) {
      setErrorMsg('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      const msg = await registerWaiter(
        waiterName.trim(),
        digits,
        waiterPassword,
        waiterConfirmPassword,
      );
      setInfoMsg(
        msg ||
          'Registration submitted (PENDING). Ask your hotel manager/admin to approve your account and assign your outlet.',
      );
      setWaiterMode('LOGIN');
      setWaiterPassword('');
      setWaiterConfirmPassword('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
          <Pressable style={styles.serverPill} onPress={onOpenServerConfig}>
            <View style={styles.serverLeft}>
              <Ionicons name="server-outline" size={16} color={colors.primaryDark} />
              <Text style={styles.serverUrl} numberOfLines={1}>
                {serverConfig.baseUrl}
              </Text>
            </View>
            <View style={styles.serverAction}>
              <Text style={styles.serverActionText}>Configure</Text>
              <Ionicons name="settings-outline" size={15} color={colors.primary} />
            </View>
          </Pressable>

          <View style={styles.brandBlock}>
            <View style={styles.logoCircle}>
              <Ionicons name="restaurant" size={30} color={colors.textInverse} />
            </View>
            <Text style={styles.appTitle}>MaitreD Mobile POS</Text>
            <Text style={styles.appSubtitle}>
              Multi-Tenant Waiter & Cashier Terminal
            </Text>
          </View>

          <View style={styles.card}>
            <View style={styles.roleTabs}>
              <Pressable
                style={[styles.roleTab, roleTab === 'WAITER' && styles.roleTabActive]}
                onPress={() => {
                  setRoleTab('WAITER');
                  resetMessages();
                }}
              >
                <Ionicons
                  name="walk-outline"
                  size={17}
                  color={roleTab === 'WAITER' ? colors.primaryDark : colors.textSecondary}
                />
                <Text style={[styles.roleTabText, roleTab === 'WAITER' && styles.roleTabTextActive]}>
                  Waiter
                </Text>
              </Pressable>

              <Pressable
                style={[styles.roleTab, roleTab === 'CASHIER' && styles.roleTabActive]}
                onPress={() => {
                  setRoleTab('CASHIER');
                  resetMessages();
                }}
              >
                <Ionicons
                  name="card-outline"
                  size={17}
                  color={roleTab === 'CASHIER' ? colors.primaryDark : colors.textSecondary}
                />
                <Text style={[styles.roleTabText, roleTab === 'CASHIER' && styles.roleTabTextActive]}>
                  Cashier / Manager
                </Text>
              </Pressable>
            </View>

            {errorMsg ? (
              <View style={styles.errorBanner}>
                <Ionicons name="alert-circle" size={18} color={colors.danger} />
                <Text style={styles.errorText}>{errorMsg}</Text>
              </View>
            ) : null}

            {infoMsg ? (
              <View style={styles.infoBanner}>
                <Ionicons name="time-outline" size={18} color={colors.primaryDark} />
                <Text style={styles.infoText}>{infoMsg}</Text>
              </View>
            ) : null}

            {roleTab === 'WAITER' ? (
              <View style={styles.form}>
                <View style={styles.modeSwitchRow}>
                  <Pressable
                    style={[
                      styles.modePill,
                      waiterMode === 'LOGIN' && styles.modePillActive,
                    ]}
                    onPress={() => {
                      setWaiterMode('LOGIN');
                      resetMessages();
                    }}
                  >
                    <Text
                      style={[
                        styles.modePillText,
                        waiterMode === 'LOGIN' && styles.modePillTextActive,
                      ]}
                    >
                      Waiter Sign In
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[
                      styles.modePill,
                      waiterMode === 'REGISTER' && styles.modePillActive,
                    ]}
                    onPress={() => {
                      setWaiterMode('REGISTER');
                      resetMessages();
                    }}
                  >
                    <Text
                      style={[
                        styles.modePillText,
                        waiterMode === 'REGISTER' && styles.modePillTextActive,
                      ]}
                    >
                      Self-Register
                    </Text>
                  </Pressable>
                </View>

                {waiterMode === 'REGISTER' ? (
                  <>
                    <Text style={styles.label}>Full Name</Text>
                    <TextInput
                      style={styles.input}
                      value={waiterName}
                      onChangeText={setWaiterName}
                      placeholder="e.g., Arjun Kumar"
                      placeholderTextColor={colors.textMuted}
                    />
                  </>
                ) : null}

                <Text style={styles.label}>Mobile Number (10-digit)</Text>
                <TextInput
                  style={styles.input}
                  value={waiterPhone}
                  onChangeText={setWaiterPhone}
                  keyboardType="phone-pad"
                  maxLength={10}
                  placeholder="10-digit mobile number"
                  placeholderTextColor={colors.textMuted}
                />

                <Text style={styles.label}>Password</Text>
                <TextInput
                  style={styles.input}
                  value={waiterPassword}
                  onChangeText={setWaiterPassword}
                  secureTextEntry
                  placeholder="Enter password"
                  placeholderTextColor={colors.textMuted}
                />

                {waiterMode === 'REGISTER' ? (
                  <>
                    <Text style={styles.label}>Confirm Password</Text>
                    <TextInput
                      style={styles.input}
                      value={waiterConfirmPassword}
                      onChangeText={setWaiterConfirmPassword}
                      secureTextEntry
                      placeholder="Re-enter password"
                      placeholderTextColor={colors.textMuted}
                    />
                    <Text style={styles.hintText}>
                      New waiter accounts start as PENDING until an admin approves and assigns you
                      to a hotel outlet.
                    </Text>
                  </>
                ) : null}

                <Pressable
                  style={[styles.primaryBtn, loading && styles.btnDisabled]}
                  onPress={waiterMode === 'LOGIN' ? handleWaiterLogin : handleWaiterRegister}
                  disabled={loading}
                >
                  {loading ? (
                    <ActivityIndicator color={colors.textInverse} />
                  ) : (
                    <Text style={styles.primaryBtnText}>
                      {waiterMode === 'LOGIN' ? 'Sign In as Waiter' : 'Submit Waiter Registration'}
                    </Text>
                  )}
                </Pressable>
              </View>
            ) : (
              <View style={styles.form}>
                <Text style={styles.label}>Staff Email</Text>
                <TextInput
                  style={styles.input}
                  value={email}
                  onChangeText={setEmail}
                  autoCapitalize="none"
                  keyboardType="email-address"
                  placeholder="cashier@hotel.com"
                  placeholderTextColor={colors.textMuted}
                />

                <Text style={styles.label}>Password</Text>
                <TextInput
                  style={styles.input}
                  value={cashierPassword}
                  onChangeText={setCashierPassword}
                  secureTextEntry
                  placeholder="Enter password"
                  placeholderTextColor={colors.textMuted}
                />

                <Pressable
                  style={[styles.primaryBtn, loading && styles.btnDisabled]}
                  onPress={handleCashierLogin}
                  disabled={loading}
                >
                  {loading ? (
                    <ActivityIndicator color={colors.textInverse} />
                  ) : (
                    <Text style={styles.primaryBtnText}>Sign In as Cashier / Manager</Text>
                  )}
                </Pressable>
              </View>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollContent: {
    flexGrow: 1,
    padding: spacing.xl,
    justifyContent: 'center',
    gap: spacing.xl,
  },
  serverPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: spacing.sm,
  },
  serverLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  serverUrl: {
    fontSize: 12,
    color: colors.textSecondary,
    fontWeight: '600',
    flex: 1,
  },
  serverAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  serverActionText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primary,
  },
  brandBlock: {
    alignItems: 'center',
    gap: 6,
  },
  logoCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  appTitle: {
    fontSize: 24,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  appSubtitle: {
    fontSize: 13,
    color: colors.textSecondary,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.xl,
    padding: spacing.xl,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.lg,
    ...shadows.card,
  },
  roleTabs: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.lg,
    padding: 4,
    gap: 4,
  },
  roleTab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: spacing.md,
    borderRadius: radii.md,
  },
  roleTabActive: {
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  roleTabText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  roleTabTextActive: {
    color: colors.primaryDark,
    fontWeight: '700',
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.dangerLight,
    borderRadius: radii.md,
    padding: spacing.md,
  },
  errorText: {
    flex: 1,
    fontSize: 13,
    color: colors.danger,
    fontWeight: '600',
  },
  infoBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.primaryTint,
    borderRadius: radii.md,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.primaryLight,
  },
  infoText: {
    flex: 1,
    fontSize: 13,
    color: colors.primaryDark,
    fontWeight: '600',
  },
  form: {
    gap: spacing.sm,
  },
  modeSwitchRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginBottom: 4,
  },
  modePill: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
  },
  modePillActive: {
    borderColor: colors.primary,
    backgroundColor: colors.primaryTint,
  },
  modePillText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  modePillTextActive: {
    color: colors.primaryDark,
    fontWeight: '700',
  },
  label: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textSecondary,
    marginTop: 4,
  },
  input: {
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    fontSize: 15,
    color: colors.textPrimary,
    backgroundColor: colors.background,
  },
  hintText: {
    fontSize: 12,
    color: colors.textMuted,
    lineHeight: 17,
    marginTop: 2,
  },
  primaryBtn: {
    backgroundColor: colors.primary,
    borderRadius: radii.md,
    paddingVertical: spacing.lg,
    alignItems: 'center',
    marginTop: spacing.md,
  },
  primaryBtnText: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textInverse,
  },
  btnDisabled: {
    opacity: 0.6,
  },
});
