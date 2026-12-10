import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import {
  DEFAULT_ADAPTER_KIND,
  DEFAULT_API_URL,
  getAdapter,
  getServerConfig,
  setAuthToken,
  setServerConfig,
  setUnauthorizedHandler,
} from '../services/api';
import type {
  BillStatus,
  Category,
  MenuItem,
  Order,
  OrderStatus,
  PaymentMethod,
  ReceiptDeliveryStatus,
  SendReceiptPayload,
  ServerConfig,
  StaffUser,
  Table,
  TenantConfig,
} from '../services/api/types';
import {
  clearAuthSession,
  loadAuthSession,
  loadServerConfig,
  loadTenantDraftCarts,
  loadWhatsAppPrefs,
  saveAuthSession,
  saveServerConfig,
  saveTenantDraftCarts,
  saveWhatsAppPrefs,
  type WhatsAppLocalPrefs,
} from '../services/storage';
import { dispatchReceipt } from '../services/whatsapp';
import {
  calculateTotals,
  computeOrderActiveTotals,
  isValidTenDigitPhone,
  normalizePhoneDigits,
  pickDominantKdsStatus,
  type CartItem,
  type CustomerTableEntry,
} from '../utils/billing';

export interface TableCustomerSummary {
  customerSessionId: string;
  runningBillId: string;
  billNo: string | null;
  billStatus: BillStatus;
  receiptDeliveryStatus: ReceiptDeliveryStatus | null;
  receiptError: string | null;
  tableId: string;
  tableNumber: string;
  customerPhone: string;
  cartItems: CartItem[];
  cartSubtotal: number;
  cartTotal: number;
  orders: Order[];
  activeOrderItemCount: number;
  ordersTotal: number;
  runningTotal: number;
  dominantStatus: OrderStatus | null;
}

export interface TableLiveSummary {
  table: Table;
  customers: TableCustomerSummary[];
  activeCustomerCount: number;
  activeBillCount: number;
  liveStatus: OrderStatus | null;
  runningTotal: number;
}

export interface FailedReceiptRecord {
  billId: string;
  billNo: string | null;
  tableNumber: string;
  customerSessionId: string;
  phone: string;
  totalAmount: number;
  error: string;
  payload: SendReceiptPayload;
}

interface PosContextValue {
  initializing: boolean;
  serverConfig: ServerConfig;
  user: StaffUser | null;
  tenantConfig: TenantConfig | null;
  tables: Table[];
  tableSummaries: TableLiveSummary[];
  categories: Category[];
  menuItems: MenuItem[];
  liveOrders: Order[];
  whatsAppPrefs: WhatsAppLocalPrefs;
  failedReceipts: FailedReceiptRecord[];
  refreshingData: boolean;
  lastSyncError: string | null;

  updateServerConfig: (config: ServerConfig) => Promise<void>;
  loginCashier: (email: string, password: string) => Promise<void>;
  loginWaiter: (phone: string, password: string) => Promise<void>;
  registerWaiter: (name: string, phone: string, password: string, confirmPassword: string) => Promise<string>;
  logout: () => Promise<void>;
  refreshTenantData: () => Promise<void>;
  refreshLiveState: () => Promise<void>;

  getCustomersForTable: (tableNumber: string) => TableCustomerSummary[];
  getCustomerBySessionId: (customerSessionId: string) => TableCustomerSummary | null;
  addCustomerToTable: (
    table: Table,
    phone: string,
  ) => Promise<{ ok: boolean; sessionId?: string; error?: string }>;
  createTakeawaySession: () => string;
  updateCustomerPhone: (
    customerSessionId: string,
    phone: string,
  ) => Promise<{ ok: boolean; error?: string }>;
  addToCart: (customerSessionId: string, item: MenuItem, delta?: number) => void;
  setCartItemQuantity: (customerSessionId: string, menuItemId: string, quantity: number) => void;
  addByItemCode: (
    customerSessionId: string,
    code: string,
  ) => { ok: boolean; item?: MenuItem; error?: string };
  clearCustomerCart: (customerSessionId: string) => void;
  sendCustomerCartToKitchen: (customerSessionId: string, isAc: boolean) => Promise<Order>;

  cancelOrder: (orderId: string, reason: string, phone?: string) => Promise<void>;
  cancelOrderItem: (orderId: string, itemId: string, reason: string) => Promise<void>;

  settleCustomerOrders: (params: {
    customerSessionId: string;
    receiptPhone: string;
    paymentMethod: PaymentMethod;
    amountPaid: number;
  }) => Promise<{
    settledCount: number;
    tableFreed: boolean;
    receiptStatus: ReceiptDeliveryStatus;
    receiptMessage: string;
    billId: string;
  }>;

  retryWhatsAppReceipt: (billId: string) => Promise<{ sent: boolean; message: string }>;
  dismissFailedReceipt: (billId: string) => void;

  settleEntireTable: (params: {
    tableNumber: string;
    isAc: boolean;
    paymentMethod: PaymentMethod;
    amountPaid: number;
    sendWhatsAppReceipts: boolean;
  }) => Promise<{ settledCount: number; placedDraftCount: number }>;

  updateWhatsAppPrefs: (prefs: WhatsAppLocalPrefs) => Promise<void>;
}

const DEFAULT_APP_TABLE_COUNT = 15;

/**
 * Generates app-local tables (1..15) so waitstaff can reference table numbers
 * on KOTs even when the backend does not manage table records.
 */
function buildDefaultAppTables(restaurantId: string, count = DEFAULT_APP_TABLE_COUNT): Table[] {
  return Array.from({ length: count }, (_, idx) => {
    const tableNumber = String(idx + 1);
    return {
      id: `app_tbl_${restaurantId}_${tableNumber}`,
      restaurantId,
      tableNumber,
      capacity: 4,
      section: 'Main',
      isAc: false,
      status: 'VACANT',
      currentOrderId: null,
    };
  });
}

const PosContext = createContext<PosContextValue | undefined>(undefined);

export function PosProvider({ children }: { children: React.ReactNode }) {
  const [initializing, setInitializing] = useState(true);
  const [serverConfig, setServerConfigState] = useState<ServerConfig>(getServerConfig());
  const [user, setUser] = useState<StaffUser | null>(null);
  const [tenantConfig, setTenantConfig] = useState<TenantConfig | null>(null);
  const [tables, setTables] = useState<Table[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [liveOrders, setLiveOrders] = useState<Order[]>([]);
  const [customerEntries, setCustomerEntries] = useState<Record<string, CustomerTableEntry>>({});
  const [whatsAppPrefs, setWhatsAppPrefs] = useState<WhatsAppLocalPrefs>({
    autoSendOnSettle: true,
    lastTestPhone: '',
  });
  const [failedReceipts, setFailedReceipts] = useState<FailedReceiptRecord[]>([]);
  const [refreshingData, setRefreshingData] = useState(false);
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);

  const activeRestaurantIdRef = useRef<string | null>(null);
  const inFlightKotRef = useRef<Set<string>>(new Set());

  const clearInMemoryTenantState = useCallback(() => {
    setTenantConfig(null);
    setTables([]);
    setCategories([]);
    setMenuItems([]);
    setLiveOrders([]);
    setCustomerEntries({});
    setFailedReceipts([]);
    setWhatsAppPrefs({ autoSendOnSettle: true, lastTestPhone: '' });
    setLastSyncError(null);
    inFlightKotRef.current.clear();
  }, []);

  const logout = useCallback(async () => {
    const adapter = getAdapter();
    await adapter.logout();
    setAuthToken(null);
    await clearAuthSession();
    activeRestaurantIdRef.current = null;
    setUser(null);
    clearInMemoryTenantState();
  }, [clearInMemoryTenantState]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      void logout();
    });
    return () => setUnauthorizedHandler(undefined);
  }, [logout]);

  const persistDrafts = useCallback(
    (restaurantId: string, nextEntries: Record<string, CustomerTableEntry>) => {
      void saveTenantDraftCarts(restaurantId, JSON.stringify(nextEntries));
    },
    [],
  );

  const hydrateTenantContext = useCallback(
    async (staff: StaffUser) => {
      const rid = staff.restaurantId;
      if (!rid) {
        throw new Error('Staff account is not assigned to any hotel/restaurant outlet yet.');
      }

      if (activeRestaurantIdRef.current && activeRestaurantIdRef.current !== rid) {
        clearInMemoryTenantState();
      }
      activeRestaurantIdRef.current = rid;

      const adapter = getAdapter();
      const [configRes, categoriesRes, itemsRes, ordersRes, rawDrafts, waPrefs] =
        await Promise.all([
          adapter.getTenantConfig(rid),
          adapter.getCategories(rid),
          adapter.getMenuItems(rid),
          adapter.getLiveOrders(rid),
          loadTenantDraftCarts(rid),
          loadWhatsAppPrefs(rid),
        ]);
      const tablesRes = buildDefaultAppTables(rid);

      const categoryMap = new Map(categoriesRes.map((c) => [c.id, c.name]));
      const enrichedItems = itemsRes.map((it) => ({
        ...it,
        category: it.category || categoryMap.get(it.categoryId) || 'Menu',
      }));

      setTenantConfig(configRes);
      setTables(tablesRes);
      setCategories(categoriesRes);
      setMenuItems(enrichedItems);
      setLiveOrders(ordersRes);
      setWhatsAppPrefs(waPrefs);

      if (rawDrafts) {
        try {
          const parsed = JSON.parse(rawDrafts) as Record<string, Partial<CustomerTableEntry>>;
          const normalized: Record<string, CustomerTableEntry> = {};
          if (parsed && typeof parsed === 'object') {
            for (const [rawKey, entry] of Object.entries(parsed)) {
              if (!entry || typeof entry !== 'object' || !entry.tableNumber) continue;
              const safeKey = rawKey.replace(/[^a-zA-Z0-9_-]/g, '_');
              const sessionId = entry.customerSessionId || `CS-MIG-${safeKey}`;
              const billId = entry.runningBillId || `BILL-MIG-${safeKey}`;
              normalized[sessionId] = {
                customerSessionId: sessionId,
                runningBillId: billId,
                billNo: entry.billNo ?? null,
                tableId: entry.tableId || String(entry.tableNumber),
                tableNumber: String(entry.tableNumber),
                customerPhone: entry.customerPhone || '',
                cartItems: Array.isArray(entry.cartItems) ? entry.cartItems : [],
                orderIds: Array.isArray(entry.orderIds) ? entry.orderIds : [],
                placedOrders: Array.isArray(entry.placedOrders) ? entry.placedOrders : [],
                createdAt: entry.createdAt || new Date().toISOString(),
              };
            }
          }
          setCustomerEntries(normalized);
          persistDrafts(rid, normalized);
        } catch {
          setCustomerEntries({});
        }
      } else {
        setCustomerEntries({});
      }
      setLastSyncError(null);
    },
    [clearInMemoryTenantState, persistDrafts],
  );

  // Restore server config + authenticated session on app launch
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const storedServer = await loadServerConfig(DEFAULT_API_URL, DEFAULT_ADAPTER_KIND);
        if (!mounted) return;
        setServerConfig(storedServer);
        setServerConfigState(storedServer);

        const session = await loadAuthSession();
        if (session.token) {
          setAuthToken(session.token);
          try {
            const freshUser = await getAdapter(storedServer.adapterKind).getMe();
            if (!mounted) return;
            if (freshUser.status === 'PENDING' || !freshUser.restaurantId) {
              await clearAuthSession();
              setAuthToken(null);
            } else {
              await saveAuthSession(session.token, freshUser, session.refreshToken);
              setUser(freshUser);
              await hydrateTenantContext(freshUser);
            }
          } catch {
            await clearAuthSession();
            setAuthToken(null);
          }
        }
      } finally {
        if (mounted) {
          setInitializing(false);
        }
      }
    })();

    return () => {
      mounted = false;
    };
  }, [hydrateTenantContext]);

  const refreshLiveState = useCallback(async () => {
    const rid = activeRestaurantIdRef.current;
    if (!rid) return;
    try {
      const adapter = getAdapter();
      const ordersRes = await adapter.getLiveOrders(rid);
      if (activeRestaurantIdRef.current === rid) {
        setTables((prev) =>
          prev.length === DEFAULT_APP_TABLE_COUNT && prev[0]?.restaurantId === rid
            ? prev
            : buildDefaultAppTables(rid),
        );
        setLiveOrders(ordersRes);
        setLastSyncError(null);
      }
    } catch (error) {
      setLastSyncError(error instanceof Error ? error.message : 'Sync failed');
    }
  }, []);

  const refreshTenantData = useCallback(async () => {
    if (!user) return;
    setRefreshingData(true);
    try {
      await hydrateTenantContext(user);
    } finally {
      setRefreshingData(false);
    }
  }, [hydrateTenantContext, user]);

  // 4-second live KDS & table sync polling when authenticated and app is in foreground
  useEffect(() => {
    if (!user?.restaurantId) return;

    let appState: string = AppState.currentState ?? 'active';
    const sub = AppState.addEventListener('change', (nextState) => {
      appState = nextState ?? 'active';
      if (nextState === 'active') {
        void refreshLiveState();
      }
    });

    const interval = setInterval(() => {
      if (appState === 'active') {
        void refreshLiveState();
      }
    }, 4000);

    return () => {
      clearInterval(interval);
      sub.remove();
    };
  }, [refreshLiveState, user?.restaurantId]);

  const updateServerConfig = useCallback(async (config: ServerConfig) => {
    setServerConfig(config);
    setServerConfigState(config);
    await saveServerConfig(config);
  }, []);

  const completeSignIn = useCallback(
    async (token: string, loggedUser: StaffUser, refreshToken?: string | null) => {
      setAuthToken(token);
      await saveAuthSession(token, loggedUser, refreshToken);
      setUser(loggedUser);
      await hydrateTenantContext(loggedUser);
    },
    [hydrateTenantContext],
  );

  const loginCashier = useCallback(
    async (email: string, password: string) => {
      const adapter = getAdapter();
      const res = await adapter.login(email, password);
      await completeSignIn(res.token, res.user, res.refreshToken);
    },
    [completeSignIn],
  );

  const loginWaiter = useCallback(
    async (phone: string, password: string) => {
      const adapter = getAdapter();
      const res = await adapter.waiterLogin(phone, password);
      await completeSignIn(res.token, res.user, res.refreshToken);
    },
    [completeSignIn],
  );

  const registerWaiter = useCallback(
    async (name: string, phone: string, password: string, confirmPassword: string) => {
      const adapter = getAdapter();
      const res = await adapter.waiterRegister({ name, phone, password, confirmPassword });
      return res.message;
    },
    [],
  );

  const buildCustomerSummaries = useCallback(
    (filterTableNumber?: string): TableCustomerSummary[] => {
      const activeOrders = liveOrders.filter(
        (o) =>
          o.paymentStatus !== 'PAID' &&
          o.status !== 'CANCELLED' &&
          (!filterTableNumber || String(o.tableNumber) === String(filterTableNumber)),
      );

      const grouped = new Map<
        string,
        {
          customerSessionId: string;
          runningBillId: string;
          billNo: string | null;
          tableId: string;
          tableNumber: string;
          customerPhone: string;
          cartItems: CartItem[];
          orderIds: Set<string>;
          orders: Order[];
        }
      >();

      // Seed strictly by unique customerSessionId from active local sessions
      for (const entry of Object.values(customerEntries)) {
        if (filterTableNumber && String(entry.tableNumber) !== String(filterTableNumber)) {
          continue;
        }
        grouped.set(entry.customerSessionId, {
          customerSessionId: entry.customerSessionId,
          runningBillId: entry.runningBillId,
          billNo: entry.billNo,
          tableId: entry.tableId,
          tableNumber: entry.tableNumber,
          customerPhone: entry.customerPhone,
          cartItems: entry.cartItems,
          orderIds: new Set(entry.orderIds ?? []),
          orders: [...(entry.placedOrders ?? [])],
        });
      }

      // Sync live server status/cancellations onto any locally tracked placedOrders
      const serverById = new Map<string, Order>();
      for (const srvOrder of liveOrders) {
        if (srvOrder.id) serverById.set(srvOrder.id, srvOrder);
      }
      for (const group of grouped.values()) {
        group.orders = group.orders.map((localOrder) => {
          const match = serverById.get(localOrder.id);
          if (!match) return localOrder;
          return {
            ...localOrder,
            status: match.status,
            billNo: match.billNo ?? localOrder.billNo,
            items: match.items.length > 0 ? match.items : localOrder.items,
          };
        });
      }

      // Merge server live unpaid orders by customerSessionId, tracked orderIds, or single legacy phone match
      for (const order of activeOrders) {
        const sid = order.customerSessionId;
        let existing = grouped.get(sid);
        if (!existing) {
          for (const candidate of grouped.values()) {
            if (
              candidate.orderIds.has(order.id) ||
              (order.branchOrderId && candidate.orderIds.has(order.branchOrderId))
            ) {
              existing = candidate;
              break;
            }
          }
        }
        if (!existing && sid.startsWith('LEGACY-')) {
          const orderPhone = normalizePhoneDigits(order.customerPhone);
          const phoneMatches = Array.from(grouped.values()).filter(
            (g) =>
              String(g.tableNumber) === String(order.tableNumber) &&
              orderPhone !== '' &&
              normalizePhoneDigits(g.customerPhone) === orderPhone,
          );
          if (phoneMatches.length === 1) {
            existing = phoneMatches[0];
          }
        }

        if (existing) {
          const alreadyIdx = existing.orders.findIndex(
            (o) => o.id === order.id || (order.branchOrderId && o.branchOrderId === order.branchOrderId),
          );
          if (alreadyIdx === -1) {
            existing.orders.push(order);
          } else {
            const prevOrder = existing.orders[alreadyIdx];
            existing.orders[alreadyIdx] = {
              ...prevOrder,
              status: order.status,
              billNo: order.billNo ?? prevOrder.billNo,
              items: order.items.length > 0 ? order.items : prevOrder.items,
            };
          }
          if (order.billNo && !existing.billNo) {
            existing.billNo = order.billNo;
          }
          if (order.runningBillId && !existing.runningBillId) {
            existing.runningBillId = order.runningBillId;
          }
        } else {
          const matchedTable = tables.find((t) => String(t.tableNumber) === String(order.tableNumber));
          grouped.set(sid, {
            customerSessionId: sid,
            runningBillId: order.runningBillId,
            billNo: order.billNo,
            tableId: matchedTable?.id ?? order.tableNumber,
            tableNumber: order.tableNumber,
            customerPhone: order.customerPhone || 'Walk-in',
            cartItems: [],
            orderIds: new Set([order.id]),
            orders: [order],
          });
        }
      }

      const summaries: TableCustomerSummary[] = [];
      for (const group of grouped.values()) {
        const cartSubtotal = group.cartItems.reduce((s, i) => s + i.price * i.quantity, 0);
        const cartTotal = calculateTotals(cartSubtotal).totalAmount;
        const ordersTotal = group.orders.reduce(
          (s, o) => s + computeOrderActiveTotals(o).totalAmount,
          0,
        );
        const activeOrderItemCount = group.orders.reduce(
          (s, o) =>
            s +
            o.items
              .filter((it) => it.status !== 'CANCELLED')
              .reduce((itemSum, it) => itemSum + it.quantity, 0),
          0,
        );

        summaries.push({
          customerSessionId: group.customerSessionId,
          runningBillId: group.runningBillId,
          billNo: group.billNo,
          billStatus: 'RUNNING',
          receiptDeliveryStatus: null,
          receiptError: null,
          tableId: group.tableId,
          tableNumber: group.tableNumber,
          customerPhone: group.customerPhone,
          cartItems: group.cartItems,
          cartSubtotal,
          cartTotal,
          orders: group.orders.sort(
            (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
          ),
          activeOrderItemCount,
          ordersTotal,
          runningTotal: cartTotal + ordersTotal,
          dominantStatus: pickDominantKdsStatus(group.orders),
        });
      }

      return summaries;
    },
    [customerEntries, liveOrders, tables],
  );

  const getCustomersForTable = useCallback(
    (tableNumber: string): TableCustomerSummary[] => buildCustomerSummaries(tableNumber),
    [buildCustomerSummaries],
  );

  const getCustomerBySessionId = useCallback(
    (customerSessionId: string): TableCustomerSummary | null => {
      const all = buildCustomerSummaries();
      return all.find((c) => c.customerSessionId === customerSessionId) ?? null;
    },
    [buildCustomerSummaries],
  );

  const tableSummaries = useMemo<TableLiveSummary[]>(() => {
    return tables.map((table) => {
      const customers = getCustomersForTable(table.tableNumber);
      const allOrders = customers.flatMap((c) => c.orders);
      const runningTotal = customers.reduce((s, c) => s + c.runningTotal, 0);
      const liveStatus = pickDominantKdsStatus(allOrders);
      const activeCustomerCount = Math.max(customers.length, table.activeCustomerCount ?? 0);
      const activeBillCount = Math.max(customers.length, table.activeBillCount ?? 0);
      return {
        table: {
          ...table,
          status:
            activeCustomerCount > 0 && table.status === 'VACANT'
              ? 'OCCUPIED'
              : table.status,
          activeCustomerCount,
          activeBillCount,
        },
        customers,
        activeCustomerCount,
        activeBillCount,
        liveStatus,
        runningTotal,
      };
    });
  }, [getCustomersForTable, tables]);

  const addCustomerToTable = useCallback(
    async (table: Table, phone: string) => {
      const rid = activeRestaurantIdRef.current;
      if (!rid) {
        return { ok: false, error: 'No active hotel outlet selected.' };
      }

      const digits = normalizePhoneDigits(phone);
      if (!isValidTenDigitPhone(digits)) {
        return { ok: false, error: 'Please enter a valid 10-digit customer mobile number.' };
      }

      try {
        const session = await getAdapter().createTableCustomer(
          rid,
          table.id,
          table.tableNumber,
          digits,
        );

        setCustomerEntries((prev) => {
          const next: Record<string, CustomerTableEntry> = {
            ...prev,
            [session.id]: {
              customerSessionId: session.id,
              runningBillId: session.runningBillId,
              billNo: session.billNo,
              tableId: table.id,
              tableNumber: table.tableNumber,
              customerPhone: digits,
              cartItems: [],
              createdAt: session.createdAt,
            },
          };
          persistDrafts(rid, next);
          return next;
        });

        await refreshLiveState();
        return { ok: true, sessionId: session.id };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : 'Unable to create customer session.',
        };
      }
    },
    [persistDrafts, refreshLiveState],
  );

  const createTakeawaySession = useCallback(() => {
    const rid = activeRestaurantIdRef.current ?? '';
    const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
    const ts = Date.now().toString(36).toUpperCase();
    const customerSessionId = `CS-TW-${ts}-${rand}`;
    const runningBillId = `BILL-TW-${ts}-${rand}`;
    setCustomerEntries((prev) => {
      const next: Record<string, CustomerTableEntry> = {
        ...prev,
        [customerSessionId]: {
          customerSessionId,
          runningBillId,
          billNo: null,
          tableId: 'takeaway',
          tableNumber: 'takeaway',
          customerPhone: '',
          cartItems: [],
          createdAt: new Date().toISOString(),
        },
      };
      if (rid) persistDrafts(rid, next);
      return next;
    });
    return customerSessionId;
  }, [persistDrafts]);

  const updateCustomerPhone = useCallback(
    async (customerSessionId: string, phone: string) => {
      const rid = activeRestaurantIdRef.current;
      if (!rid) {
        return { ok: false, error: 'No active hotel outlet selected.' };
      }
      const digits = normalizePhoneDigits(phone);
      if (!isValidTenDigitPhone(digits)) {
        return { ok: false, error: 'Please enter a valid 10-digit mobile number.' };
      }

      try {
        await getAdapter().updateCustomerPhone(rid, customerSessionId, digits);
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : 'Could not update mobile number.',
        };
      }

      // Update ONLY this customerSessionId entry and its liveOrders reference
      setCustomerEntries((prev) => {
        const existing = prev[customerSessionId];
        if (!existing) return prev;
        const next: Record<string, CustomerTableEntry> = {
          ...prev,
          [customerSessionId]: {
            ...existing,
            customerPhone: digits,
          },
        };
        persistDrafts(rid, next);
        return next;
      });

      setLiveOrders((prev) =>
        prev.map((o) =>
          o.customerSessionId === customerSessionId ? { ...o, customerPhone: digits } : o,
        ),
      );

      return { ok: true };
    },
    [persistDrafts],
  );

  const ensureEntryForSession = useCallback(
    (
      prev: Record<string, CustomerTableEntry>,
      customerSessionId: string,
    ): CustomerTableEntry | null => {
      if (prev[customerSessionId]) return prev[customerSessionId];
      const serverMatch = liveOrders.find((o) => o.customerSessionId === customerSessionId);
      if (!serverMatch) return null;
      const matchedTable = tables.find(
        (t) => String(t.tableNumber) === String(serverMatch.tableNumber),
      );
      return {
        customerSessionId,
        runningBillId: serverMatch.runningBillId,
        billNo: serverMatch.billNo,
        tableId: matchedTable?.id ?? serverMatch.tableNumber,
        tableNumber: serverMatch.tableNumber,
        customerPhone: serverMatch.customerPhone,
        cartItems: [],
        createdAt: serverMatch.createdAt,
      };
    },
    [liveOrders, tables],
  );

  const updateCart = useCallback(
    (customerSessionId: string, updater: (items: CartItem[]) => CartItem[]) => {
      setCustomerEntries((prev) => {
        const current = ensureEntryForSession(prev, customerSessionId);
        if (!current) return prev;
        const updatedItems = updater(current.cartItems).filter((i) => i.quantity > 0);
        const next: Record<string, CustomerTableEntry> = {
          ...prev,
          [customerSessionId]: {
            ...current,
            cartItems: updatedItems,
          },
        };
        if (activeRestaurantIdRef.current) {
          persistDrafts(activeRestaurantIdRef.current, next);
        }
        return next;
      });
    },
    [ensureEntryForSession, persistDrafts],
  );

  const addToCart = useCallback(
    (customerSessionId: string, item: MenuItem, delta = 1) => {
      updateCart(customerSessionId, (items) => {
        const existing = items.find((c) => c.menuItemId === item.id);
        if (existing) {
          const nextQty = existing.quantity + delta;
          if (nextQty <= 0) {
            return items.filter((c) => c.menuItemId !== item.id);
          }
          return items.map((c) => (c.menuItemId === item.id ? { ...c, quantity: nextQty } : c));
        }
        if (delta <= 0) return items;
        return [
          ...items,
          {
            menuItemId: item.id,
            code: item.code,
            name: item.name,
            price: item.price,
            quantity: delta,
            isVeg: item.isVeg,
          },
        ];
      });
    },
    [updateCart],
  );

  const setCartItemQuantity = useCallback(
    (customerSessionId: string, menuItemId: string, quantity: number) => {
      updateCart(customerSessionId, (items) => {
        if (quantity <= 0) {
          return items.filter((c) => c.menuItemId !== menuItemId);
        }
        return items.map((c) => (c.menuItemId === menuItemId ? { ...c, quantity } : c));
      });
    },
    [updateCart],
  );

  const addByItemCode = useCallback(
    (customerSessionId: string, code: string) => {
      const normalized = code.trim().toLowerCase();
      if (!normalized) {
        return { ok: false, error: 'Enter an item code first.' };
      }
      const match = menuItems.find((m) => m.code.trim().toLowerCase() === normalized);
      if (!match) {
        return { ok: false, error: `No menu item found for code "${code.trim()}".` };
      }
      if (!match.isAvailable) {
        return { ok: false, error: `${match.name} is currently unavailable.` };
      }
      addToCart(customerSessionId, match, 1);
      return { ok: true, item: match };
    },
    [addToCart, menuItems],
  );

  const clearCustomerCart = useCallback(
    (customerSessionId: string) => {
      updateCart(customerSessionId, () => []);
    },
    [updateCart],
  );

  const sendCustomerCartToKitchen = useCallback(
    async (customerSessionId: string, isAc: boolean): Promise<Order> => {
      const rid = activeRestaurantIdRef.current;
      if (!rid) {
        throw new Error('No active hotel selected.');
      }

      if (inFlightKotRef.current.has(customerSessionId)) {
        throw new Error('KOT submission already in progress for this customer.');
      }

      const customer = getCustomerBySessionId(customerSessionId);
      const entry = customerEntries[customerSessionId];
      const cartItems = entry?.cartItems ?? [];
      if (cartItems.length === 0) {
        throw new Error('Cart is empty. Add items before sending to kitchen.');
      }

      const tableNumber = entry?.tableNumber ?? customer?.tableNumber ?? 'takeaway';
      const runningBillId = entry?.runningBillId ?? customer?.runningBillId ?? `BILL-${customerSessionId}`;
      const customerPhone = entry?.customerPhone ?? customer?.customerPhone ?? '';
      const subtotal = cartItems.reduce((s, i) => s + i.price * i.quantity, 0);
      const totals = calculateTotals(subtotal);
      const cleanPhone = normalizePhoneDigits(customerPhone);
      const idempotencyKey = `kot_${customerSessionId}_${Date.now()}`;

      inFlightKotRef.current.add(customerSessionId);
      try {
        const created = await getAdapter().createCustomerOrder(rid, customerSessionId, {
          tableNumber,
          customerSessionId,
          runningBillId,
          customerPhone: cleanPhone || undefined,
          orderType: tableNumber.toLowerCase() === 'takeaway' ? 'TAKEAWAY' : 'DINE_IN',
          isAc,
          items: cartItems.map((c) => ({
            menuItemId: c.menuItemId,
            code: c.code,
            name: c.name,
            price: c.price,
            quantity: c.quantity,
          })),
          subtotal: totals.subtotal,
          serviceChargeAmount: 0,
          totalAmount: totals.totalAmount,
          idempotencyKey,
        });

        // Record full created KOT order & orderId on this session, then clear cart atomically
        setCustomerEntries((prev) => {
          const current = prev[customerSessionId];
          if (!current) return prev;
          const nextOrderIds = Array.from(
            new Set([
              ...(current.orderIds ?? []),
              ...(created.id ? [created.id] : []),
              ...(created.branchOrderId ? [created.branchOrderId] : []),
            ]),
          );
          const existingPlaced = current.placedOrders ?? [];
          const nextPlaced = existingPlaced.some((o) => o.id === created.id)
            ? existingPlaced
            : [...existingPlaced, created];
          const next: Record<string, CustomerTableEntry> = {
            ...prev,
            [customerSessionId]: {
              ...current,
              cartItems: [],
              orderIds: nextOrderIds,
              placedOrders: nextPlaced,
            },
          };
          persistDrafts(rid, next);
          return next;
        });

        setLiveOrders((prev) => {
          if (created.id && prev.some((o) => o.id === created.id)) {
            return prev;
          }
          return [...prev, created];
        });

        await refreshLiveState();
        return created;
      } finally {
        inFlightKotRef.current.delete(customerSessionId);
      }
    },
    [customerEntries, getCustomerBySessionId, persistDrafts, refreshLiveState],
  );

  const cancelOrder = useCallback(
    async (orderId: string, reason: string, phone?: string) => {
      const rid = activeRestaurantIdRef.current;
      if (!rid) return;
      await getAdapter().cancelOrder(rid, orderId, reason, phone);
      setCustomerEntries((prev) => {
        const next: Record<string, CustomerTableEntry> = {};
        for (const [k, entry] of Object.entries(prev)) {
          next[k] = {
            ...entry,
            placedOrders: (entry.placedOrders ?? []).map((o) =>
              o.id === orderId ? { ...o, status: 'CANCELLED' } : o,
            ),
          };
        }
        persistDrafts(rid, next);
        return next;
      });
      await refreshLiveState();
    },
    [persistDrafts, refreshLiveState],
  );

  const cancelOrderItem = useCallback(
    async (orderId: string, itemId: string, reason: string) => {
      const rid = activeRestaurantIdRef.current;
      if (!rid) return;
      await getAdapter().cancelOrderItem(rid, orderId, itemId, reason);
      setCustomerEntries((prev) => {
        const next: Record<string, CustomerTableEntry> = {};
        for (const [k, entry] of Object.entries(prev)) {
          next[k] = {
            ...entry,
            placedOrders: (entry.placedOrders ?? []).map((o) =>
              o.id === orderId
                ? {
                    ...o,
                    items: o.items.map((it) =>
                      it.id === itemId ? { ...it, status: 'CANCELLED' } : it,
                    ),
                  }
                : o,
            ),
          };
        }
        persistDrafts(rid, next);
        return next;
      });
      await refreshLiveState();
    },
    [persistDrafts, refreshLiveState],
  );

  const removeCustomerEntry = useCallback(
    (customerSessionId: string) => {
      setCustomerEntries((prev) => {
        if (!prev[customerSessionId]) return prev;
        const next = { ...prev };
        delete next[customerSessionId];
        if (activeRestaurantIdRef.current) {
          persistDrafts(activeRestaurantIdRef.current, next);
        }
        return next;
      });
    },
    [persistDrafts],
  );

  const settleCustomerOrders = useCallback(
    async ({
      customerSessionId,
      receiptPhone,
      paymentMethod,
      amountPaid,
    }: {
      customerSessionId: string;
      receiptPhone: string;
      paymentMethod: PaymentMethod;
      amountPaid: number;
    }) => {
      const rid = activeRestaurantIdRef.current;
      if (!rid || !tenantConfig) {
        throw new Error('No active hotel context.');
      }

      const target = getCustomerBySessionId(customerSessionId);
      if (!target || target.orders.length === 0) {
        throw new Error('No active KOT orders to settle for this customer.');
      }

      const finalPhone = normalizePhoneDigits(receiptPhone) || normalizePhoneDigits(target.customerPhone);
      if (finalPhone && finalPhone !== normalizePhoneDigits(target.customerPhone)) {
        await updateCustomerPhone(customerSessionId, finalPhone);
      }

      const adapter = getAdapter();
      const settleResult = await adapter.settleCustomerSession(rid, customerSessionId, {
        paymentMethod,
        amountPaid,
        customerPhone: finalPhone,
        tableNumber: target.tableNumber,
        customerSessionId,
        runningBillId: target.runningBillId,
        orderIds: target.orders.map((o) => o.id),
      });

      const billId = settleResult.billId || target.runningBillId;
      const billNo = settleResult.billNo ?? target.billNo ?? billId;
      const consolidatedItems = target.orders.flatMap((o) =>
        o.items
          .filter((i) => i.status !== 'CANCELLED')
          .map((i) => ({
            name: i.name,
            quantity: i.quantity,
            price: i.price,
            amount: i.price * i.quantity,
          })),
      );
      const subtotal = consolidatedItems.reduce((s, i) => s + i.amount, 0);
      const totals = calculateTotals(subtotal);

      let receiptStatus: ReceiptDeliveryStatus = settleResult.receiptDeliveryStatus ?? 'PENDING';
      let receiptMessage = 'Bill settled successfully.';

      if (finalPhone) {
        const receiptPayload: SendReceiptPayload = {
          orderId: target.orders[0].id,
          billId,
          billNo,
          customerSessionId,
          phone: finalPhone,
          tableNumber: target.tableNumber,
          items: consolidatedItems,
          subtotal: totals.subtotal,
          serviceChargeAmount: 0,
          totalAmount: totals.totalAmount,
          paymentMethod,
          idempotencyKey: `wa_${billId}`,
          tenant: tenantConfig,
        };

        const dispatchRes = await dispatchReceipt(rid, receiptPayload, false);
        receiptStatus = dispatchRes.status;
        receiptMessage = dispatchRes.message;

        if (!dispatchRes.sent || dispatchRes.status === 'FAILED') {
          setFailedReceipts((prev) => [
            ...prev.filter((r) => r.billId !== billId),
            {
              billId,
              billNo,
              tableNumber: target.tableNumber,
              customerSessionId,
              phone: finalPhone,
              totalAmount: totals.totalAmount,
              error: dispatchRes.message,
              payload: receiptPayload,
            },
          ]);
        }
      }

      removeCustomerEntry(customerSessionId);
      await refreshLiveState();

      const remainingOnTable = buildCustomerSummaries(target.tableNumber).filter(
        (c) => c.customerSessionId !== customerSessionId,
      );
      const tableFreed = settleResult.tableFreed || remainingOnTable.length === 0;

      return {
        settledCount: target.orders.length,
        tableFreed,
        receiptStatus,
        receiptMessage,
        billId,
      };
    },
    [
      buildCustomerSummaries,
      getCustomerBySessionId,
      refreshLiveState,
      removeCustomerEntry,
      tenantConfig,
      updateCustomerPhone,
    ],
  );

  const retryWhatsAppReceipt = useCallback(async (billId: string) => {
    const rid = activeRestaurantIdRef.current;
    const record = failedReceipts.find((r) => r.billId === billId);
    if (!rid || !record) {
      return { sent: false, message: 'Receipt record not found.' };
    }

    const res = await dispatchReceipt(rid, record.payload, true);
    if (res.sent) {
      setFailedReceipts((prev) => prev.filter((r) => r.billId !== billId));
    }
    return { sent: res.sent, message: res.message };
  }, [failedReceipts]);

  const dismissFailedReceipt = useCallback((billId: string) => {
    setFailedReceipts((prev) => prev.filter((r) => r.billId !== billId));
  }, []);

  const settleEntireTable = useCallback(
    async ({
      tableNumber,
      isAc,
      paymentMethod,
      amountPaid,
      sendWhatsAppReceipts,
    }: {
      tableNumber: string;
      isAc: boolean;
      paymentMethod: PaymentMethod;
      amountPaid: number;
      sendWhatsAppReceipts: boolean;
    }) => {
      const rid = activeRestaurantIdRef.current;
      if (!rid || !tenantConfig) {
        throw new Error('No active hotel context.');
      }

      const customers = getCustomersForTable(tableNumber);
      const adapter = getAdapter();
      let placedDraftCount = 0;
      let settledCount = 0;

      for (const customer of customers) {
        const orderIdsToSettle = customer.orders.map((o) => o.id);
        if (customer.cartItems.length > 0) {
          const subtotal = customer.cartItems.reduce((s, i) => s + i.price * i.quantity, 0);
          const totals = calculateTotals(subtotal);
          const cleanPhone = normalizePhoneDigits(customer.customerPhone);
          const created = await adapter.createCustomerOrder(rid, customer.customerSessionId, {
            tableNumber,
            customerSessionId: customer.customerSessionId,
            runningBillId: customer.runningBillId,
            customerPhone: cleanPhone || undefined,
            orderType: tableNumber.toLowerCase() === 'takeaway' ? 'TAKEAWAY' : 'DINE_IN',
            isAc,
            paymentMethod,
            items: customer.cartItems.map((c) => ({
              menuItemId: c.menuItemId,
              code: c.code,
              name: c.name,
              price: c.price,
              quantity: c.quantity,
            })),
            subtotal: totals.subtotal,
            serviceChargeAmount: 0,
            totalAmount: totals.totalAmount,
          });
          if (created.id) orderIdsToSettle.push(created.id);
          placedDraftCount += 1;
        }

        const res = await adapter.settleCustomerSession(rid, customer.customerSessionId, {
          paymentMethod,
          amountPaid: customers.length === 1 ? amountPaid : customer.runningTotal,
          customerPhone: customer.customerPhone,
          tableNumber,
          customerSessionId: customer.customerSessionId,
          runningBillId: customer.runningBillId,
          orderIds: orderIdsToSettle,
        });
        settledCount += Math.max(1, customer.orders.length);

        if (sendWhatsAppReceipts && isValidTenDigitPhone(customer.customerPhone)) {
          const allItems = [
            ...customer.orders.flatMap((o) =>
              o.items
                .filter((i) => i.status !== 'CANCELLED')
                .map((i) => ({
                  name: i.name,
                  quantity: i.quantity,
                  price: i.price,
                  amount: i.price * i.quantity,
                })),
            ),
            ...customer.cartItems.map((c) => ({
              name: c.name,
              quantity: c.quantity,
              price: c.price,
              amount: c.price * c.quantity,
            })),
          ];
          const subtotal = allItems.reduce((s, i) => s + i.amount, 0);
          await dispatchReceipt(
            rid,
            {
              orderId: customer.orders[0]?.id ?? customer.runningBillId,
              billId: res.billId,
              billNo: res.billNo,
              customerSessionId: customer.customerSessionId,
              phone: customer.customerPhone,
              tableNumber,
              items: allItems,
              subtotal,
              serviceChargeAmount: 0,
              totalAmount: subtotal,
              paymentMethod,
              idempotencyKey: `wa_${res.billId}`,
              tenant: tenantConfig,
            },
            false,
          );
        }
      }

      setCustomerEntries((prev) => {
        const next: Record<string, CustomerTableEntry> = {};
        for (const [k, v] of Object.entries(prev)) {
          if (String(v.tableNumber) !== String(tableNumber)) {
            next[k] = v;
          }
        }
        persistDrafts(rid, next);
        return next;
      });

      await refreshLiveState();
      return { settledCount, placedDraftCount };
    },
    [getCustomersForTable, persistDrafts, refreshLiveState, tenantConfig],
  );

  const updateWhatsAppPrefs = useCallback(async (prefs: WhatsAppLocalPrefs) => {
    setWhatsAppPrefs(prefs);
    if (activeRestaurantIdRef.current) {
      await saveWhatsAppPrefs(activeRestaurantIdRef.current, prefs);
    }
  }, []);

  const value: PosContextValue = {
    initializing,
    serverConfig,
    user,
    tenantConfig,
    tables,
    tableSummaries,
    categories,
    menuItems,
    liveOrders,
    whatsAppPrefs,
    failedReceipts,
    refreshingData,
    lastSyncError,
    updateServerConfig,
    loginCashier,
    loginWaiter,
    registerWaiter,
    logout,
    refreshTenantData,
    refreshLiveState,
    getCustomersForTable,
    getCustomerBySessionId,
    addCustomerToTable,
    createTakeawaySession,
    updateCustomerPhone,
    addToCart,
    setCartItemQuantity,
    addByItemCode,
    clearCustomerCart,
    sendCustomerCartToKitchen,
    cancelOrder,
    cancelOrderItem,
    settleCustomerOrders,
    retryWhatsAppReceipt,
    dismissFailedReceipt,
    settleEntireTable,
    updateWhatsAppPrefs,
  };

  return <PosContext.Provider value={value}>{children}</PosContext.Provider>;
}

export function usePos(): PosContextValue {
  const ctx = useContext(PosContext);
  if (!ctx) {
    throw new Error('usePos must be used within a PosProvider');
  }
  return ctx;
}
