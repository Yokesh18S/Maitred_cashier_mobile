import React from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { TenantConfig } from '../services/api/types';
import { colors, formatCurrency, radii, spacing } from '../theme';
import { calculateTotals, type CartItem } from '../utils/billing';

interface OrderViewProps {
  cartItems: CartItem[];
  tenantConfig: TenantConfig;
  onUpdateQty: (menuItemId: string, nextQty: number) => void;
  onClearCart: () => void;
}

export function OrderView({
  cartItems,
  tenantConfig,
  onUpdateQty,
  onClearCart,
}: OrderViewProps) {
  const cur = tenantConfig.currencySymbol;
  const subtotal = cartItems.reduce((sum, i) => sum + i.price * i.quantity, 0);
  const totals = calculateTotals(subtotal);

  const confirmClear = () => {
    Alert.alert(
      'Clear Cart',
      'Remove all unplaced items from this customer cart?',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Clear', style: 'destructive', onPress: onClearCart },
      ],
    );
  };

  if (cartItems.length === 0) {
    return (
      <View style={styles.emptyBox}>
        <Ionicons name="cart-outline" size={40} color={colors.textMuted} />
        <Text style={styles.emptyTitle}>No items in current KOT cart</Text>
        <Text style={styles.emptySub}>Switch to the Items tab or type an item code to add items.</Text>
      </View>
    );
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.headerRow}>
        <Text style={styles.headerTitle}>Pending KOT Items ({cartItems.length})</Text>
        <Pressable onPress={confirmClear} style={styles.clearBtn}>
          <Ionicons name="trash-outline" size={15} color={colors.danger} />
          <Text style={styles.clearText}>Clear Cart</Text>
        </Pressable>
      </View>

      <View style={styles.card}>
        {cartItems.map((item, idx) => (
          <View
            key={item.menuItemId}
            style={[styles.lineRow, idx > 0 && styles.lineDivider]}
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.itemName}>{item.name}</Text>
              <Text style={styles.itemSub}>
                #{item.code} • {formatCurrency(item.price, cur)} each
              </Text>
            </View>

            <View style={styles.stepper}>
              <Pressable
                style={styles.stepBtn}
                onPress={() => onUpdateQty(item.menuItemId, item.quantity - 1)}
              >
                <Ionicons name="remove" size={16} color={colors.primaryDark} />
              </Pressable>
              <Text style={styles.qtyText}>{item.quantity}</Text>
              <Pressable
                style={styles.stepBtn}
                onPress={() => onUpdateQty(item.menuItemId, item.quantity + 1)}
              >
                <Ionicons name="add" size={16} color={colors.primaryDark} />
              </Pressable>
            </View>

            <Text style={styles.lineAmount}>
              {formatCurrency(item.price * item.quantity, cur)}
            </Text>
          </View>
        ))}
      </View>

      <View style={styles.summaryCard}>
        <View style={styles.summaryRow}>
          <Text style={styles.summaryLabel}>Subtotal</Text>
          <Text style={styles.summaryValue}>{formatCurrency(totals.subtotal, cur)}</Text>
        </View>
        <View style={styles.summaryRow}>
          <Text style={styles.summaryLabel}>Taxes & Service Charges</Text>
          <Text style={styles.summaryValue}>{formatCurrency(0, cur)}</Text>
        </View>
        <View style={[styles.summaryRow, styles.totalRow]}>
          <Text style={styles.totalLabel}>Estimated KOT Total</Text>
          <Text style={styles.totalValue}>{formatCurrency(totals.totalAmount, cur)}</Text>
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    padding: spacing.lg,
    gap: spacing.md,
    paddingBottom: 110,
  },
  emptyBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xxl,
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
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  headerTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  clearBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.md,
    backgroundColor: colors.dangerLight,
  },
  clearText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.danger,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
  },
  lineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.md,
    gap: spacing.sm,
  },
  lineDivider: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  itemName: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  itemSub: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.borderStrong,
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
  lineAmount: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
    minWidth: 68,
    textAlign: 'right',
  },
  summaryCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: 8,
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  summaryLabel: {
    fontSize: 13,
    color: colors.textSecondary,
  },
  summaryValue: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  totalRow: {
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  totalLabel: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  totalValue: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.primaryDark,
  },
});
