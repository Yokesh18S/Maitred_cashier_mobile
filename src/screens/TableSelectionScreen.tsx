import React from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import type { Table } from '../services/api/types';
import { usePos, type TableLiveSummary } from '../state/PosContext';
import { colors, formatCurrency, radii, shadows, spacing } from '../theme';

interface TableSelectionScreenProps {
  onSelectTable: (table: Table) => void;
  onTakeawayOrder: () => void;
  onOpenServerConfig: () => void;
  onOpenWhatsAppConfig: () => void;
}

function getStatusVisual(summary: TableLiveSummary): {
  label: string;
  bg: string;
  fg: string;
  border: string;
  icon: keyof typeof Ionicons.glyphMap;
} {
  const { table, liveStatus } = summary;
  if (table.status === 'RESERVED') {
    return {
      label: 'RESERVED',
      bg: colors.warningLight,
      fg: '#92400E',
      border: '#FCD34D',
      icon: 'bookmark-outline',
    };
  }

  if (summary.activeCustomerCount > 0 || table.status === 'OCCUPIED') {
    if (liveStatus === 'READY') {
      return {
        label: 'OCCUPIED • READY',
        bg: '#FEF08A',
        fg: '#854D0E',
        border: '#FACC15',
        icon: 'notifications-outline',
      };
    }
    if (liveStatus === 'PREPARING') {
      return {
        label: 'OCCUPIED • PREP',
        bg: colors.purpleLight,
        fg: '#6D28D9',
        border: '#C4B5FD',
        icon: 'flame-outline',
      };
    }
    if (liveStatus === 'PENDING') {
      return {
        label: 'OCCUPIED • KOT',
        bg: colors.infoLight,
        fg: '#1D4ED8',
        border: '#93C5FD',
        icon: 'time-outline',
      };
    }
    if (liveStatus === 'SERVED') {
      return {
        label: 'OCCUPIED • SERVED',
        bg: colors.infoLight,
        fg: '#1E40AF',
        border: '#93C5FD',
        icon: 'checkmark-done-outline',
      };
    }
    return {
      label: 'OCCUPIED',
      bg: colors.infoLight,
      fg: '#1D4ED8',
      border: '#93C5FD',
      icon: 'people-outline',
    };
  }

  return {
    label: 'VACANT',
    bg: colors.successLight,
    fg: '#166534',
    border: '#86EFAC',
    icon: 'checkmark-circle-outline',
  };
}

export function TableSelectionScreen({
  onSelectTable,
  onTakeawayOrder,
  onOpenServerConfig,
  onOpenWhatsAppConfig,
}: TableSelectionScreenProps) {
  const {
    user,
    tenantConfig,
    tableSummaries,
    refreshingData,
    lastSyncError,
    refreshTenantData,
    logout,
  } = usePos();
  const { width } = useWindowDimensions();
  const numColumns = width >= 620 ? 3 : 3;

  const cur = tenantConfig?.currencySymbol ?? '₹';
  const vacantCount = tableSummaries.filter(
    (s) => s.table.status === 'VACANT' && s.activeCustomerCount === 0,
  ).length;
  const occupiedCount = tableSummaries.filter(
    (s) => s.table.status === 'OCCUPIED' || s.activeCustomerCount > 0,
  ).length;
  const reservedCount = tableSummaries.filter((s) => s.table.status === 'RESERVED').length;

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={styles.hotelName} numberOfLines={1}>
            {tenantConfig?.name ?? user?.restaurantName ?? 'Hotel POS'}
          </Text>
          <Text style={styles.staffMeta} numberOfLines={1}>
            {tenantConfig?.branchName ? `${tenantConfig.branchName} • ` : ''}
            {user?.name} ({user?.role})
          </Text>
        </View>

        <View style={styles.headerActions}>
          <Pressable style={styles.iconBtn} onPress={onOpenWhatsAppConfig} hitSlop={6}>
            <Ionicons name="logo-whatsapp" size={19} color="#16A34A" />
          </Pressable>
          <Pressable style={styles.iconBtn} onPress={onOpenServerConfig} hitSlop={6}>
            <Ionicons name="settings-outline" size={19} color={colors.textPrimary} />
          </Pressable>
          <Pressable style={styles.iconBtn} onPress={logout} hitSlop={6}>
            <Ionicons name="log-out-outline" size={19} color={colors.danger} />
          </Pressable>
        </View>
      </View>

      {lastSyncError ? (
        <View style={styles.syncWarning}>
          <Ionicons name="cloud-offline-outline" size={16} color="#92400E" />
          <Text style={styles.syncWarningText} numberOfLines={1}>
            Live sync issue: {lastSyncError}
          </Text>
        </View>
      ) : null}

      <View style={styles.statsBar}>
        <View style={styles.statPill}>
          <View style={[styles.dot, { backgroundColor: colors.success }]} />
          <Text style={styles.statText}>Vacant {vacantCount}</Text>
        </View>
        <View style={styles.statPill}>
          <View style={[styles.dot, { backgroundColor: colors.info }]} />
          <Text style={styles.statText}>Occupied {occupiedCount}</Text>
        </View>
        <View style={styles.statPill}>
          <View style={[styles.dot, { backgroundColor: colors.warning }]} />
          <Text style={styles.statText}>Reserved {reservedCount}</Text>
        </View>
        <Pressable style={styles.takeawayBtn} onPress={onTakeawayOrder}>
          <Ionicons name="bag-handle-outline" size={14} color={colors.textInverse} />
          <Text style={styles.takeawayText}>Takeaway</Text>
        </Pressable>
      </View>

      <ScrollView
        style={styles.gridScroll}
        contentContainerStyle={styles.gridContent}
        refreshControl={
          <RefreshControl refreshing={refreshingData} onRefresh={refreshTenantData} />
        }
      >
        {tableSummaries.length === 0 ? (
          <View style={styles.emptyBox}>
            <Ionicons name="grid-outline" size={40} color={colors.textMuted} />
            <Text style={styles.emptyTitle}>No tables configured for this outlet</Text>
            <Text style={styles.emptySub}>
              Pull down to refresh or add tables in your hotel admin dashboard.
            </Text>
          </View>
        ) : (
          Array.from(
            { length: Math.ceil(tableSummaries.length / numColumns) },
            (_, rowIndex) => {
              const rowItems = tableSummaries.slice(
                rowIndex * numColumns,
                rowIndex * numColumns + numColumns,
              );
              return (
                <View key={`row-${rowIndex}`} style={styles.gridRow}>
                  {rowItems.map((item, colIdx) => {
                    const visual = getStatusVisual(item);
                    const cardKey = `${item.table.id || item.table.tableNumber}-${rowIndex}-${colIdx}`;
                    return (
                      <Pressable
                        key={cardKey}
                        style={[styles.tableCard, { borderColor: visual.border }]}
                        onPress={() => onSelectTable(item.table)}
                      >
                        <View style={styles.cardTop}>
                          <Text style={styles.tableNum} numberOfLines={1}>
                            T-{item.table.tableNumber}
                          </Text>
                          <View style={styles.acPill}>
                            <Text style={styles.acText}>
                              {item.table.isAc ? 'AC' : item.table.section}
                            </Text>
                          </View>
                        </View>

                        <View style={[styles.statusBadge, { backgroundColor: visual.bg }]}>
                          <Ionicons name={visual.icon} size={11} color={visual.fg} />
                          <Text style={[styles.statusText, { color: visual.fg }]} numberOfLines={1}>
                            {visual.label}
                          </Text>
                        </View>

                        <View style={styles.countsBlock}>
                          <Text style={styles.metaText} numberOfLines={1}>
                            {item.activeCustomerCount > 0
                              ? `${item.activeCustomerCount} customer(s)`
                              : `${item.table.capacity} seats`}
                          </Text>
                          <Text style={styles.metaSubText} numberOfLines={1}>
                            {item.activeBillCount} active bill(s)
                          </Text>
                        </View>

                        {item.runningTotal > 0 ? (
                          <Text style={styles.runningTotal} numberOfLines={1}>
                            {formatCurrency(item.runningTotal, cur)}
                          </Text>
                        ) : null}
                      </Pressable>
                    );
                  })}
                  {Array.from({ length: numColumns - rowItems.length }, (_, padIdx) => (
                    <View key={`pad-${rowIndex}-${padIdx}`} style={styles.tableCardSpacer} />
                  ))}
                </View>
              );
            },
          )
        )}
      </ScrollView>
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
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    gap: spacing.md,
  },
  hotelName: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  staffMeta: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: radii.md,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  syncWarning: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.warningLight,
    paddingHorizontal: spacing.lg,
    paddingVertical: 6,
  },
  syncWarningText: {
    fontSize: 12,
    color: '#92400E',
    flex: 1,
  },
  statsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    gap: spacing.xs,
    flexWrap: 'wrap',
  },
  statPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.pill,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  statText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  takeawayBtn: {
    marginLeft: 'auto',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.primary,
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: radii.pill,
  },
  takeawayText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textInverse,
  },
  gridScroll: {
    flex: 1,
  },
  gridContent: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.xxl,
    gap: spacing.sm,
  },
  gridRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  tableCardSpacer: {
    flex: 1,
  },
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 64,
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
  },
  tableCard: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1.5,
    padding: spacing.sm,
    gap: 5,
    minHeight: 102,
    ...shadows.card,
  },
  cardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 4,
  },
  tableNum: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  acPill: {
    backgroundColor: colors.surfaceAlt,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: radii.sm,
  },
  acText: {
    fontSize: 9,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    alignSelf: 'flex-start',
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: radii.pill,
  },
  statusText: {
    fontSize: 9,
    fontWeight: '800',
  },
  countsBlock: {
    gap: 1,
  },
  metaText: {
    fontSize: 11,
    color: colors.textSecondary,
    fontWeight: '600',
  },
  metaSubText: {
    fontSize: 10,
    color: colors.textMuted,
    fontWeight: '500',
  },
  runningTotal: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.primaryDark,
  },
});
