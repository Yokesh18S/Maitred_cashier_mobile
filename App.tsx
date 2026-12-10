import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { CustomerBillingModal } from './src/components/CustomerBillingModal';
import { ServerConfigModal } from './src/components/ServerConfigModal';
import { TableBillingModal } from './src/components/TableBillingModal';
import { WhatsAppConfigModal } from './src/components/WhatsAppConfigModal';
import { ActiveCustomerOrderScreen } from './src/screens/ActiveCustomerOrderScreen';
import { CustomerListScreen } from './src/screens/CustomerListScreen';
import { LoginScreen } from './src/screens/LoginScreen';
import { PosOrderingScreen } from './src/screens/PosOrderingScreen';
import { TableSelectionScreen } from './src/screens/TableSelectionScreen';
import type { Table } from './src/services/api/types';
import { PosProvider, usePos, type TableCustomerSummary } from './src/state/PosContext';
import { colors, spacing } from './src/theme';

type RouteState =
  | { name: 'TABLES' }
  | { name: 'CUSTOMERS'; table: Table }
  | { name: 'ORDERING'; table: Table; customerSessionId: string }
  | { name: 'ACTIVE_BILL'; table: Table; customerSessionId: string };

const TAKEAWAY_TABLE: Table = {
  id: 'takeaway',
  restaurantId: '',
  tableNumber: 'takeaway',
  capacity: 1,
  section: 'Takeaway',
  isAc: false,
  status: 'VACANT',
  currentOrderId: null,
};

function PosAppNavigator() {
  const { initializing, user, getCustomersForTable, createTakeawaySession } = usePos();
  const [route, setRoute] = useState<RouteState>({ name: 'TABLES' });
  const [serverModalOpen, setServerModalOpen] = useState(false);
  const [whatsAppModalOpen, setWhatsAppModalOpen] = useState(false);
  const [customerToSettle, setCustomerToSettle] = useState<TableCustomerSummary | null>(null);
  const [tableBillTarget, setTableBillTarget] = useState<Table | null>(null);

  useEffect(() => {
    if (!user) {
      setRoute({ name: 'TABLES' });
      setCustomerToSettle(null);
      setTableBillTarget(null);
    }
  }, [user]);

  if (initializing) {
    return (
      <View style={styles.splash}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={styles.splashText}>Restoring POS session...</Text>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      {!user ? (
        <LoginScreen onOpenServerConfig={() => setServerModalOpen(true)} />
      ) : route.name === 'TABLES' ? (
        <TableSelectionScreen
          onSelectTable={(table) => setRoute({ name: 'CUSTOMERS', table })}
          onTakeawayOrder={() => {
            const sessionId = createTakeawaySession();
            setRoute({
              name: 'ORDERING',
              table: { ...TAKEAWAY_TABLE, restaurantId: user.restaurantId },
              customerSessionId: sessionId,
            });
          }}
          onOpenServerConfig={() => setServerModalOpen(true)}
          onOpenWhatsAppConfig={() => setWhatsAppModalOpen(true)}
        />
      ) : route.name === 'CUSTOMERS' ? (
        <CustomerListScreen
          table={route.table}
          onBack={() => setRoute({ name: 'TABLES' })}
          onAddItems={(customerSessionId) =>
            setRoute({ name: 'ORDERING', table: route.table, customerSessionId })
          }
          onViewActiveBill={(customerSessionId) =>
            setRoute({ name: 'ACTIVE_BILL', table: route.table, customerSessionId })
          }
          onSettleCustomer={(customer) => setCustomerToSettle(customer)}
          onViewTableBill={() => setTableBillTarget(route.table)}
        />
      ) : route.name === 'ORDERING' ? (
        <PosOrderingScreen
          table={route.table}
          customerSessionId={route.customerSessionId}
          onBack={() =>
            route.table.tableNumber === 'takeaway'
              ? setRoute({ name: 'TABLES' })
              : setRoute({ name: 'CUSTOMERS', table: route.table })
          }
          onViewActiveBill={() =>
            setRoute({
              name: 'ACTIVE_BILL',
              table: route.table,
              customerSessionId: route.customerSessionId,
            })
          }
          onKotSubmitted={() =>
            setRoute({
              name: 'ACTIVE_BILL',
              table: route.table,
              customerSessionId: route.customerSessionId,
            })
          }
        />
      ) : (
        <ActiveCustomerOrderScreen
          table={route.table}
          customerSessionId={route.customerSessionId}
          onBack={() =>
            route.table.tableNumber === 'takeaway'
              ? setRoute({ name: 'TABLES' })
              : setRoute({ name: 'CUSTOMERS', table: route.table })
          }
          onAddMoreItems={() =>
            setRoute({
              name: 'ORDERING',
              table: route.table,
              customerSessionId: route.customerSessionId,
            })
          }
          onOpenSettlement={(customer) => setCustomerToSettle(customer)}
        />
      )}

      <ServerConfigModal
        visible={serverModalOpen}
        onClose={() => setServerModalOpen(false)}
      />

      <WhatsAppConfigModal
        visible={whatsAppModalOpen}
        onClose={() => setWhatsAppModalOpen(false)}
      />

      <CustomerBillingModal
        visible={Boolean(customerToSettle)}
        customer={customerToSettle}
        onClose={() => setCustomerToSettle(null)}
        onSettled={(tableFreed) => {
          const settledTable = customerToSettle?.tableNumber;
          setCustomerToSettle(null);
          if (tableFreed || settledTable === 'takeaway') {
            setRoute({ name: 'TABLES' });
          } else if (route.name === 'ACTIVE_BILL') {
            setRoute({ name: 'CUSTOMERS', table: route.table });
          }
        }}
      />

      <TableBillingModal
        visible={Boolean(tableBillTarget)}
        table={tableBillTarget}
        customers={tableBillTarget ? getCustomersForTable(tableBillTarget.tableNumber) : []}
        onClose={() => setTableBillTarget(null)}
        onSettled={() => {
          setTableBillTarget(null);
          setRoute({ name: 'TABLES' });
        }}
      />
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <PosProvider>
        <StatusBar style="dark" />
        <PosAppNavigator />
      </PosProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.background,
  },
  splash: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background,
    gap: spacing.md,
  },
  splashText: {
    fontSize: 14,
    color: colors.textSecondary,
    fontWeight: '600',
  },
});
