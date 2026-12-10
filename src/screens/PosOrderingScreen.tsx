import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { ItemList } from '../components/ItemList';
import { OrderView } from '../components/OrderView';
import type { Table } from '../services/api/types';
import { usePos } from '../state/PosContext';
import { colors, formatCurrency, radii, spacing } from '../theme';
import { calculateTotals } from '../utils/billing';

interface PosOrderingScreenProps {
  table: Table;
  customerSessionId: string;
  onBack: () => void;
  onViewActiveBill: () => void;
  onKotSubmitted: () => void;
}

type PosTab = 'ITEMS' | 'ORDER';

export function PosOrderingScreen({
  table,
  customerSessionId,
  onBack,
  onViewActiveBill,
  onKotSubmitted,
}: PosOrderingScreenProps) {
  const {
    tenantConfig,
    categories,
    menuItems,
    getCustomerBySessionId,
    addToCart,
    setCartItemQuantity,
    addByItemCode,
    clearCustomerCart,
    sendCustomerCartToKitchen,
  } = usePos();

  const [activeTab, setActiveTab] = useState<PosTab>('ITEMS');
  const [quickCode, setQuickCode] = useState('');
  const [quickFeedback, setQuickFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('ALL');
  const [submittingKot, setSubmittingKot] = useState(false);

  const cur = tenantConfig?.currencySymbol ?? '₹';

  const customerSummary = useMemo(
    () => getCustomerBySessionId(customerSessionId),
    [customerSessionId, getCustomerBySessionId],
  );

  const cartItems = customerSummary?.cartItems ?? [];
  const totalCartUnits = cartItems.reduce((sum, i) => sum + i.quantity, 0);
  const cartSubtotal = cartItems.reduce((sum, i) => sum + i.price * i.quantity, 0);
  const cartTotal = calculateTotals(cartSubtotal).totalAmount;

  const filterCategories = useMemo(() => {
    return categories.filter((c) => c.name.trim().toLowerCase() !== 'all items');
  }, [categories]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return menuItems.filter((item) => {
      if (selectedCategoryId !== 'ALL' && item.categoryId !== selectedCategoryId) {
        return false;
      }
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.code.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [menuItems, searchQuery, selectedCategoryId]);

  const handleQuickCodeAdd = () => {
    const res = addByItemCode(customerSessionId, quickCode);
    if (!res.ok) {
      setQuickFeedback({ ok: false, text: res.error ?? 'Code not found' });
      return;
    }
    setQuickFeedback({ ok: true, text: `Added ${res.item?.name}` });
    setQuickCode('');
  };

  const handleSendKot = async () => {
    if (cartItems.length === 0) {
      Alert.alert('Empty Cart', 'Add at least one item before sending KOT to kitchen.');
      return;
    }
    setSubmittingKot(true);
    try {
      await sendCustomerCartToKitchen(customerSessionId, table.isAc);
      Alert.alert('KOT Sent', 'Order sent to kitchen and appended to this customer running bill.');
      onKotSubmitted();
    } catch (error) {
      Alert.alert(
        'Failed to Send KOT',
        error instanceof Error ? error.message : 'Unable to submit order.',
      );
    } finally {
      setSubmittingKot(false);
    }
  };

  const displayCustomer = customerSummary?.customerPhone || 'Guest';

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <Pressable onPress={onBack} style={styles.backBtn} hitSlop={8}>
          <Ionicons name="arrow-back" size={22} color={colors.textPrimary} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.breadcrumb} numberOfLines={1}>
            Tables › Table {table.tableNumber} › {displayCustomer} › + Add Items
          </Text>
          <Text style={styles.title} numberOfLines={1}>
            {table.tableNumber === 'takeaway'
              ? 'Takeaway Order'
              : `Table ${table.tableNumber} • ${customerSummary?.runningBillId ?? customerSessionId}`}
          </Text>
        </View>
        {(customerSummary?.orders.length ?? 0) > 0 ? (
          <Pressable style={styles.billPill} onPress={onViewActiveBill}>
            <Ionicons name="receipt-outline" size={14} color={colors.primaryDark} />
            <Text style={styles.billPillText}>View Bill</Text>
          </Pressable>
        ) : null}
      </View>

      <View style={styles.tabBar}>
        <Pressable
          style={[styles.tabBtn, activeTab === 'ITEMS' && styles.tabBtnActive]}
          onPress={() => setActiveTab('ITEMS')}
        >
          <Text style={[styles.tabText, activeTab === 'ITEMS' && styles.tabTextActive]}>
            Items ({filteredItems.length})
          </Text>
        </Pressable>
        <Pressable
          style={[styles.tabBtn, activeTab === 'ORDER' && styles.tabBtnActive]}
          onPress={() => setActiveTab('ORDER')}
        >
          <Text style={[styles.tabText, activeTab === 'ORDER' && styles.tabTextActive]}>
            Order ({totalCartUnits})
          </Text>
        </Pressable>
      </View>

      {activeTab === 'ITEMS' ? (
        <View style={{ flex: 1 }}>
          <View style={styles.controlsBox}>
            <View style={styles.quickCodeRow}>
              <TextInput
                style={styles.codeInput}
                value={quickCode}
                onChangeText={(t) => {
                  setQuickCode(t);
                  setQuickFeedback(null);
                }}
                placeholder="Quick item code (e.g., 301, 28)"
                placeholderTextColor={colors.textMuted}
                returnKeyType="done"
                onSubmitEditing={handleQuickCodeAdd}
                autoCapitalize="none"
              />
              <Pressable style={styles.codeAddBtn} onPress={handleQuickCodeAdd}>
                <Ionicons name="flash" size={15} color={colors.textInverse} />
                <Text style={styles.codeAddText}>Add</Text>
              </Pressable>
            </View>

            {quickFeedback ? (
              <Text
                style={[
                  styles.feedbackText,
                  { color: quickFeedback.ok ? colors.success : colors.danger },
                ]}
              >
                {quickFeedback.text}
              </Text>
            ) : null}

            <View style={styles.searchRow}>
              <Ionicons name="search" size={16} color={colors.textMuted} />
              <TextInput
                style={styles.searchInput}
                value={searchQuery}
                onChangeText={setSearchQuery}
                placeholder="Search item name or code..."
                placeholderTextColor={colors.textMuted}
              />
              {searchQuery ? (
                <Pressable onPress={() => setSearchQuery('')} hitSlop={8}>
                  <Ionicons name="close-circle" size={17} color={colors.textMuted} />
                </Pressable>
              ) : null}
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.categoryScroll}
            >
              <Pressable
                style={[
                  styles.catChip,
                  selectedCategoryId === 'ALL' && styles.catChipActive,
                ]}
                onPress={() => setSelectedCategoryId('ALL')}
              >
                <Text
                  style={[
                    styles.catText,
                    selectedCategoryId === 'ALL' && styles.catTextActive,
                  ]}
                >
                  All
                </Text>
              </Pressable>

              {filterCategories.map((cat, idx) => {
                const active = selectedCategoryId === cat.id;
                return (
                  <Pressable
                    key={`${cat.id}-${idx}`}
                    style={[styles.catChip, active && styles.catChipActive]}
                    onPress={() => setSelectedCategoryId(cat.id)}
                  >
                    <Text style={[styles.catText, active && styles.catTextActive]}>
                      {cat.name}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>

          <ItemList
            items={filteredItems}
            cartItems={cartItems}
            currencySymbol={cur}
            onIncrement={(item) => addToCart(customerSessionId, item, 1)}
            onDecrement={(item) => addToCart(customerSessionId, item, -1)}
            onRemove={(item) => setCartItemQuantity(customerSessionId, item.id, 0)}
          />
        </View>
      ) : (
        <OrderView
          cartItems={cartItems}
          tenantConfig={
            tenantConfig ?? {
              id: '',
              name: '',
              branchName: '',
              currencySymbol: cur,
              serviceChargeRate: 0,
              packagingCharge: 0,
              whatsapp: { enabled: false, templateName: null, senderMetadata: null },
            }
          }
          onUpdateQty={(menuItemId, nextQty) =>
            setCartItemQuantity(customerSessionId, menuItemId, nextQty)
          }
          onClearCart={() => clearCustomerCart(customerSessionId)}
        />
      )}

      <View style={styles.bottomBar}>
        <View>
          <Text style={styles.bottomCount}>{totalCartUnits} item(s) • Tax-Free</Text>
          <Text style={styles.bottomTotal}>{formatCurrency(cartTotal, cur)}</Text>
        </View>

        <Pressable
          style={[
            styles.kotBtn,
            (totalCartUnits === 0 || submittingKot) && styles.kotBtnDisabled,
          ]}
          disabled={totalCartUnits === 0 || submittingKot}
          onPress={handleSendKot}
        >
          {submittingKot ? (
            <ActivityIndicator size="small" color={colors.textInverse} />
          ) : (
            <>
              <Ionicons name="flame-outline" size={18} color={colors.textInverse} />
              <Text style={styles.kotBtnText}>Send to Kitchen (KOT)</Text>
            </>
          )}
        </Pressable>
      </View>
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
    fontSize: 16,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  billPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.primaryTint,
    borderWidth: 1,
    borderColor: colors.primaryLight,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radii.pill,
  },
  billPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: spacing.md,
    alignItems: 'center',
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  tabBtnActive: {
    borderBottomColor: colors.primary,
  },
  tabText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  tabTextActive: {
    color: colors.primaryDark,
    fontWeight: '700',
  },
  controlsBox: {
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    gap: spacing.sm,
  },
  quickCodeRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  codeInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 9,
    fontSize: 14,
    color: colors.textPrimary,
    backgroundColor: colors.background,
  },
  codeAddBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.primary,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.md,
    justifyContent: 'center',
  },
  codeAddText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textInverse,
  },
  feedbackText: {
    fontSize: 12,
    fontWeight: '600',
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.background,
  },
  searchInput: {
    flex: 1,
    paddingVertical: 8,
    fontSize: 14,
    color: colors.textPrimary,
  },
  categoryScroll: {
    gap: spacing.xs,
    paddingVertical: 4,
  },
  catChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceAlt,
  },
  catChipActive: {
    backgroundColor: colors.primary,
  },
  catText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  catTextActive: {
    color: colors.textInverse,
    fontWeight: '700',
  },
  bottomBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  bottomCount: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  bottomTotal: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  kotBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.primary,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radii.md,
  },
  kotBtnDisabled: {
    opacity: 0.45,
  },
  kotBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textInverse,
  },
});
