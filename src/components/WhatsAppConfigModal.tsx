import React, { useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { dispatchReceipt } from '../services/whatsapp';
import { usePos } from '../state/PosContext';
import { colors, radii, shadows, spacing } from '../theme';
import { isValidTenDigitPhone, normalizePhoneDigits } from '../utils/billing';

interface WhatsAppConfigModalProps {
  visible: boolean;
  onClose: () => void;
}

export function WhatsAppConfigModal({ visible, onClose }: WhatsAppConfigModalProps) {
  if (!visible) return null;
  return <WhatsAppConfigModalContent onClose={onClose} />;
}

function WhatsAppConfigModalContent({ onClose }: { onClose: () => void }) {
  const { tenantConfig, whatsAppPrefs, updateWhatsAppPrefs } = usePos();
  const [autoSend, setAutoSend] = useState(whatsAppPrefs.autoSendOnSettle);
  const [testPhone, setTestPhone] = useState(whatsAppPrefs.lastTestPhone);
  const [sendingTest, setSendingTest] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const handleToggleAutoSend = async (val: boolean) => {
    setAutoSend(val);
    await updateWhatsAppPrefs({
      autoSendOnSettle: val,
      lastTestPhone: testPhone.trim(),
    });
  };

  const handleSendTest = async () => {
    if (!tenantConfig) return;
    const digits = normalizePhoneDigits(testPhone);
    if (!isValidTenDigitPhone(digits) && digits.length < 10) {
      setStatusMsg({ ok: false, text: 'Enter a valid recipient phone number (at least 10 digits).' });
      return;
    }

    setSendingTest(true);
    setStatusMsg(null);
    try {
      await updateWhatsAppPrefs({
        autoSendOnSettle: autoSend,
        lastTestPhone: digits,
      });

      const res = await dispatchReceipt(
        tenantConfig.id,
        {
          orderId: `TEST-${Date.now()}`,
          billNo: `TEST-${Math.floor(1000 + Math.random() * 9000)}`,
          phone: digits,
          customerName: 'Test Recipient',
          tableNumber: '1',
          items: [{ name: 'Sample Menu Item', quantity: 1, price: 100, amount: 100 }],
          subtotal: 100,
          serviceChargeAmount: 0,
          totalAmount: 100,
          paymentMethod: 'UPI',
          tenant: tenantConfig,
        },
        true,
      );
      setStatusMsg({ ok: true, text: `${res.message} (${res.channel})` });
    } catch (error) {
      setStatusMsg({
        ok: false,
        text: error instanceof Error ? error.message : 'Failed to dispatch test receipt.',
      });
    } finally {
      setSendingTest(false);
    }
  };

  const wa = tenantConfig?.whatsapp;

  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View>
              <Text style={styles.title}>WhatsApp & Digital Receipts</Text>
              <Text style={styles.subtitle}>
                {tenantConfig?.name ?? 'Tenant'} server-configured receipt dispatch
              </Text>
            </View>
            <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
              <Ionicons name="close" size={22} color={colors.textSecondary} />
            </Pressable>
          </View>

          <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent}>
            <View style={styles.infoCard}>
              <View style={styles.rowBetween}>
                <Text style={styles.infoLabel}>Backend WhatsApp Dispatch</Text>
                <View
                  style={[
                    styles.statusPill,
                    wa?.enabled ? styles.pillActive : styles.pillMuted,
                  ]}
                >
                  <Text
                    style={[
                      styles.statusPillText,
                      { color: wa?.enabled ? colors.success : colors.textSecondary },
                    ]}
                  >
                    {wa?.enabled ? 'ENABLED' : 'FALLBACK ONLY'}
                  </Text>
                </View>
              </View>
              <Text style={styles.infoDetail}>
                Template: {wa?.templateName ?? 'Configured server-side'}
              </Text>
              {wa?.senderMetadata?.senderNumber ? (
                <Text style={styles.infoDetail}>
                  Sender: {wa.senderMetadata.senderNumber}
                </Text>
              ) : null}
              <Text style={styles.infoNote}>
                WABA credentials and templates are managed securely on the backend per tenant. If
                backend dispatch is unavailable, direct WhatsApp sharing is used as fallback.
              </Text>
            </View>

            <View style={styles.toggleRow}>
              <View style={{ flex: 1, paddingRight: spacing.md }}>
                <Text style={styles.toggleTitle}>Auto-send Receipt on Settlement</Text>
                <Text style={styles.toggleSub}>
                  Automatically dispatch digital invoice when settling a customer or table bill.
                </Text>
              </View>
              <Switch
                value={autoSend}
                onValueChange={handleToggleAutoSend}
                trackColor={{ false: colors.borderStrong, true: colors.primaryLight }}
                thumbColor={autoSend ? colors.primary : colors.surface}
              />
            </View>

            <Text style={styles.sectionLabel}>Send Test Receipt Message</Text>
            <TextInput
              style={styles.input}
              value={testPhone}
              onChangeText={setTestPhone}
              keyboardType="phone-pad"
              placeholder="Enter 10-digit recipient mobile number"
              placeholderTextColor={colors.textMuted}
              maxLength={15}
            />

            <Pressable
              style={[styles.sendBtn, sendingTest && styles.btnDisabled]}
              onPress={handleSendTest}
              disabled={sendingTest}
            >
              {sendingTest ? (
                <ActivityIndicator size="small" color={colors.textInverse} />
              ) : (
                <Ionicons name="logo-whatsapp" size={18} color={colors.textInverse} />
              )}
              <Text style={styles.sendBtnText}>
                {sendingTest ? 'Sending...' : 'Send Test Template / Receipt'}
              </Text>
            </Pressable>

            {statusMsg ? (
              <View
                style={[
                  styles.statusBanner,
                  statusMsg.ok ? styles.bannerOk : styles.bannerErr,
                ]}
              >
                <Text
                  style={[
                    styles.statusText,
                    { color: statusMsg.ok ? colors.success : colors.danger },
                  ]}
                >
                  {statusMsg.text}
                </Text>
              </View>
            ) : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    maxHeight: '85%',
    ...shadows.modal,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.lg,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  subtitle: {
    fontSize: 13,
    color: colors.textSecondary,
    marginTop: 2,
  },
  closeBtn: {
    padding: spacing.xs,
  },
  body: {
    paddingHorizontal: spacing.xl,
  },
  bodyContent: {
    paddingVertical: spacing.lg,
    gap: spacing.md,
    paddingBottom: spacing.xxl,
  },
  infoCard: {
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.lg,
    padding: spacing.md,
    gap: 6,
  },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  infoLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  statusPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radii.pill,
  },
  pillActive: {
    backgroundColor: colors.successLight,
  },
  pillMuted: {
    backgroundColor: colors.surfaceAlt,
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  infoDetail: {
    fontSize: 13,
    color: colors.textSecondary,
    fontWeight: '500',
  },
  infoNote: {
    fontSize: 12,
    color: colors.textMuted,
    lineHeight: 17,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.lg,
    backgroundColor: colors.surface,
  },
  toggleTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  toggleSub: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
  },
  sectionLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textSecondary,
    marginTop: spacing.xs,
  },
  input: {
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    fontSize: 14,
    color: colors.textPrimary,
  },
  sendBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    backgroundColor: '#16A34A',
    borderRadius: radii.md,
    paddingVertical: spacing.md,
  },
  sendBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textInverse,
  },
  btnDisabled: {
    opacity: 0.6,
  },
  statusBanner: {
    borderRadius: radii.md,
    padding: spacing.md,
    borderWidth: 1,
  },
  bannerOk: {
    backgroundColor: colors.successLight,
    borderColor: '#86EFAC',
  },
  bannerErr: {
    backgroundColor: colors.dangerLight,
    borderColor: '#FCA5A5',
  },
  statusText: {
    fontSize: 13,
    fontWeight: '600',
  },
});
