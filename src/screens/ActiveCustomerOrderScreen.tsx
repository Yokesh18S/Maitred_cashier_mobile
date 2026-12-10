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
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import type { OrderStatus, Table } from '../services/api/types';
import { usePos, type TableCustomerSummary } from '../state/PosContext';
import { colors, formatCurrency, radii, shadows, spacing } from '../theme';
import { computeOrderActiveTotals } from '../utils/billing';

interface ActiveCustomerOrderScreenProps {
  table: Table;
  customerSessionId: string;
  onBack: () => void;
  onAddMoreItems: () => void;
  onOpenSettlement: (customer: TableCustomerSummary) => void;
}

const CANCEL_PRESETS = [
  'Customer changed mind',
  'Kitchen out of stock',
  'Wrong item entered',
  'Duplicate KOT',
];

function kdsColor(status: OrderStatus): { bg: string; fg: string } {
  switch (status) {
    case 'READY':
      return { bg: '#FEF08A', fg: '#854D0E' };
    case 'PREPARING':
      return { bg: colors.purpleLight, fg: '#6D28D9' };
    case 'SERVED':
      return { bg: colors.successLight, fg: '#166534' };
    case 'CANCELLED':
      return { bg: colors.dangerLight, fg: colors.danger };
    default:
      return { bg: colors.infoLight, fg: '#1D4ED8' };
  }
}

export function ActiveCustomerOrderScreen({
  table,
  customerSessionId,
  onBack,
  onAddMoreItems,
  onOpenSettlement,
}: ActiveCustomerOrderScreenProps) {
  const {
    tenantConfig,
    getCustomerBySessionId,
    updateCustomerPhone,
    setCartItemQuantity,
    sendCustomerCartToKitchen,
    cancelOrder,
    cancelOrderItem,
    refreshLiveState,
  } = usePos();
  const cur = tenantConfig?.currencySymbol ?? '₹';

  const customer = useMemo(
    () => getCustomerBySessionId(customerSessionId),
    [customerSessionId, getCustomerBySessionId],
  );

  const [cancelTarget, setCancelTarget] = useState<
    | { kind: 'ORDER'; orderId: string; label: string }
    | { kind: 'ITEM'; orderId: string; itemId: string; label: string }
    | null
  >(null);
  const [cancelReason, setCancelReason] = useState(CANCEL_PRESETS[0]);
  const [cancelling, setCancelling] = useState(false);

  const [editPhoneOpen, setEditPhoneOpen] = useState(false);
  const [phoneDraft, setPhoneDraft] = useState('');
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [savingPhone, setSavingPhone] = useState(false);
  const [sendingCart, setSendingCart] = useState(false);

  const openCancelDialog = (
    target:
      | { kind: 'ORDER'; orderId: string; label: string }
      | { kind: 'ITEM'; orderId: string; itemId: string; label: string },
  ) => {
    setCancelReason(CANCEL_PRESETS[0]);
    setCancelTarget(target);
  };

  const confirmCancel = async () => {
    if (!cancelTarget) return;
    setCancelling(true);
    try {
      if (cancelTarget.kind === 'ORDER') {
        await cancelOrder(
          cancelTarget.orderId,
          cancelReason.trim() || 'Customer requested cancellation',
          customer?.customerPhone,
        );
      } else {
        await cancelOrderItem(
          cancelTarget.orderId,
          cancelTarget.itemId,
          cancelReason.trim() || 'Customer requested cancellation',
        );
      }
      setCancelTarget(null);
    } catch (error) {
      Alert.alert(
        'Cancellation Failed',
        error instanceof Error ? error.message : 'Unable to cancel KOT item/order.',
      );
    } finally {
      setCancelling(false);
    }
  };

  const openEditPhone = () => {
    setPhoneDraft(customer?.customerPhone ?? '');
    setPhoneError(null);
    setEditPhoneOpen(true);
  };

  const handleSavePhone = async () => {
    setSavingPhone(true);
    try {
      const res = await updateCustomerPhone(customerSessionId, phoneDraft);
      if (!res.ok) {
        setPhoneError(res.error ?? 'Invalid phone number.');
        return;
      }
      setEditPhoneOpen(false);
    } finally {
      setSavingPhone(false);
    }
  };

  const handleSendCartFromBill = async () => {
    setSendingCart(true);
    try {
      await sendCustomerCartToKitchen(customerSessionId, table.isAc);
      Alert.alert('KOT Sent', 'Cart items sent to kitchen and added to placed orders.');
    } catch (error) {
      Alert.alert(
        'Failed to Send KOT',
        error instanceof Error ? error.message : 'Could not send cart to kitchen.',
      );
    } finally {
      setSendingCart(false);
    }
  };

  const orders = useMemo(() => customer?.orders ?? [], [customer]);
  const cartItems = useMemo(() => customer?.cartItems ?? [], [customer]);
  const cartTotal = customer?.cartTotal ?? 0;

  const consolidatedItems = useMemo(() => {
    return orders
      .filter((o) => o.status !== 'CANCELLED')
      .flatMap((o) =>
        o.items
          .filter((i) => i.status !== 'CANCELLED')
          .map((i) => ({
            key: `${o.id}_${i.id}`,
            name: i.name,
            price: i.price,
            quantity: i.quantity,
            total: i.price * i.quantity,
          })),
      );
  }, [orders]);

  const placedTotal = customer?.ordersTotal ?? 0;
  const combinedTotal = placedTotal + cartTotal;
  const displayPhone = customer?.customerPhone || 'Not set';

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <Pressable onPress={onBack} style={styles.backBtn} hitSlop={8}>
          <Ionicons name="arrow-back" size={22} color={colors.textPrimary} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.breadcrumb} numberOfLines={1}>
            Tables › Table {table.tableNumber} › {customer?.runningBillId ?? customerSessionId}
          </Text>
          <Text style={styles.title}>Customer Running Bill ({orders.length} KOT)</Text>
        </View>
        <Pressable style={styles.refreshBtn} onPress={refreshLiveState} hitSlop={8}>
          <Ionicons name="refresh" size={19} color={colors.primaryDark} />
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.customerInfoCard}>
          <View style={styles.rowBetween}>
            <View>
              <Text style={styles.infoLabel}>
                Table {table.tableNumber} • {customer?.runningBillId ?? customerSessionId}
              </Text>
              <Text style={styles.phoneText}>Mobile: {displayPhone}</Text>
            </View>
            <Pressable style={styles.editPhoneBtn} onPress={openEditPhone}>
              <Ionicons name="create-outline" size={15} color={colors.primaryDark} />
              <Text style={styles.editPhoneText}>Edit Phone Number</Text>
            </Pressable>
          </View>
          <Text style={styles.sessionIdText}>Session ID: {customerSessionId}</Text>
        </View>

        <View style={styles.liveNotice}>
          <Ionicons name="sync-outline" size={15} color={colors.primaryDark} />
          <Text style={styles.liveNoticeText}>
            Live KDS status updates automatically every 4 seconds
          </Text>
        </View>

        {cartItems.length > 0 ? (
          <View style={styles.cartCard}>
            <View style={styles.roundHeader}>
              <View>
                <Text style={styles.cartTitle}>Current Cart Items ({cartItems.length})</Text>
                <Text style={styles.cartSub}>Not yet sent to kitchen</Text>
              </View>
              <View style={styles.cartBadge}>
                <Text style={styles.cartBadgeText}>IN CART</Text>
              </View>
            </View>

            <View style={styles.itemsList}>
              {cartItems.map((item, idx) => (
                <View key={`${item.menuItemId}-${idx}`} style={styles.itemRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.itemName}>
                      {item.name} × {item.quantity}
                    </Text>
                    <Text style={styles.itemSub}>
                      {formatCurrency(item.price, cur)} each • Line:{' '}
                      {formatCurrency(item.price * item.quantity, cur)}
                    </Text>
                  </View>

                  <View style={styles.stepper}>
                    <Pressable
                      style={styles.stepBtn}
                      onPress={() =>
                        setCartItemQuantity(customerSessionId, item.menuItemId, item.quantity - 1)
                      }
                    >
                      <Ionicons name="remove" size={15} color={colors.primaryDark} />
                    </Pressable>
                    <Text style={styles.qtyText}>{item.quantity}</Text>
                    <Pressable
                      style={styles.stepBtn}
                      onPress={() =>
                        setCartItemQuantity(customerSessionId, item.menuItemId, item.quantity + 1)
                      }
                    >
                      <Ionicons name="add" size={15} color={colors.primaryDark} />
                    </Pressable>
                  </View>
                </View>
              ))}
            </View>

            <View style={styles.roundFooter}>
              <Text style={styles.roundTotal}>
                Cart Subtotal: {formatCurrency(cartTotal, cur)}
              </Text>
              <Pressable
                style={[styles.sendKotBtn, sendingCart && styles.btnDisabled]}
                disabled={sendingCart}
                onPress={handleSendCartFromBill}
              >
                {sendingCart ? (
                  <ActivityIndicator size="small" color={colors.textInverse} />
                ) : (
                  <>
                    <Ionicons name="flame-outline" size={15} color={colors.textInverse} />
                    <Text style={styles.sendKotText}>Send to Kitchen (KOT)</Text>
                  </>
                )}
              </Pressable>
            </View>
          </View>
        ) : null}

        {orders.length === 0 && cartItems.length === 0 ? (
          <View style={styles.emptyBox}>
            <Ionicons name="receipt-outline" size={40} color={colors.textMuted} />
            <Text style={styles.emptyTitle}>No placed orders or cart items yet</Text>
            <Text style={styles.emptySub}>
              Add menu items and tap &quot;Send to Kitchen (KOT)&quot; to create KOT Round #1.
            </Text>
            <Pressable style={styles.addRoundBtn} onPress={onAddMoreItems}>
              <Text style={styles.addRoundText}>+ Add More Items</Text>
            </Pressable>
          </View>
        ) : (
          <>
            {orders.map((order, idx) => {
              const badge = kdsColor(order.status);
              const roundTotals = computeOrderActiveTotals(order);
              const canCancelOrder = order.status !== 'CANCELLED' && order.paymentStatus !== 'PAID';

              return (
                <View key={`${order.id}-${idx}`} style={styles.roundCard}>
                  <View style={styles.roundHeader}>
                    <View>
                      <Text style={styles.roundTitle}>
                        KOT Round #{idx + 1} • #{order.branchOrderId || order.id}
                      </Text>
                      <Text style={styles.roundTime}>
                        {new Date(order.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </Text>
                    </View>

                    <View style={[styles.kdsPill, { backgroundColor: badge.bg }]}>
                      <Text style={[styles.kdsText, { color: badge.fg }]}>{order.status}</Text>
                    </View>
                  </View>

                  <View style={styles.itemsList}>
                    {order.items.map((item, itemIdx) => {
                      const isCancelled = item.status === 'CANCELLED';
                      return (
                        <View key={`${item.id}-${itemIdx}`} style={styles.itemRow}>
                          <View style={{ flex: 1 }}>
                            <Text
                              style={[styles.itemName, isCancelled && styles.cancelledText]}
                            >
                              {item.name} × {item.quantity}
                            </Text>
                            <Text style={styles.itemSub}>
                              {formatCurrency(item.price, cur)} each • Line:{' '}
                              {formatCurrency(item.price * item.quantity, cur)}
                              {isCancelled ? ' • CANCELLED' : ''}
                            </Text>
                          </View>

                          {!isCancelled && canCancelOrder ? (
                            <Pressable
                              style={styles.cancelItemBtn}
                              onPress={() =>
                                openCancelDialog({
                                  kind: 'ITEM',
                                  orderId: order.id,
                                  itemId: item.id,
                                  label: `${item.name} (Round #${idx + 1})`,
                                })
                              }
                            >
                              <Ionicons name="close-circle-outline" size={16} color={colors.danger} />
                              <Text style={styles.cancelItemText}>Cancel Item</Text>
                            </Pressable>
                          ) : null}
                        </View>
                      );
                    })}
                  </View>

                  <View style={styles.roundFooter}>
                    <Text style={styles.roundTotal}>
                      Round Total: {formatCurrency(roundTotals.totalAmount, cur)}
                    </Text>
                    {canCancelOrder ? (
                      <Pressable
                        style={styles.cancelOrderBtn}
                        onPress={() =>
                          openCancelDialog({
                            kind: 'ORDER',
                            orderId: order.id,
                            label: `Full KOT Round #${idx + 1}`,
                          })
                        }
                      >
                        <Text style={styles.cancelOrderText}>Cancel Full KOT</Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              );
            })}

            <View style={styles.consolidatedCard}>
              <Text style={styles.consolidatedTitle}>Consolidated Tax-Free Bill Summary</Text>
              {consolidatedItems.map((it, idx) => (
                <View key={`${it.key}-${idx}`} style={styles.summaryRow}>
                  <Text style={styles.summaryLabel} numberOfLines={1}>
                    {it.name} ({formatCurrency(it.price, cur)} × {it.quantity})
                  </Text>
                  <Text style={styles.summaryValue}>{formatCurrency(it.total, cur)}</Text>
                </View>
              ))}
              {cartItems.map((c, idx) => (
                <View key={`cart-sum-${c.menuItemId}-${idx}`} style={styles.summaryRow}>
                  <Text style={styles.summaryLabel} numberOfLines={1}>
                    {c.name} ({formatCurrency(c.price, cur)} × {c.quantity}) [In Cart]
                  </Text>
                  <Text style={styles.summaryValue}>{formatCurrency(c.price * c.quantity, cur)}</Text>
                </View>
              ))}
              <View style={styles.divider} />
              <View style={styles.summaryRow}>
                <Text style={styles.summaryLabel}>Placed KOT Total</Text>
                <Text style={styles.summaryValue}>{formatCurrency(placedTotal, cur)}</Text>
              </View>
              {cartTotal > 0 ? (
                <View style={styles.summaryRow}>
                  <Text style={styles.summaryLabel}>Unplaced Cart Total</Text>
                  <Text style={styles.summaryValue}>{formatCurrency(cartTotal, cur)}</Text>
                </View>
              ) : null}
              <View style={styles.summaryRow}>
                <Text style={styles.summaryLabel}>Taxes & Service Charges</Text>
                <Text style={styles.summaryValue}>{formatCurrency(0, cur)}</Text>
              </View>
              <View style={[styles.summaryRow, styles.finalRow]}>
                <Text style={styles.finalLabel}>Running Total</Text>
                <Text style={styles.finalValue}>{formatCurrency(combinedTotal, cur)}</Text>
              </View>
            </View>
          </>
        )}
      </ScrollView>

      <View style={styles.footer}>
        <Pressable style={styles.addMoreBtn} onPress={onAddMoreItems}>
          <Ionicons name="add" size={18} color={colors.primaryDark} />
          <Text style={styles.addMoreText}>Add More Items</Text>
        </Pressable>

        <Pressable
          style={[
            styles.settleBtn,
            (!customer || orders.length === 0) && styles.btnDisabled,
          ]}
          disabled={!customer || orders.length === 0}
          onPress={() => {
            if (customer) onOpenSettlement(customer);
          }}
        >
          <Text style={styles.settleText}>
            Settle Bill ({formatCurrency(placedTotal, cur)})
          </Text>
        </Pressable>
      </View>

      <Modal
        visible={editPhoneOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setEditPhoneOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Edit Customer Mobile Number</Text>
            <Text style={styles.modalSub}>
              Updates only this customer&apos;s session ({customer?.runningBillId}). Other customers at Table {table.tableNumber} are unaffected.
            </Text>
            {phoneError ? <Text style={styles.phoneError}>{phoneError}</Text> : null}
            <TextInput
              style={styles.input}
              value={phoneDraft}
              onChangeText={(t) => {
                setPhoneDraft(t);
                setPhoneError(null);
              }}
              keyboardType="phone-pad"
              maxLength={10}
              placeholder="10-digit mobile number"
              placeholderTextColor={colors.textMuted}
              autoFocus
            />
            <View style={styles.modalActions}>
              <Pressable
                style={styles.modalCancel}
                onPress={() => setEditPhoneOpen(false)}
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[styles.modalSave, savingPhone && styles.btnDisabled]}
                onPress={handleSavePhone}
                disabled={savingPhone}
              >
                {savingPhone ? (
                  <ActivityIndicator size="small" color={colors.textInverse} />
                ) : (
                  <Text style={styles.modalSaveText}>Save Number</Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={Boolean(cancelTarget)}
        transparent
        animationType="fade"
        onRequestClose={() => setCancelTarget(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Cancel {cancelTarget?.label}</Text>
            <Text style={styles.modalSub}>
              Select or enter a cancellation reason for KDS and audit logs.
            </Text>

            <View style={styles.presetChips}>
              {CANCEL_PRESETS.map((preset) => (
                <Pressable
                  key={preset}
                  style={[
                    styles.presetChip,
                    cancelReason === preset && styles.presetChipActive,
                  ]}
                  onPress={() => setCancelReason(preset)}
                >
                  <Text
                    style={[
                      styles.presetChipText,
                      cancelReason === preset && styles.presetChipTextActive,
                    ]}
                  >
                    {preset}
                  </Text>
                </Pressable>
              ))}
            </View>

            <TextInput
              style={styles.input}
              value={cancelReason}
              onChangeText={setCancelReason}
              placeholder="Cancellation reason"
              placeholderTextColor={colors.textMuted}
            />

            <View style={styles.modalActions}>
              <Pressable
                style={styles.modalCancel}
                onPress={() => setCancelTarget(null)}
              >
                <Text style={styles.modalCancelText}>Keep</Text>
              </Pressable>
              <Pressable
                style={[styles.modalDanger, cancelling && styles.btnDisabled]}
                onPress={confirmCancel}
                disabled={cancelling}
              >
                {cancelling ? (
                  <ActivityIndicator size="small" color={colors.textInverse} />
                ) : (
                  <Text style={styles.modalDangerText}>Confirm Cancel</Text>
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
  refreshBtn: {
    width: 36,
    height: 36,
    borderRadius: radii.md,
    backgroundColor: colors.primaryTint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {
    padding: spacing.lg,
    gap: spacing.md,
    paddingBottom: 110,
  },
  customerInfoCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: 6,
  },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
  },
  infoLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primary,
  },
  phoneText: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.textPrimary,
    marginTop: 2,
  },
  sessionIdText: {
    fontSize: 11,
    color: colors.textMuted,
  },
  editPhoneBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: colors.primaryTint,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radii.md,
  },
  editPhoneText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  liveNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.primaryTint,
    borderWidth: 1,
    borderColor: colors.primaryLight,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
  },
  liveNoticeText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.primaryDark,
  },
  cartCard: {
    backgroundColor: '#FFFBEB',
    borderRadius: radii.lg,
    borderWidth: 1.5,
    borderColor: '#FCD34D',
    padding: spacing.lg,
    gap: spacing.md,
  },
  cartTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#92400E',
  },
  cartSub: {
    fontSize: 12,
    color: '#B45309',
    marginTop: 2,
  },
  cartBadge: {
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radii.pill,
  },
  cartBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#92400E',
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    paddingHorizontal: 4,
    paddingVertical: 2,
    gap: 6,
  },
  stepBtn: {
    padding: 4,
  },
  qtyText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textPrimary,
    minWidth: 16,
    textAlign: 'center',
  },
  sendKotBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.primary,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radii.md,
  },
  sendKotText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textInverse,
  },
  emptyBox: {
    alignItems: 'center',
    paddingVertical: 56,
    gap: spacing.sm,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  emptySub: {
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  addRoundBtn: {
    backgroundColor: colors.primary,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
    borderRadius: radii.md,
    marginTop: spacing.sm,
  },
  addRoundText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textInverse,
  },
  roundCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
    ...shadows.card,
  },
  roundHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  roundTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  roundTime: {
    fontSize: 12,
    color: colors.textMuted,
    marginTop: 2,
  },
  kdsPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radii.pill,
  },
  kdsText: {
    fontSize: 11,
    fontWeight: '800',
  },
  itemsList: {
    gap: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.md,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  itemName: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  cancelledText: {
    textDecorationLine: 'line-through',
    color: colors.textMuted,
  },
  itemSub: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  cancelItemBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.dangerLight,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radii.sm,
  },
  cancelItemText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.danger,
  },
  roundFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.md,
    gap: spacing.sm,
  },
  roundTotal: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  cancelOrderBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: '#FCA5A5',
    backgroundColor: colors.dangerLight,
  },
  cancelOrderText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.danger,
  },
  consolidatedCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: 6,
  },
  consolidatedTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.textPrimary,
    marginBottom: 4,
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
  },
  summaryLabel: {
    flex: 1,
    fontSize: 13,
    color: colors.textSecondary,
  },
  summaryValue: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  divider: {
    height: 1,
    backgroundColor: colors.border,
    marginVertical: 4,
  },
  finalRow: {
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: colors.borderStrong,
  },
  finalLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  finalValue: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.primaryDark,
  },
  footer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  addMoreBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: colors.primaryTint,
    paddingVertical: spacing.md,
    borderRadius: radii.md,
  },
  addMoreText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  settleBtn: {
    flex: 2,
    backgroundColor: colors.primary,
    paddingVertical: spacing.md,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  settleText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textInverse,
  },
  btnDisabled: {
    opacity: 0.45,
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
    gap: spacing.md,
    ...shadows.modal,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  modalSub: {
    fontSize: 12,
    color: colors.textSecondary,
    lineHeight: 17,
  },
  phoneError: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.danger,
    backgroundColor: colors.dangerLight,
    padding: spacing.sm,
    borderRadius: radii.sm,
  },
  presetChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  presetChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceAlt,
  },
  presetChipActive: {
    backgroundColor: colors.dangerLight,
    borderWidth: 1,
    borderColor: colors.danger,
  },
  presetChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  presetChipTextActive: {
    color: colors.danger,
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
  modalActions: {
    flexDirection: 'row',
    gap: spacing.md,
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
  modalSave: {
    flex: 2,
    paddingVertical: spacing.md,
    borderRadius: radii.md,
    backgroundColor: colors.primary,
    alignItems: 'center',
  },
  modalSaveText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textInverse,
  },
  modalDanger: {
    flex: 2,
    paddingVertical: spacing.md,
    borderRadius: radii.md,
    backgroundColor: colors.danger,
    alignItems: 'center',
  },
  modalDangerText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textInverse,
  },
});
