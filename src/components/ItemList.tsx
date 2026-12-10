import React from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { MenuItem } from '../services/api/types';
import { colors, formatCurrency, radii, spacing } from '../theme';
import type { CartItem } from '../utils/billing';

interface ItemListProps {
  items: MenuItem[];
  cartItems: CartItem[];
  currencySymbol: string;
  onIncrement: (item: MenuItem) => void;
  onDecrement: (item: MenuItem) => void;
  onRemove: (item: MenuItem) => void;
}

export function ItemList({
  items,
  cartItems,
  currencySymbol,
  onIncrement,
  onDecrement,
  onRemove,
}: ItemListProps) {
  const qtyById = new Map(cartItems.map((c) => [c.menuItemId, c.quantity]));

  return (
    <FlatList
      data={items}
      extraData={cartItems}
      keyExtractor={(item, index) => (item?.id ? `${item.id}-${index}` : `menu-${index}`)}
      contentContainerStyle={styles.listContent}
      ListEmptyComponent={
        <View style={styles.emptyBox}>
          <Ionicons name="restaurant-outline" size={32} color={colors.textMuted} />
          <Text style={styles.emptyText}>No menu items match your filter.</Text>
        </View>
      }
      renderItem={({ item }) => {
        const qty = qtyById.get(item.id) ?? 0;
        const unavailable = !item.isAvailable;

        return (
          <View style={[styles.card, unavailable && styles.cardUnavailable]}>
            <View style={styles.infoCol}>
              <View style={styles.topRow}>
                <View
                  style={[
                    styles.vegBadge,
                    { borderColor: item.isVeg ? colors.veg : colors.nonVeg },
                  ]}
                >
                  <View
                    style={[
                      styles.vegDot,
                      { backgroundColor: item.isVeg ? colors.veg : colors.nonVeg },
                    ]}
                  />
                </View>
                <View style={styles.codePill}>
                  <Text style={styles.codeText}>#{item.code}</Text>
                </View>
                <Text style={styles.categoryText} numberOfLines={1}>
                  {item.category}
                </Text>
              </View>

              <Text style={styles.itemName}>{item.name}</Text>

              <View style={styles.priceRow}>
                <Text style={styles.priceText}>{formatCurrency(item.price, currencySymbol)}</Text>
                {unavailable ? (
                  <Text style={styles.unavailableBadge}>Out of stock</Text>
                ) : null}
              </View>
            </View>

            <View style={styles.actionCol}>
              {qty === 0 ? (
                <Pressable
                  style={[styles.addBtn, unavailable && styles.addBtnDisabled]}
                  onPress={() => onIncrement(item)}
                  disabled={unavailable}
                >
                  <Ionicons name="add" size={16} color={colors.primaryDark} />
                  <Text style={styles.addBtnText}>Add</Text>
                </Pressable>
              ) : (
                <View style={styles.stepper}>
                  <Pressable
                    style={styles.stepBtn}
                    onPress={() => onDecrement(item)}
                    hitSlop={6}
                  >
                    <Ionicons name="remove" size={16} color={colors.primaryDark} />
                  </Pressable>
                  <Text style={styles.qtyText}>{qty}</Text>
                  <Pressable
                    style={styles.stepBtn}
                    onPress={() => onIncrement(item)}
                    disabled={unavailable}
                    hitSlop={6}
                  >
                    <Ionicons name="add" size={16} color={colors.primaryDark} />
                  </Pressable>
                  <Pressable
                    style={styles.removeBtn}
                    onPress={() => onRemove(item)}
                    hitSlop={6}
                  >
                    <Ionicons name="trash-outline" size={15} color={colors.danger} />
                  </Pressable>
                </View>
              )}
            </View>
          </View>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  listContent: {
    padding: spacing.lg,
    gap: spacing.sm,
    paddingBottom: 110,
  },
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 48,
    gap: spacing.sm,
  },
  emptyText: {
    fontSize: 14,
    color: colors.textMuted,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.md,
  },
  cardUnavailable: {
    opacity: 0.55,
  },
  infoCol: {
    flex: 1,
    gap: 4,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  vegBadge: {
    width: 14,
    height: 14,
    borderWidth: 1.5,
    borderRadius: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  vegDot: {
    width: 7,
    height: 7,
    borderRadius: 99,
  },
  codePill: {
    backgroundColor: colors.surfaceAlt,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: radii.sm,
  },
  codeText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  categoryText: {
    fontSize: 11,
    color: colors.textMuted,
    flex: 1,
  },
  itemName: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  priceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  priceText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  unavailableBadge: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.danger,
    backgroundColor: colors.dangerLight,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: radii.sm,
  },
  actionCol: {
    alignItems: 'flex-end',
  },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: colors.primaryTint,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: radii.md,
  },
  addBtnDisabled: {
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceAlt,
  },
  addBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: colors.primaryTint,
    borderRadius: radii.md,
    paddingHorizontal: 4,
    paddingVertical: 3,
    gap: 6,
  },
  stepBtn: {
    padding: 4,
  },
  qtyText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
    minWidth: 18,
    textAlign: 'center',
  },
  removeBtn: {
    padding: 4,
    marginLeft: 2,
  },
});
