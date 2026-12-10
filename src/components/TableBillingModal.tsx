import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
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
import type { PaymentMethod, Table } from '../services/api/types';
import { usePos, type TableCustomerSummary } from '../state/PosContext';
import { colors, formatCurrency, radii, shadows, spacing } from '../theme';

interface TableBillingModalProps {
  visible: boolean;
  table: Table | null;
  customers: TableCustomerSummary[];
  onClose: () => void;
  onSettled: () => void;
}

const PAYMENT_METHODS: PaymentMethod[] = ['Cash', 'UPI', 'Card'];

export function TableBillingModal({
  visible,
  table,
  customers,
  onClose,
  onSettled,
}: TableBillingModalProps) {
  if (!visible || !table) return null;
  return (
    <TableBillingModalContent
      table={table}
      customers={customers}
      onClose={onClose}
      onSettled={onSettled}
    />
  );
}

function TableBillingModalContent({
  table,
  customers,
  onClose,
  onSettled,
}: {
  table: Table;
  customers: TableCustomerSummary[];
  onClose: () => void;
  onSettled: () => void;
}) {
  const { tenantConfig, whatsAppPrefs, settleEntireTable } = usePos();
  const cur = tenantConfig?.currencySymbol ?? '₹';

  const summary = useMemo(() => {
    const grandTotal = customers.reduce((s, c) => s + c.runningTotal, 0);
    const unplacedCount = customers.reduce((s, c) => s + c.cartItems.length, 0);
    const orderCount = customers.reduce((s, c) => s + c.orders.length, 0);
    return { grandTotal, unplacedCount, orderCount };
  }, [customers]);

  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('Cash');
  const [tenderedInput, setTenderedInput] = useState(
    summary.grandTotal > 0 ? String(Math.ceil(summary.grandTotal)) : '',
  );
  const [sendWhatsApp, setSendWhatsApp] = useState(whatsAppPrefs.autoSendOnSettle);
  const [submitting, setSubmitting] = useState(false);

  const tenderedNumeric = Number(tenderedInput) || 0;
  const changeDue = Math.max(0, tenderedNumeric - summary.grandTotal);

  const handleSettleTable = async () => {
    if (!table) return;
    if (summary.orderCount === 0 && summary.unplacedCount === 0) {
      Alert.alert('Nothing to Settle', 'No active orders or cart items exist on this table.');
      return;
    }
    if (paymentMethod === 'Cash' && tenderedNumeric < summary.grandTotal) {
      Alert.alert('Insufficient Cash', 'Tendered amount is less than the consolidated table total.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await settleEntireTable({
        tableNumber: table.tableNumber,
        isAc: table.isAc,
        paymentMethod,
        amountPaid: paymentMethod === 'Cash' ? tenderedNumeric : summary.grandTotal,
        sendWhatsAppReceipts: sendWhatsApp,
      });

      const placedNote =
        res.placedDraftCount > 0
          ? ` Auto-placed ${res.placedDraftCount} unplaced cart(s) and settled ${res.settledCount} order(s).`
          : ` Settled ${res.settledCount} order(s).`;

      Alert.alert('Table Settled', `Table ${table.tableNumber} is now vacant.${placedNote}`);
      onSettled();
    } catch (error) {
      Alert.alert(
        'Table Settlement Failed',
        error instanceof Error ? error.message : 'Unable to settle table.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.outletName}>{tenantConfig?.name ?? 'Outlet'}</Text>
              <Text style={styles.title}>Consolidated Table {table.tableNumber} Bill</Text>
              <Text style={styles.subtitle}>
                {customers.length} Customer(s) • {table.section}
              </Text>
            </View>
            <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
              <Ionicons name="close" size={22} color={colors.textSecondary} />
            </Pressable>
          </View>

          <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent}>
            {summary.unplacedCount > 0 ? (
              <View style={styles.infoBox}>
                <Ionicons name="flash-outline" size={18} color={colors.info} />
                <Text style={styles.infoText}>
                  {summary.unplacedCount} unplaced item(s) in customer carts will be automatically
                  placed as KOT orders and settled together using {paymentMethod}.
                </Text>
              </View>
            ) : null}

            <View style={styles.listCard}>
              {customers.map((c, idx) => (
                <View
                  key={`${c.customerSessionId || c.runningBillId || 'cust'}-${idx}`}
                  style={[styles.customerRow, idx > 0 && styles.customerDivider]}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.customerName}>{c.runningBillId}</Text>
                    <Text style={styles.customerMeta}>
                      Mobile: {c.customerPhone || 'Walk-in'} • {c.orders.length}{' '}
                      KOT(s)
                      {c.cartItems.length > 0 ? ` + ${c.cartItems.length} unplaced` : ''}
                    </Text>
                  </View>
                  <Text style={styles.customerAmount}>{formatCurrency(c.runningTotal, cur)}</Text>
                </View>
              ))}

              <View style={styles.grandRow}>
                <Text style={styles.grandLabel}>Table Grand Total</Text>
                <Text style={styles.grandAmount}>{formatCurrency(summary.grandTotal, cur)}</Text>
              </View>
            </View>

            <Text style={styles.sectionLabel}>Global Payment Method</Text>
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
                  placeholder="Enter total cash received"
                  placeholderTextColor={colors.textMuted}
                />
                <View style={styles.changeRow}>
                  <Text style={styles.changeLabel}>Change Due</Text>
                  <Text style={styles.changeValue}>{formatCurrency(changeDue, cur)}</Text>
                </View>
              </View>
            ) : null}

            <View style={styles.switchRow}>
              <Text style={styles.switchLabel}>Auto-send WhatsApp Receipt</Text>
              <Switch
                value={sendWhatsApp}
                onValueChange={setSendWhatsApp}
                trackColor={{ false: colors.borderStrong, true: colors.primaryLight }}
                thumbColor={sendWhatsApp ? colors.primary : colors.surface}
              />
            </View>
          </ScrollView>

          <View style={styles.footer}>
            <Pressable style={styles.cancelBtn} onPress={onClose}>
              <Text style={styles.cancelText}>Close</Text>
            </Pressable>
            <Pressable
              style={[styles.settleBtn, submitting && styles.btnDisabled]}
              onPress={handleSettleTable}
              disabled={submitting}
            >
              {submitting ? (
                <ActivityIndicator size="small" color={colors.textInverse} />
              ) : (
                <Text style={styles.settleText}>
                  Settle Entire Table ({formatCurrency(summary.grandTotal, cur)})
                </Text>
              )}
            </Pressable>
          </View>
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
    maxHeight: '90%',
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
    fontSize: 18,
    fontWeight: '700',
    color: colors.textPrimary,
    marginTop: 2,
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
  },
  infoBox: {
    flexDirection: 'row',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radii.md,
    backgroundColor: colors.infoLight,
    alignItems: 'flex-start',
  },
  infoText: {
    flex: 1,
    fontSize: 12,
    color: '#1E3A8A',
    lineHeight: 17,
  },
  listCard: {
    backgroundColor: colors.background,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
  },
  customerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: spacing.sm,
  },
  customerDivider: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  customerName: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  customerMeta: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
  },
  customerAmount: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  grandRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: spacing.md,
    marginTop: spacing.xs,
    borderTopWidth: 1,
    borderTopColor: colors.borderStrong,
  },
  grandLabel: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  grandAmount: {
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
  changeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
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
  switchRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  switchLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textPrimary,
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
