import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import type { OrderStatus, Table } from '../services/api/types';
import { usePos, type TableCustomerSummary } from '../state/PosContext';
import { colors, formatCurrency, radii, shadows, spacing } from '../theme';

interface CustomerListScreenProps {
  table: Table;
  onBack: () => void;
  onAddItems: (customerSessionId: string) => void;
  onViewActiveBill: (customerSessionId: string) => void;
  onSettleCustomer: (customer: TableCustomerSummary) => void;
  onViewTableBill: () => void;
}

function getKdsBadgeColor(status: OrderStatus | null): { bg: string; fg: string; label: string } {
  switch (status) {
    case 'READY':
      return { bg: '#FEF08A', fg: '#854D0E', label: 'Ready to Serve' };
    case 'PREPARING':
      return { bg: colors.purpleLight, fg: '#6D28D9', label: 'Preparing' };
    case 'PENDING':
      return { bg: colors.infoLight, fg: '#1D4ED8', label: 'KOT Sent' };
    case 'SERVED':
      return { bg: colors.successLight, fg: '#166534', label: 'Served' };
    default:
      return { bg: colors.surfaceAlt, fg: colors.textSecondary, label: 'Running Bill (New)' };
  }
}

export function CustomerListScreen({
  table,
  onBack,
  onAddItems,
  onViewActiveBill,
  onSettleCustomer,
  onViewTableBill,
}: CustomerListScreenProps) {
  const {
    getCustomersForTable,
    addCustomerToTable,
    failedReceipts,
    retryWhatsAppReceipt,
    dismissFailedReceipt,
    tenantConfig,
  } = usePos();
  const customers = getCustomersForTable(table.tableNumber);
  const tableFailedReceipts = failedReceipts.filter(
    (r) => String(r.tableNumber) === String(table.tableNumber),
  );
  const cur = tenantConfig?.currencySymbol ?? '₹';

  const [addModalOpen, setAddModalOpen] = useState(false);
  const [phoneInput, setPhoneInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [retryingBillId, setRetryingBillId] = useState<string | null>(null);

  const tableTotal = customers.reduce((s, c) => s + c.runningTotal, 0);

  const handleAddCustomer = async () => {
    setCreating(true);
    try {
      const res = await addCustomerToTable(table, phoneInput);
      if (!res.ok) {
        setFormError(res.error ?? 'Invalid mobile number.');
        return;
      }
      // Return to the customer list as required
      setAddModalOpen(false);
      setPhoneInput('');
      setFormError(null);
    } finally {
      setCreating(false);
    }
  };

  const handleRetryReceipt = async (billId: string) => {
    setRetryingBillId(billId);
    try {
      const res = await retryWhatsAppReceipt(billId);
      Alert.alert(
        res.sent ? 'Receipt Sent' : 'Retry Failed',
        res.message,
      );
    } finally {
      setRetryingBillId(null);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <Pressable onPress={onBack} style={styles.backBtn} hitSlop={8}>
          <Ionicons name="arrow-back" size={22} color={colors.textPrimary} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.breadcrumb}>
            Tables › Table {table.tableNumber}
          </Text>
          <Text style={styles.title}>
            Table {table.tableNumber} • {customers.length} Customer(s)
          </Text>
        </View>
        <Pressable
          style={styles.addHeaderBtn}
          onPress={() => {
            setFormError(null);
            setPhoneInput('');
            setAddModalOpen(true);
          }}
        >
          <Ionicons name="person-add-outline" size={16} color={colors.textInverse} />
          <Text style={styles.addHeaderText}>+ Add Customer</Text>
        </Pressable>
      </View>

      {tableFailedReceipts.length > 0 ? (
        <View style={styles.retryList}>
          {tableFailedReceipts.map((fr, idx) => (
            <View key={`${fr.billId}-${idx}`} style={styles.retryBanner}>
              <View style={{ flex: 1 }}>
                <Text style={styles.retryTitle}>
                  WhatsApp failed for {fr.billNo ?? fr.billId} ({fr.phone})
                </Text>
                <Text style={styles.retrySub} numberOfLines={2}>
                  Payment is settled ({formatCurrency(fr.totalAmount, cur)}). {fr.error}
                </Text>
              </View>
              <Pressable
                style={styles.retryBtn}
                disabled={retryingBillId === fr.billId}
                onPress={() => handleRetryReceipt(fr.billId)}
              >
                <Text style={styles.retryBtnText}>
                  {retryingBillId === fr.billId ? 'Sending...' : 'Retry WhatsApp'}
                </Text>
              </Pressable>
              <Pressable onPress={() => dismissFailedReceipt(fr.billId)} hitSlop={8}>
                <Ionicons name="close" size={18} color={colors.textSecondary} />
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}

      <FlatList
        data={customers}
        keyExtractor={(item, index) =>
          item?.customerSessionId ? `${item.customerSessionId}-${index}` : `cust-${index}`
        }
        contentContainerStyle={styles.listContent}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Ionicons name="people-outline" size={44} color={colors.textMuted} />
            <Text style={styles.emptyTitle}>No active customers at Table {table.tableNumber}</Text>
            <Text style={styles.emptySub}>
              Tap &quot;+ Add Customer&quot; and enter the customer&apos;s mobile number to create an independent running bill.
            </Text>
            <Pressable
              style={styles.emptyCta}
              onPress={() => {
                setFormError(null);
                setPhoneInput('');
                setAddModalOpen(true);
              }}
            >
              <Ionicons name="add" size={18} color={colors.textInverse} />
              <Text style={styles.emptyCtaText}>+ Add Customer</Text>
            </Pressable>
          </View>
        }
        renderItem={({ item, index }) => {
          const badge = getKdsBadgeColor(item.dominantStatus);
          const totalItems =
            item.activeOrderItemCount +
            item.cartItems.reduce((s, c) => s + c.quantity, 0);

          return (
            <View style={styles.customerCard}>
              <View style={styles.cardHeader}>
                <View style={{ flex: 1 }}>
                  <View style={styles.titleRow}>
                    <Text style={styles.customerName}>Customer #{index + 1}</Text>
                    <View style={styles.billIdPill}>
                      <Text style={styles.billIdText}>{item.runningBillId}</Text>
                    </View>
                  </View>
                  <Text style={styles.customerPhone}>
                    Mobile: {item.customerPhone}
                  </Text>
                </View>

                <View style={[styles.statusPill, { backgroundColor: badge.bg }]}>
                  <Text style={[styles.statusText, { color: badge.fg }]}>{badge.label}</Text>
                </View>
              </View>

              <View style={styles.metricsRow}>
                <Text style={styles.metricText}>
                  {totalItems} item(s) • {item.orders.length} KOT round(s)
                  {item.cartItems.length > 0 ? ` • ${item.cartItems.length} in cart` : ''}
                </Text>
                <Text style={styles.billAmount}>{formatCurrency(item.runningTotal, cur)}</Text>
              </View>

              <View style={styles.actionsRow}>
                <Pressable
                  style={styles.secondaryAction}
                  onPress={() => onAddItems(item.customerSessionId)}
                >
                  <Ionicons name="add-circle-outline" size={15} color={colors.primaryDark} />
                  <Text style={styles.secondaryActionText}>Add More Items</Text>
                </Pressable>

                <Pressable
                  style={styles.secondaryAction}
                  onPress={() => onViewActiveBill(item.customerSessionId)}
                >
                  <Ionicons name="receipt-outline" size={15} color={colors.info} />
                  <Text style={[styles.secondaryActionText, { color: colors.info }]}>
                    View Bill
                  </Text>
                </Pressable>

                <Pressable
                  style={[
                    styles.settleAction,
                    item.orders.length === 0 && styles.actionDisabled,
                  ]}
                  disabled={item.orders.length === 0}
                  onPress={() => onSettleCustomer(item)}
                >
                  <Text style={styles.settleActionText}>Settle Bill</Text>
                </Pressable>
              </View>
            </View>
          );
        }}
      />

      {customers.length > 0 ? (
        <View style={styles.footer}>
          <View>
            <Text style={styles.footerLabel}>
              Table {table.tableNumber} Combined ({customers.length} independent bill(s))
            </Text>
            <Text style={styles.footerTotal}>{formatCurrency(tableTotal, cur)}</Text>
          </View>
          <Pressable style={styles.tableBillBtn} onPress={onViewTableBill}>
            <Ionicons name="cash-outline" size={17} color={colors.textInverse} />
            <Text style={styles.tableBillText}>Settle All</Text>
          </Pressable>
        </View>
      ) : null}

      <Modal
        visible={addModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setAddModalOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Add Customer to Table {table.tableNumber}</Text>
            <Text style={styles.modalSub}>
              Creates a completely separate customer session and independent running bill.
            </Text>

            {formError ? <Text style={styles.formError}>{formError}</Text> : null}

            <Text style={styles.inputLabel}>Customer Mobile Number (10 digits) *</Text>
            <TextInput
              style={styles.input}
              value={phoneInput}
              onChangeText={(t) => {
                setPhoneInput(t);
                setFormError(null);
              }}
              keyboardType="phone-pad"
              maxLength={10}
              placeholder="e.g., 9876543210"
              placeholderTextColor={colors.textMuted}
              autoFocus
            />

            <View style={styles.modalActions}>
              <Pressable
                style={styles.modalCancel}
                onPress={() => {
                  setAddModalOpen(false);
                  setFormError(null);
                }}
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[styles.modalConfirm, creating && styles.actionDisabled]}
                onPress={handleAddCustomer}
                disabled={creating}
              >
                {creating ? (
                  <ActivityIndicator size="small" color={colors.textInverse} />
                ) : (
                  <Text style={styles.modalConfirmText}>Create Customer Session</Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: colors.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    gap: spacing.sm,
  },
  backBtn: {
    padding: 4,
  },
  breadcrumb: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textMuted,
  },
  title: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  addHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.primary,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radii.md,
  },
  addHeaderText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textInverse,
  },
  retryList: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    gap: spacing.sm,
  },
  retryBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.warningLight,
    borderWidth: 1,
    borderColor: '#FCD34D',
    borderRadius: radii.md,
    padding: spacing.md,
  },
  retryTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#92400E',
  },
  retrySub: {
    fontSize: 11,
    color: '#78350F',
    marginTop: 2,
  },
  retryBtn: {
    backgroundColor: '#16A34A',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radii.sm,
  },
  retryBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textInverse,
  },
  listContent: {
    padding: spacing.lg,
    gap: spacing.md,
    paddingBottom: 100,
  },
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 60,
    paddingHorizontal: spacing.xl,
    gap: spacing.sm,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.textPrimary,
    textAlign: 'center',
  },
  emptySub: {
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 19,
  },
  emptyCta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.primary,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
    borderRadius: radii.md,
    marginTop: spacing.sm,
  },
  emptyCtaText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textInverse,
  },
  customerCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
    ...shadows.card,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  customerName: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  billIdPill: {
    backgroundColor: colors.surfaceAlt,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radii.sm,
  },
  billIdText: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  customerPhone: {
    fontSize: 13,
    color: colors.textSecondary,
    marginTop: 2,
    fontWeight: '600',
  },
  statusPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radii.pill,
  },
  statusText: {
    fontSize: 11,
    fontWeight: '700',
  },
  metricsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  metricText: {
    fontSize: 12,
    color: colors.textSecondary,
    fontWeight: '500',
  },
  billAmount: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.primaryDark,
  },
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.md,
  },
  secondaryAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.background,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: radii.md,
  },
  secondaryActionText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  settleAction: {
    marginLeft: 'auto',
    backgroundColor: colors.primary,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radii.md,
  },
  actionDisabled: {
    opacity: 0.4,
  },
  settleActionText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textInverse,
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  footerLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  footerTotal: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  tableBillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.textSecondary,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radii.md,
  },
  tableBillText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textInverse,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  modalCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.xl,
    padding: spacing.xl,
    gap: spacing.sm,
    ...shadows.modal,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  modalSub: {
    fontSize: 12,
    color: colors.textSecondary,
    lineHeight: 17,
  },
  formError: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.danger,
    backgroundColor: colors.dangerLight,
    padding: spacing.sm,
    borderRadius: radii.sm,
  },
  inputLabel: {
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
  },
  modalActions: {
    flexDirection: 'row',
    gap: spacing.md,
    marginTop: spacing.md,
  },
  modalCancel: {
    flex: 1,
    paddingVertical: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
  },
  modalCancelText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  modalConfirm: {
    flex: 2,
    paddingVertical: spacing.md,
    borderRadius: radii.md,
    backgroundColor: colors.primary,
    alignItems: 'center',
  },
  modalConfirmText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textInverse,
  },
});
