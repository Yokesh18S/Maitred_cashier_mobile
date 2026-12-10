import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { PaymentMethod, ReceiptDeliveryStatus } from '../services/api/types';
import { usePos, type TableCustomerSummary } from '../state/PosContext';
import { colors, formatCurrency, radii, shadows, spacing } from '../theme';
import { calculateTotals, isValidTenDigitPhone, normalizePhoneDigits } from '../utils/billing';

interface CustomerBillingModalProps {
  visible: boolean;
  customer: TableCustomerSummary | null;
  onClose: () => void;
  onSettled: (tableFreed: boolean) => void;
}

const PAYMENT_METHODS: PaymentMethod[] = ['Cash', 'UPI', 'Card'];

export function CustomerBillingModal({
  visible,
  customer,
  onClose,
  onSettled,
}: CustomerBillingModalProps) {
  if (!visible || !customer) return null;
  return (
    <CustomerBillingModalContent
      customer={customer}
      onClose={onClose}
      onSettled={onSettled}
    />
  );
}

function CustomerBillingModalContent({
  customer,
  onClose,
  onSettled,
}: {
  customer: TableCustomerSummary;
  onClose: () => void;
  onSettled: (tableFreed: boolean) => void;
}) {
  const { tenantConfig, settleCustomerOrders, retryWhatsAppReceipt } = usePos();
  const cur = tenantConfig?.currencySymbol ?? '₹';

  const billSummary = useMemo(() => {
    const items = customer.orders
      .filter((o) => o.status !== 'CANCELLED')
      .flatMap((o) =>
        o.items
          .filter((i) => i.status !== 'CANCELLED')
          .map((i) => ({
            key: `${o.id}_${i.id}`,
            name: i.name,
            quantity: i.quantity,
            price: i.price,
            amount: i.price * i.quantity,
          })),
      );
    const subtotal = items.reduce((s, i) => s + i.amount, 0);
    const totals = calculateTotals(subtotal);
    return { items, ...totals };
  }, [customer]);

  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('Cash');
  const [tenderedInput, setTenderedInput] = useState(
    billSummary.totalAmount > 0 ? String(Math.ceil(billSummary.totalAmount)) : '',
  );
  const [receiptPhone, setReceiptPhone] = useState(
    normalizePhoneDigits(customer.customerPhone),
  );
  const [submitting, setSubmitting] = useState(false);
  const [settledOutcome, setSettledOutcome] = useState<{
    billId: string;
    tableFreed: boolean;
    receiptStatus: ReceiptDeliveryStatus;
    receiptMessage: string;
  } | null>(null);
  const [retrying, setRetrying] = useState(false);

  const quickCashChips = useMemo(() => {
    const exact = Math.ceil(billSummary.totalAmount);
    const candidates = new Set<number>([exact]);
    const rounded100 = Math.ceil(exact / 100) * 100;
    const rounded500 = Math.ceil(exact / 500) * 500;
    if (rounded100 > exact) candidates.add(rounded100);
    if (rounded500 > exact) candidates.add(rounded500);
    candidates.add(exact + 50);
    candidates.add(exact + 100);
    candidates.add(exact + 500);
    return Array.from(candidates)
      .filter((n) => n >= exact && n > 0)
      .sort((a, b) => a - b)
      .slice(0, 5);
  }, [billSummary.totalAmount]);

  const tenderedNumeric = Number(tenderedInput) || 0;
  const changeDue = Math.max(0, tenderedNumeric - billSummary.totalAmount);

  const handleSettle = async () => {
    if (customer.orders.length === 0) {
      Alert.alert('Nothing to Settle', 'Send items to kitchen before settling this customer bill.');
      return;
    }
    const cleanPhone = normalizePhoneDigits(receiptPhone);
    if (cleanPhone && !isValidTenDigitPhone(cleanPhone)) {
      Alert.alert('Invalid Phone', 'Enter a valid 10-digit customer mobile number for WhatsApp delivery.');
      return;
    }
    if (paymentMethod === 'Cash' && tenderedNumeric < billSummary.totalAmount) {
      Alert.alert('Insufficient Cash', 'Tendered amount is less than the bill total.');
      return;
    }

    setSubmitting(true);
    try {
      const amountPaid = paymentMethod === 'Cash' ? tenderedNumeric : billSummary.totalAmount;
      const result = await settleCustomerOrders({
        customerSessionId: customer.customerSessionId,
        receiptPhone: cleanPhone,
        paymentMethod,
        amountPaid,
      });

      if (result.receiptStatus === 'FAILED') {
        setSettledOutcome({
          billId: result.billId,
          tableFreed: result.tableFreed,
          receiptStatus: result.receiptStatus,
          receiptMessage: result.receiptMessage,
        });
      } else {
        Alert.alert(
          'Customer Bill Settled',
          `Closed ${customer.runningBillId} (${formatCurrency(billSummary.totalAmount, cur)}). ${result.receiptMessage}`,
        );
        onSettled(result.tableFreed);
      }
    } catch (error) {
      Alert.alert(
        'Settlement Failed',
        error instanceof Error ? error.message : 'Could not complete settlement.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetryWhatsApp = async () => {
    if (!settledOutcome) return;
    setRetrying(true);
    try {
      const res = await retryWhatsAppReceipt(settledOutcome.billId);
      if (res.sent) {
        Alert.alert('WhatsApp Delivered', res.message);
        onSettled(settledOutcome.tableFreed);
      } else {
        setSettledOutcome({
          ...settledOutcome,
          receiptMessage: res.message,
        });
      }
    } finally {
      setRetrying(false);
    }
  };

  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.outletName}>{tenantConfig?.name ?? 'Outlet'}</Text>
              <Text style={styles.title}>
                Settle {customer.runningBillId} • Table {customer.tableNumber}
              </Text>
              <Text style={styles.subtitle}>
                Independent Customer Session ({customer.customerPhone || 'No phone'})
              </Text>
            </View>
            <Pressable
              onPress={() => {
                if (settledOutcome) {
                  onSettled(settledOutcome.tableFreed);
                } else {
                  onClose();
                }
              }}
              style={styles.closeBtn}
              hitSlop={8}
            >
              <Ionicons name="close" size={22} color={colors.textSecondary} />
            </Pressable>
          </View>

          <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent}>
            {settledOutcome ? (
              <View style={styles.settledFailureBox}>
                <Ionicons name="checkmark-circle" size={24} color={colors.success} />
                <Text style={styles.settledHeading}>
                  Payment Confirmed ({formatCurrency(billSummary.totalAmount, cur)})
                </Text>
                <Text style={styles.settledBody}>
                  {customer.runningBillId} is CLOSED. Automatic WhatsApp PDF delivery failed:{' '}
                  {settledOutcome.receiptMessage}
                </Text>
                <Pressable
                  style={[styles.retryWaBtn, retrying && styles.btnDisabled]}
                  disabled={retrying}
                  onPress={handleRetryWhatsApp}
                >
                  {retrying ? (
                    <ActivityIndicator size="small" color={colors.textInverse} />
                  ) : (
                    <>
                      <Ionicons name="logo-whatsapp" size={18} color={colors.textInverse} />
                      <Text style={styles.retryWaText}>Retry WhatsApp Receipt</Text>
                    </>
                  )}
                </Pressable>
                <Pressable
                  style={styles.doneBtn}
                  onPress={() => onSettled(settledOutcome.tableFreed)}
                >
                  <Text style={styles.doneBtnText}>Done (Keep Bill Closed)</Text>
                </Pressable>
              </View>
            ) : (
              <>
                {customer.cartItems.length > 0 ? (
                  <View style={styles.warningBox}>
                    <Ionicons name="information-circle-outline" size={18} color={colors.warning} />
                    <Text style={styles.warningText}>
                      This customer has {customer.cartItems.length} unplaced item(s) in cart. Send
                      to kitchen first if they should be included in this bill.
                    </Text>
                  </View>
                ) : null}

                <View style={styles.billBox}>
                  {billSummary.items.map((item, idx) => (
                    <View key={`${item.key}-${idx}`} style={styles.billRow}>
                      <Text style={styles.billItemName} numberOfLines={1}>
                        {item.name} ({formatCurrency(item.price, cur)} × {item.quantity})
                      </Text>
                      <Text style={styles.billItemAmt}>{formatCurrency(item.amount, cur)}</Text>
                    </View>
                  ))}
                  <View style={styles.divider} />
                  <View style={styles.billRow}>
                    <Text style={styles.metaLabel}>Subtotal</Text>
                    <Text style={styles.metaValue}>{formatCurrency(billSummary.subtotal, cur)}</Text>
                  </View>
                  <View style={styles.billRow}>
                    <Text style={styles.metaLabel}>Taxes & Service Charges</Text>
                    <Text style={styles.metaValue}>{formatCurrency(0, cur)}</Text>
                  </View>
                  <View style={[styles.billRow, styles.totalRow]}>
                    <Text style={styles.totalLabel}>Payable Total (Tax-Free)</Text>
                    <Text style={styles.totalAmt}>{formatCurrency(billSummary.totalAmount, cur)}</Text>
                  </View>
                </View>

                <Text style={styles.sectionLabel}>Payment Method</Text>
                <View style={styles.methodRow}>
                  {PAYMENT_METHODS.map((method) => {
                    const active = paymentMethod === method;
                    return (
                      <Pressable
                        key={method}
                        onPress={() => setPaymentMethod(method)}
                        style={[styles.methodChip, active && styles.methodChipActive]}
                      >
                        <Text style={[styles.methodText, active && styles.methodTextActive]}>
                          {method}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                {paymentMethod === 'Cash' ? (
                  <View style={styles.cashBox}>
                    <Text style={styles.sectionLabel}>Cash Tendered ({cur})</Text>
                    <TextInput
                      style={styles.input}
                      value={tenderedInput}
                      onChangeText={setTenderedInput}
                      keyboardType="decimal-pad"
                      placeholder="Enter amount received"
                      placeholderTextColor={colors.textMuted}
                    />
                    <View style={styles.denomRow}>
                      {quickCashChips.map((amt, idx) => (
                        <Pressable
                          key={`${amt}-${idx}`}
                          style={styles.denomChip}
                          onPress={() => setTenderedInput(String(amt))}
                        >
                          <Text style={styles.denomText}>{cur}{amt}</Text>
                        </Pressable>
                      ))}
                    </View>
                    <View style={styles.changeRow}>
                      <Text style={styles.changeLabel}>Change Due</Text>
                      <Text style={styles.changeValue}>{formatCurrency(changeDue, cur)}</Text>
                    </View>
                  </View>
                ) : null}

                <Text style={styles.sectionLabel}>
                  Customer Mobile Number (Automatic WhatsApp PDF Receipt)
                </Text>
                <TextInput
                  style={styles.input}
                  value={receiptPhone}
                  onChangeText={setReceiptPhone}
                  keyboardType="phone-pad"
                  placeholder="10-digit WhatsApp mobile number"
                  placeholderTextColor={colors.textMuted}
                  maxLength={10}
                />
                <View style={styles.autoWaNote}>
                  <Ionicons name="logo-whatsapp" size={16} color="#16A34A" />
                  <Text style={styles.autoWaText}>
                    On settlement, only this customer&apos;s tax-free receipt is automatically sent
                    to the mobile number above via the backend WhatsApp Cloud API.
                  </Text>
                </View>
              </>
            )}
          </ScrollView>

          {!settledOutcome ? (
            <View style={styles.footer}>
              <Pressable style={styles.cancelBtn} onPress={onClose}>
                <Text style={styles.cancelText}>Close</Text>
              </Pressable>
              <Pressable
                style={[styles.settleBtn, submitting && styles.btnDisabled]}
                onPress={handleSettle}
                disabled={submitting}
              >
                {submitting ? (
                  <ActivityIndicator size="small" color={colors.textInverse} />
                ) : (
                  <Text style={styles.settleText}>
                    Confirm & Settle {formatCurrency(billSummary.totalAmount, cur)}
                  </Text>
                )}
              </Pressable>
            </View>
          ) : null}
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
    maxHeight: '92%',
    ...shadows.modal,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.lg,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  outletName: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primary,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  title: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.textPrimary,
    marginTop: 2,
  },
  subtitle: {
    fontSize: 12,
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
  },
  settledFailureBox: {
    backgroundColor: colors.background,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    alignItems: 'center',
    gap: spacing.md,
  },
  settledHeading: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  settledBody: {
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 19,
  },
  retryWaBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    backgroundColor: '#16A34A',
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
    borderRadius: radii.md,
    width: '100%',
  },
  retryWaText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textInverse,
  },
  doneBtn: {
    paddingVertical: spacing.sm,
  },
  doneBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  warningBox: {
    flexDirection: 'row',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radii.md,
    backgroundColor: colors.warningLight,
    alignItems: 'flex-start',
  },
  warningText: {
    flex: 1,
    fontSize: 12,
    color: '#92400E',
    lineHeight: 17,
  },
  billBox: {
    backgroundColor: colors.background,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: 6,
  },
  billRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
  },
  billItemName: {
    flex: 1,
    fontSize: 13,
    color: colors.textPrimary,
    fontWeight: '500',
  },
  billItemAmt: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  divider: {
    height: 1,
    backgroundColor: colors.border,
    marginVertical: 4,
  },
  metaLabel: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  metaValue: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  totalRow: {
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  totalLabel: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  totalAmt: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.primaryDark,
  },
  sectionLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  methodRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  methodChip: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radii.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
    backgroundColor: colors.surface,
  },
  methodChipActive: {
    borderColor: colors.primary,
    backgroundColor: colors.primaryTint,
  },
  methodText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  methodTextActive: {
    color: colors.primaryDark,
    fontWeight: '700',
  },
  cashBox: {
    gap: spacing.sm,
    backgroundColor: colors.background,
    borderRadius: radii.lg,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  input: {
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    fontSize: 14,
    color: colors.textPrimary,
    backgroundColor: colors.surface,
  },
  denomRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  denomChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.primaryLight,
    backgroundColor: colors.primaryTint,
  },
  denomText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  changeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 4,
  },
  changeLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  changeValue: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.success,
  },
  autoWaNote: {
    flexDirection: 'row',
    gap: spacing.sm,
    backgroundColor: colors.successLight,
    borderRadius: radii.md,
    padding: spacing.md,
    alignItems: 'flex-start',
  },
  autoWaText: {
    flex: 1,
    fontSize: 12,
    color: '#166534',
    lineHeight: 17,
  },
  footer: {
    flexDirection: 'row',
    gap: spacing.md,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.lg,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  cancelBtn: {
    flex: 1,
    paddingVertical: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
  },
  cancelText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  settleBtn: {
    flex: 2,
    paddingVertical: spacing.md,
    borderRadius: radii.md,
    backgroundColor: colors.primary,
    alignItems: 'center',
  },
  settleText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textInverse,
  },
  btnDisabled: {
    opacity: 0.6,
  },
});
