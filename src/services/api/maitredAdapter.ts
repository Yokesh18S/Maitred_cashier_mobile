import { generateSessionIds } from '../../utils/billing';
import { ApiError, HttpClient, normalizeBaseUrl } from './httpClient';
import type {
  AccountStatus,
  AuthSessionResponse,
  BackendAdapter,
  Category,
  CreateOrderPayload,
  CustomerBillDetail,
  CustomerSession,
  HealthCheckResult,
  MenuItem,
  Order,
  OrderItem,
  OrderItemStatus,
  OrderStatus,
  OrderType,
  PaymentStatus,
  ReceiptDeliveryStatus,
  SendReceiptPayload,
  SendReceiptResult,
  SettleCustomerResult,
  SettleOrderPayload,
  SettleOrderResult,
  StaffRole,
  StaffUser,
  Table,
  TableStatus,
  TenantConfig,
  TenantSummary,
  WaiterRegisterPayload,
  WaiterRegisterResponse,
} from './types';

type RawRecord = Record<string, unknown>;

function toStr(val: unknown, fallback = ''): string {
  if (val === null || val === undefined) return fallback;
  return String(val);
}

function toNum(val: unknown, fallback = 0): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function toBool(val: unknown, fallback = false): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  if (typeof val === 'string') {
    const low = val.trim().toLowerCase();
    if (low === 'true' || low === '1' || low === 'yes') return true;
    if (low === 'false' || low === '0' || low === 'no') return false;
  }
  return fallback;
}

function normalizeRole(rawRole: unknown): StaffRole {
  const upper = toStr(rawRole, 'CASHIER').toUpperCase();
  if (upper.includes('WAITER')) return 'WAITER';
  if (upper.includes('ADMIN')) return 'ADMIN';
  if (upper.includes('MANAGER')) return 'MANAGER';
  return 'CASHIER';
}

function normalizeAccountStatus(rawStatus: unknown, isActive?: unknown): AccountStatus {
  const upper = toStr(rawStatus, '').toUpperCase();
  if (upper === 'PENDING') return 'PENDING';
  if (upper === 'INACTIVE' || upper === 'DISABLED') return 'INACTIVE';
  if (upper === 'ACTIVE' || upper === 'APPROVED') return 'ACTIVE';
  if (isActive !== undefined) {
    return toBool(isActive, true) ? 'ACTIVE' : 'PENDING';
  }
  return 'ACTIVE';
}

function normalizeTableStatus(rawStatus: unknown, currentOrderId?: unknown): TableStatus {
  const upper = toStr(rawStatus, '').toUpperCase();
  if (upper.includes('RESERV')) return 'RESERVED';
  if (
    upper.includes('OCCUP') ||
    upper.includes('BUSY') ||
    upper.includes('ACTIVE') ||
    upper.includes('KOT') ||
    upper.includes('PREPAR') ||
    upper.includes('READY') ||
    upper.includes('SERV')
  ) {
    return 'OCCUPIED';
  }
  if (currentOrderId !== null && currentOrderId !== undefined && String(currentOrderId) !== '') {
    return 'OCCUPIED';
  }
  return 'VACANT';
}

function normalizeOrderStatus(rawStatus: unknown): OrderStatus {
  const upper = toStr(rawStatus, 'PENDING').toUpperCase();
  if (upper.includes('CANCEL')) return 'CANCELLED';
  if (upper.includes('SERV') || upper.includes('COMPLET') || upper.includes('DELIVER')) return 'SERVED';
  if (upper.includes('READY')) return 'READY';
  if (upper.includes('PREPAR') || upper.includes('COOK') || upper.includes('ACCEPT') || upper.includes('KOT')) {
    return 'PREPARING';
  }
  return 'PENDING';
}

function normalizePaymentStatus(rawStatus: unknown): PaymentStatus {
  const upper = toStr(rawStatus, 'UNPAID').toUpperCase();
  if (upper === 'PAID' || upper === 'SETTLED' || upper === 'COMPLETED' || upper === 'SUCCESS') {
    return 'PAID';
  }
  return 'UNPAID';
}

function normalizeOrderType(rawType: unknown, tableNumber?: string): OrderType {
  const upper = toStr(rawType, '').toUpperCase();
  if (upper.includes('TAKE') || upper.includes('PARCEL') || tableNumber?.toLowerCase() === 'takeaway') {
    return 'TAKEAWAY';
  }
  return 'DINE_IN';
}

function parseSessionTagsFromClientOrderId(clientOrderId: string): {
  customerSessionId?: string;
  runningBillId?: string;
} {
  if (!clientOrderId) return {};
  const parts = clientOrderId.split('|');
  let customerSessionId: string | undefined;
  let runningBillId: string | undefined;
  for (const part of parts) {
    if (part.startsWith('cs:')) customerSessionId = part.slice(3);
    if (part.startsWith('rb:')) runningBillId = part.slice(3);
  }
  return { customerSessionId, runningBillId };
}

function normalizeUser(raw: RawRecord): StaffUser {
  const nested = (raw.user && typeof raw.user === 'object' ? (raw.user as RawRecord) : raw) as RawRecord;
  const restaurantObj =
    nested.restaurant && typeof nested.restaurant === 'object' ? (nested.restaurant as RawRecord) : null;

  const restaurantId = toStr(
    nested.restaurant_id ?? nested.restaurantId ?? nested.tenant_id ?? restaurantObj?.id ?? '',
  );
  const restaurantName = toStr(
    nested.restaurant_name ?? nested.restaurantName ?? restaurantObj?.name ?? '',
  );

  return {
    id: toStr(nested.id ?? nested.user_id ?? nested.staff_id ?? ''),
    name: toStr(nested.name ?? nested.full_name ?? nested.username ?? 'Staff'),
    email: nested.email ? toStr(nested.email) : null,
    phone: nested.phone ? toStr(nested.phone) : null,
    role: normalizeRole(nested.role ?? nested.user_role),
    status: normalizeAccountStatus(nested.status ?? nested.approval_status, nested.is_active),
    restaurantId,
    restaurantName,
  };
}

function normalizeOrderItem(raw: RawRecord, orderId: string, index: number): OrderItem {
  const itemStatusUpper = toStr(raw.status ?? (raw.is_cancelled ? 'CANCELLED' : 'ACTIVE'), 'ACTIVE').toUpperCase();
  const status: OrderItemStatus = itemStatusUpper.includes('CANCEL') ? 'CANCELLED' : 'ACTIVE';
  return {
    id: toStr(raw.id ?? raw.order_item_id ?? `${orderId}_item_${index}`),
    orderId,
    menuItemId: toStr(raw.menu_item_id ?? raw.item_id ?? raw.id ?? ''),
    code: raw.item_code ? toStr(raw.item_code) : raw.code ? toStr(raw.code) : undefined,
    name: toStr(raw.name ?? raw.item_name ?? raw.menu_item_name ?? 'Item'),
    price: toNum(raw.price ?? raw.unit_price ?? 0),
    quantity: toNum(raw.quantity ?? raw.qty ?? 1, 1),
    status,
  };
}

function normalizeOrder(rawInput: RawRecord, fallbackRestaurantId: string): Order {
  const raw = (
    rawInput.order && typeof rawInput.order === 'object'
      ? rawInput.order
      : rawInput.data && typeof rawInput.data === 'object'
        ? rawInput.data
        : rawInput
  ) as RawRecord;
  const id = toStr(raw.id ?? raw.order_id ?? raw.branch_order_id ?? '');
  const rawItems = Array.isArray(raw.items)
    ? raw.items
    : Array.isArray(raw.order_items)
      ? raw.order_items
      : Array.isArray(raw.cart)
        ? raw.cart
        : [];
  const items = rawItems.map((it, idx) => normalizeOrderItem((it ?? {}) as RawRecord, id, idx));

  const computedSubtotal = items
    .filter((i) => i.status !== 'CANCELLED')
    .reduce((sum, i) => sum + i.price * i.quantity, 0);

  const discountAmount = toNum(raw.discount_amount ?? 0);
  const subtotal = items.length > 0 ? computedSubtotal : toNum(raw.subtotal ?? raw.sub_total, computedSubtotal);
  // Strictly tax-free and service-charge-free billing: final_total = SUM(price * quantity) - discount.
  const totalAmount = Math.max(0, subtotal - discountAmount);

  const tableNumber = toStr(raw.table_number ?? raw.table_no ?? 'takeaway');
  const clientOrderId = toStr(raw.client_order_id ?? raw.idempotency_key ?? '');
  const parsedTags = parseSessionTagsFromClientOrderId(clientOrderId);
  const customerPhone = toStr(raw.customer_phone ?? raw.phone ?? '');

  const customerSessionId = toStr(
    raw.customer_session_id ??
      raw.customerSessionId ??
      parsedTags.customerSessionId ??
      raw.session_uid ??
      raw.session_id ??
      `LEGACY-${tableNumber}-${customerPhone || id}`,
  );
  const runningBillId = toStr(
    raw.running_bill_id ??
      raw.runningBillId ??
      parsedTags.runningBillId ??
      `BILL-${customerSessionId}`,
  );

  return {
    id,
    branchOrderId: toStr(raw.branch_order_id ?? raw.client_order_id ?? id),
    billNo: raw.bill_no !== null && raw.bill_no !== undefined ? toStr(raw.bill_no) : null,
    restaurantId: toStr(raw.restaurant_id ?? raw.tenant_id ?? fallbackRestaurantId),
    tableNumber,
    customerSessionId,
    runningBillId,
    customerPhone,
    customerName: raw.customer_name ? toStr(raw.customer_name) : undefined,
    sessionId: raw.session_id || raw.session_uid ? toStr(raw.session_id ?? raw.session_uid) : customerSessionId,
    kotRound: raw.kot_round ? toNum(raw.kot_round) : undefined,
    orderType: normalizeOrderType(raw.order_type, tableNumber),
    orderSource: toStr(raw.order_source ?? 'CASHIER_MOBILE'),
    status: normalizeOrderStatus(raw.status ?? raw.kds_status),
    paymentStatus: normalizePaymentStatus(raw.payment_status),
    paymentMethod: raw.payment_method ? toStr(raw.payment_method) : null,
    isAc: toBool(raw.is_ac, false),
    subtotal,
    taxAmount: 0,
    serviceChargeAmount: 0,
    discountAmount,
    totalAmount,
    items,
    createdAt: toStr(raw.created_at ?? raw.timestamp ?? new Date().toISOString()),
  };
}

function extractArray(data: unknown, keys: string[] = ['items', 'data', 'orders', 'tables', 'results']): RawRecord[] {
  if (Array.isArray(data)) {
    return data as RawRecord[];
  }
  if (data && typeof data === 'object') {
    const obj = data as RawRecord;
    for (const k of keys) {
      if (Array.isArray(obj[k])) {
        return obj[k] as RawRecord[];
      }
    }
  }
  return [];
}

function extractTenantSummary(raw: RawRecord): TenantSummary {
  return {
    id: toStr(raw.id ?? raw.restaurant_id),
    name: toStr(raw.name ?? raw.hotel_name ?? 'Restaurant'),
    branchName: raw.branch_name ? toStr(raw.branch_name) : raw.address ? toStr(raw.address) : undefined,
    address: raw.address ? toStr(raw.address) : undefined,
  };
}

export class MaitredAdapter implements BackendAdapter {
  readonly kind = 'maitred' as const;
  private readonly http: HttpClient;
  private readonly onSessionToken?: (token: string, refreshToken?: string | null) => void;

  constructor(
    http: HttpClient,
    onSessionToken?: (token: string, refreshToken?: string | null) => void,
  ) {
    this.http = http;
    this.onSessionToken = onSessionToken;
  }

  async checkHealth(baseUrl: string): Promise<HealthCheckResult> {
    const cleanUrl = normalizeBaseUrl(baseUrl);
    const start = Date.now();
    try {
      const health = await this.http.request<RawRecord>('/health', {
        baseUrlOverride: cleanUrl,
        skipAuth: true,
        timeoutMs: 8000,
      });
      const latencyMs = Date.now() - start;
      let tenants: TenantSummary[] = [];
      try {
        const rawTenants = await this.http.request<unknown>('/api/v1/public/restaurants', {
          baseUrlOverride: cleanUrl,
          skipAuth: true,
          timeoutMs: 8000,
        });
        tenants = extractArray(rawTenants, ['restaurants', 'items', 'data']).map(extractTenantSummary);
      } catch {
        // Public tenants endpoint is optional depending on server policy.
      }
      return {
        ok: true,
        baseUrl: cleanUrl,
        adapterKind: this.kind,
        latencyMs,
        tenants,
        message: `Connected (${toStr(health?.status, 'ok')}) in ${latencyMs}ms`,
      };
    } catch (error) {
      const latencyMs = Date.now() - start;
      const message = error instanceof Error ? error.message : 'Unable to reach backend';
      return {
        ok: false,
        baseUrl: cleanUrl,
        adapterKind: this.kind,
        latencyMs,
        tenants: [],
        message,
      };
    }
  }

  async listTenants(): Promise<TenantSummary[]> {
    try {
      const raw = await this.http.request<unknown>('/api/v1/public/restaurants', { skipAuth: true });
      return extractArray(raw, ['restaurants', 'items', 'data']).map(extractTenantSummary);
    } catch {
      const raw = await this.http.request<unknown>('/api/v1/restaurants');
      return extractArray(raw, ['restaurants', 'items', 'data']).map(extractTenantSummary);
    }
  }

  private async resolveAuthResponse(raw: RawRecord): Promise<AuthSessionResponse> {
    const token = toStr(raw.access_token ?? raw.token ?? raw.jwt ?? '');
    const refreshToken = raw.refresh_token ? toStr(raw.refresh_token) : null;
    if (!token) {
      throw new ApiError(500, 'Authentication succeeded but backend did not return an access token.');
    }

    if (this.onSessionToken) {
      this.onSessionToken(token, refreshToken);
    }

    let user = normalizeUser(raw);
    if (!user.restaurantId || !user.id) {
      try {
        user = await this.getMe();
      } catch {
        // Keep parsed user if /auth/me fails during initial handshake.
      }
    }

    if (user.status === 'PENDING') {
      throw new ApiError(403, 'Your account is pending admin approval and hotel assignment.');
    }

    return { token, refreshToken, user };
  }

  async login(email: string, password: string): Promise<AuthSessionResponse> {
    const raw = await this.http.request<RawRecord>('/api/v1/auth/login', {
      method: 'POST',
      body: { email: email.trim(), password },
      skipAuth: true,
    });
    return this.resolveAuthResponse(raw);
  }

  async waiterLogin(phone: string, password: string): Promise<AuthSessionResponse> {
    const raw = await this.http.request<RawRecord>('/api/v1/auth/waiter/login', {
      method: 'POST',
      body: { phone: phone.trim(), password },
      skipAuth: true,
    });
    return this.resolveAuthResponse(raw);
  }

  async waiterRegister(payload: WaiterRegisterPayload): Promise<WaiterRegisterResponse> {
    const raw = await this.http.request<RawRecord>('/api/v1/auth/waiter/register', {
      method: 'POST',
      body: {
        name: payload.name.trim(),
        phone: payload.phone.trim(),
        password: payload.password,
        confirm_password: payload.confirmPassword,
      },
      skipAuth: true,
    });
    return {
      message: toStr(
        raw.message ?? raw.detail,
        'Registration submitted. An admin must approve your account and assign you to a hotel before login.',
      ),
      status: normalizeAccountStatus(raw.status ?? 'PENDING'),
      user: raw.user ? normalizeUser(raw) : undefined,
    };
  }

  async getMe(): Promise<StaffUser> {
    const raw = await this.http.request<RawRecord>('/api/v1/auth/me');
    return normalizeUser(raw);
  }

  async logout(): Promise<void> {
    try {
      await this.http.request('/api/v1/auth/logout', { method: 'POST' });
    } catch {
      // Token cleared client-side regardless of server logout response.
    }
  }

  async getTenantConfig(restaurantId: string): Promise<TenantConfig> {
    let raw: RawRecord = {};
    try {
      raw = await this.http.request<RawRecord>(`/api/v1/restaurants/${encodeURIComponent(restaurantId)}`);
    } catch {
      raw = await this.http.request<RawRecord>(`/api/restaurant?restaurant_id=${encodeURIComponent(restaurantId)}`);
    }

    const waRaw =
      raw.whatsapp_config && typeof raw.whatsapp_config === 'object'
        ? (raw.whatsapp_config as RawRecord)
        : null;

    return {
      id: toStr(raw.id ?? restaurantId),
      name: toStr(raw.name ?? raw.hotel_name ?? `Outlet #${restaurantId}`),
      branchName: toStr(raw.branch_name ?? raw.branch ?? ''),
      address: raw.address ? toStr(raw.address) : undefined,
      phone: raw.phone ? toStr(raw.phone) : undefined,
      currencySymbol: toStr(raw.currency_symbol ?? raw.currency ?? '₹'),
      serviceChargeRate: 0,
      packagingCharge: 0,
      whatsapp: {
        enabled: waRaw ? toBool(waRaw.enabled, true) : toBool(raw.whatsapp_enabled, true),
        templateName: waRaw?.template_name
          ? toStr(waRaw.template_name)
          : raw.whatsapp_template_name
            ? toStr(raw.whatsapp_template_name)
            : null,
        senderMetadata: waRaw
          ? {
              phoneNumberId: waRaw.phone_number_id ? toStr(waRaw.phone_number_id) : null,
              senderNumber: waRaw.sender_number ? toStr(waRaw.sender_number) : null,
              wabaId: waRaw.waba_id ? toStr(waRaw.waba_id) : null,
            }
          : null,
      },
    };
  }

  async getTables(restaurantId: string): Promise<Table[]> {
    const raw = await this.http.request<unknown>(
      `/api/v1/tables?restaurant_id=${encodeURIComponent(restaurantId)}`,
    );
    const list = extractArray(raw, ['tables', 'items', 'data']);
    return list
      .filter((t) => t.is_active === undefined || toBool(t.is_active, true))
      .map((t, idx) => {
        const sectionStr = toStr(t.section ?? t.area ?? t.floor ?? 'Main');
        const isAc = t.is_ac !== undefined ? toBool(t.is_ac, false) : sectionStr.toLowerCase().includes('ac');
        return {
          id: toStr(t.id ?? t.table_number) || `tbl_${idx}`,
          restaurantId: toStr(t.restaurant_id ?? restaurantId),
          tableNumber: toStr(t.table_number ?? t.name ?? t.id),
          capacity: toNum(t.capacity ?? 4, 4),
          section: sectionStr,
          isAc,
          status: normalizeTableStatus(t.status, t.current_order_id),
          currentOrderId:
            t.current_order_id !== null && t.current_order_id !== undefined ? toStr(t.current_order_id) : null,
          activeCustomerCount:
            t.active_customer_count !== undefined ? toNum(t.active_customer_count) : undefined,
          activeBillCount:
            t.active_bill_count !== undefined ? toNum(t.active_bill_count) : undefined,
        };
      });
  }

  async getTableCustomers(
    restaurantId: string,
    tableId: string,
    tableNumber?: string,
  ): Promise<CustomerSession[]> {
    const orders = await this.getLiveOrders(restaurantId);
    const grouped = new Map<string, CustomerSession>();

    for (const order of orders) {
      if (order.paymentStatus === 'PAID' || order.status === 'CANCELLED') continue;
      if (tableNumber && String(order.tableNumber) !== String(tableNumber)) continue;
      const sid = order.customerSessionId;
      const existing = grouped.get(sid);
      if (existing) {
        existing.orders.push(order);
        if (order.billNo && !existing.billNo) existing.billNo = order.billNo;
      } else {
        grouped.set(sid, {
          id: sid,
          restaurantId,
          tableId,
          tableNumber: order.tableNumber,
          customerPhone: order.customerPhone,
          runningBillId: order.runningBillId,
          billNo: order.billNo,
          billStatus: 'RUNNING',
          paymentStatus: 'UNPAID',
          paymentMethod: order.paymentMethod,
          receiptDeliveryStatus: null,
          receiptError: null,
          orders: [order],
          createdAt: order.createdAt,
        });
      }
    }

    return Array.from(grouped.values());
  }

  async createTableCustomer(
    restaurantId: string,
    tableId: string,
    tableNumber: string,
    phone: string,
  ): Promise<CustomerSession> {
    const ids = generateSessionIds();
    return {
      id: ids.customerSessionId,
      restaurantId,
      tableId,
      tableNumber,
      customerPhone: phone,
      runningBillId: ids.runningBillId,
      billNo: null,
      billStatus: 'RUNNING',
      paymentStatus: 'UNPAID',
      paymentMethod: null,
      receiptDeliveryStatus: null,
      receiptError: null,
      orders: [],
      createdAt: new Date().toISOString(),
    };
  }

  async getCustomerBill(restaurantId: string, customerSessionId: string): Promise<CustomerBillDetail> {
    const orders = await this.getCustomerOrders(restaurantId, customerSessionId);
    const first = orders[0];
    const items = orders
      .filter((o) => o.status !== 'CANCELLED')
      .flatMap((o) => o.items.filter((i) => i.status !== 'CANCELLED'));
    const subtotal = items.reduce((sum, i) => sum + i.price * i.quantity, 0);

    return {
      session: {
        id: customerSessionId,
        restaurantId,
        tableId: '',
        tableNumber: first?.tableNumber ?? '',
        customerPhone: first?.customerPhone ?? '',
        runningBillId: first?.runningBillId ?? `BILL-${customerSessionId}`,
        billNo: first?.billNo ?? null,
        billStatus: first?.paymentStatus === 'PAID' ? 'PAID' : 'RUNNING',
        paymentStatus: first?.paymentStatus ?? 'UNPAID',
        paymentMethod: first?.paymentMethod ?? null,
        receiptDeliveryStatus: null,
        orders,
        createdAt: first?.createdAt ?? new Date().toISOString(),
      },
      items,
      subtotal,
      taxAmount: 0,
      serviceChargeAmount: 0,
      totalAmount: subtotal,
    };
  }

  async updateCustomerPhone(
    restaurantId: string,
    customerSessionId: string,
    phone: string,
  ): Promise<CustomerSession> {
    // MaitreD hosted backend updates customer phone at receipt dispatch; preserve local session update cleanly.
    return {
      id: customerSessionId,
      restaurantId,
      tableId: '',
      tableNumber: '',
      customerPhone: phone,
      runningBillId: `BILL-${customerSessionId}`,
      billNo: null,
      billStatus: 'RUNNING',
      paymentStatus: 'UNPAID',
      paymentMethod: null,
      receiptDeliveryStatus: null,
      orders: [],
      createdAt: new Date().toISOString(),
    };
  }

  async createCustomerOrder(
    restaurantId: string,
    customerSessionId: string,
    payload: CreateOrderPayload,
  ): Promise<Order> {
    return this.createOrder(restaurantId, {
      ...payload,
      customerSessionId,
    });
  }

  async getCustomerOrders(restaurantId: string, customerSessionId: string): Promise<Order[]> {
    const orders = await this.getLiveOrders(restaurantId);
    return orders.filter((o) => o.customerSessionId === customerSessionId);
  }

  async settleCustomerSession(
    restaurantId: string,
    customerSessionId: string,
    payload: SettleOrderPayload,
  ): Promise<SettleCustomerResult> {
    const liveOrders = await this.getLiveOrders(restaurantId);
    const idSet = new Set(payload.orderIds ?? []);
    const orders = liveOrders.filter(
      (o) =>
        o.paymentStatus !== 'PAID' &&
        o.status !== 'CANCELLED' &&
        (o.customerSessionId === customerSessionId ||
          idSet.has(o.id) ||
          (o.branchOrderId && idSet.has(o.branchOrderId))),
    );
    const targetIds = orders.length > 0 ? orders.map((o) => o.id) : payload.orderIds ?? [];
    let lastBillNo: string | null = null;
    let tableFreed = false;

    for (const orderId of targetIds) {
      const matched = orders.find((o) => o.id === orderId);
      const res = await this.settleOrder(restaurantId, orderId, {
        ...payload,
        amountPaid: targetIds.length === 1 ? payload.amountPaid : (matched?.totalAmount ?? payload.amountPaid),
      });
      if (res.billNo) lastBillNo = res.billNo;
      if (res.tableFreed) tableFreed = true;
    }

    const billId = payload.runningBillId ?? orders[0]?.runningBillId ?? `BILL-${customerSessionId}`;
    return {
      session: {
        id: customerSessionId,
        restaurantId,
        tableId: '',
        tableNumber: payload.tableNumber ?? orders[0]?.tableNumber ?? '',
        customerPhone: payload.customerPhone ?? orders[0]?.customerPhone ?? '',
        runningBillId: billId,
        billNo: lastBillNo ?? orders[0]?.billNo ?? null,
        billStatus: 'CLOSED',
        paymentStatus: 'PAID',
        paymentMethod: payload.paymentMethod,
        receiptDeliveryStatus: 'PENDING',
        orders,
        createdAt: orders[0]?.createdAt ?? new Date().toISOString(),
      },
      billId,
      billNo: lastBillNo ?? orders[0]?.billNo ?? null,
      tableFreed,
      receiptDeliveryStatus: 'PENDING',
    };
  }

  async sendBillReceipt(
    restaurantId: string,
    _billId: string,
    payload: SendReceiptPayload,
  ): Promise<SendReceiptResult> {
    return this.sendReceipt(restaurantId, payload);
  }

  async getBillReceiptStatus(
    _restaurantId: string,
    billId: string,
  ): Promise<{ billId: string; status: ReceiptDeliveryStatus; error?: string | null }> {
    return { billId, status: 'SENT', error: null };
  }

  async getCategories(restaurantId: string): Promise<Category[]> {
    const raw = await this.http.request<unknown>(
      `/api/v1/menu/categories?restaurant_id=${encodeURIComponent(restaurantId)}`,
    );
    const list = extractArray(raw, ['categories', 'items', 'data']);
    return list.map((c, index) => ({
      id: toStr(c.id) || `cat_${index + 1}`,
      restaurantId: toStr(c.restaurant_id ?? restaurantId),
      name: toStr(c.name ?? 'Category').trim(),
      sortOrder: toNum(c.sort_order ?? c.sortOrder ?? index, index),
    }));
  }

  async getMenuItems(restaurantId: string): Promise<MenuItem[]> {
    const raw = await this.http.request<unknown>(
      `/api/v1/menu/items?restaurant_id=${encodeURIComponent(restaurantId)}`,
    );
    const list = extractArray(raw, ['menu_items', 'items', 'data']);
    return list.map((item, index) => {
      const foodType = toStr(item.food_type ?? item.diet_type ?? 'VEG').toUpperCase();
      const isVeg =
        item.is_veg !== undefined
          ? toBool(item.is_veg, true)
          : !foodType.includes('NON');
      return {
        id: toStr(item.id) || `item_${index + 1}`,
        restaurantId: toStr(item.restaurant_id ?? restaurantId),
        code: toStr(item.item_code ?? item.code ?? item.id),
        name: toStr(item.name ?? 'Item'),
        description: item.description ? toStr(item.description) : undefined,
        categoryId: toStr(item.category_id ?? ''),
        category: toStr(item.category_name ?? item.category ?? ''),
        price: toNum(item.price ?? 0),
        isVeg,
        acType: item.ac_type ? toStr(item.ac_type) : undefined,
        imageUrl: item.image_url ? toStr(item.image_url) : null,
        isAvailable: item.is_available === undefined ? true : toBool(item.is_available, true),
      };
    });
  }

  async getLiveOrders(restaurantId: string): Promise<Order[]> {
    const raw = await this.http.request<unknown>(
      `/api/v1/orders/live?restaurant_id=${encodeURIComponent(restaurantId)}`,
    );
    const list = extractArray(raw, ['orders', 'live_orders', 'items', 'data']);
    return list.map((o) => normalizeOrder(o, restaurantId));
  }

  async getOrderById(restaurantId: string, orderId: string): Promise<Order> {
    const raw = await this.http.request<RawRecord>(`/api/v1/orders/${encodeURIComponent(orderId)}`);
    return normalizeOrder(raw, restaurantId);
  }

  async createOrder(restaurantId: string, payload: CreateOrderPayload): Promise<Order> {
    const numericRid = Number(restaurantId);
    const ridValue = Number.isFinite(numericRid) && restaurantId.trim() !== '' ? numericRid : restaurantId;
    const rawKey = payload.idempotencyKey ?? `pos_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    const taggedKey = `cs:${payload.customerSessionId}|rb:${payload.runningBillId}|${rawKey}`;

    const cartItems = payload.items.map((item) => {
      const numericId = Number(item.menuItemId);
      return {
        id: Number.isFinite(numericId) ? numericId : item.menuItemId,
        quantity: item.quantity,
        price: item.price,
      };
    });

    const raw = await this.http.request<RawRecord>(
      `/api/v1/orders?restaurant_id=${encodeURIComponent(restaurantId)}`,
      {
        method: 'POST',
        headers: {
          'Idempotency-Key': rawKey,
          'X-Original-Timestamp': new Date().toISOString(),
        },
        body: {
          restaurant_id: ridValue,
          table_number: payload.tableNumber || 'takeaway',
          order_type: payload.orderType,
          order_source: 'CASHIER_MOBILE',
          is_ac: payload.isAc,
          payment_method: payload.paymentMethod ?? 'Cash',
          payment_status: 'UNPAID',
          customer_phone: payload.customerPhone || null,
          customer_name: payload.customerName || null,
          customer_session_id: payload.customerSessionId,
          running_bill_id: payload.runningBillId,
          session_uid: payload.customerSessionId,
          items: cartItems,
          cart: cartItems,
          gst_amount: 0,
          gst: 0,
          service_charge: 0,
          discount_amount: payload.discountAmount ?? 0,
          total_amount: payload.subtotal,
          client_order_id: taggedKey,
          idempotency_key: rawKey,
          timestamp: new Date().toISOString(),
        },
      },
    );

    const normalized = normalizeOrder(raw, restaurantId);
    const orderId = normalized.id || `KOT-${Date.now()}`;
    const fallbackItems: OrderItem[] = payload.items.map((item, idx) => ({
      id: `${orderId}_item_${idx}`,
      orderId,
      menuItemId: item.menuItemId,
      code: item.code,
      name: item.name,
      price: item.price,
      quantity: item.quantity,
      status: 'ACTIVE',
    }));

    return {
      ...normalized,
      id: orderId,
      branchOrderId: normalized.branchOrderId || orderId,
      tableNumber: payload.tableNumber || normalized.tableNumber,
      customerPhone: payload.customerPhone || normalized.customerPhone,
      customerSessionId: payload.customerSessionId,
      runningBillId: payload.runningBillId,
      paymentStatus: 'UNPAID',
      items: normalized.items.length > 0 ? normalized.items : fallbackItems,
      subtotal: payload.subtotal,
      taxAmount: 0,
      serviceChargeAmount: 0,
      totalAmount: payload.subtotal,
    };
  }

  async cancelOrder(restaurantId: string, orderId: string, reason: string, phone?: string): Promise<void> {
    await this.http.request(
      `/api/v1/orders/${encodeURIComponent(orderId)}/cancel?restaurant_id=${encodeURIComponent(restaurantId)}`,
      {
        method: 'POST',
        body: {
          reason: reason || 'Customer requested cancellation',
          phone: phone || null,
        },
      },
    );
  }

  async cancelOrderItem(
    restaurantId: string,
    orderId: string,
    itemId: string,
    reason: string,
  ): Promise<void> {
    await this.http.request(
      `/api/v1/orders/${encodeURIComponent(orderId)}/items/${encodeURIComponent(itemId)}/cancel?restaurant_id=${encodeURIComponent(restaurantId)}`,
      {
        method: 'POST',
        body: {
          reason: reason || 'Customer requested cancellation',
        },
      },
    );
  }

  async settleOrder(
    restaurantId: string,
    orderId: string,
    payload: SettleOrderPayload,
  ): Promise<SettleOrderResult> {
    let raw: RawRecord;
    try {
      raw = await this.http.request<RawRecord>(`/api/orders/${encodeURIComponent(orderId)}/settle-payment`, {
        method: 'POST',
        body: {
          payment_method: payload.paymentMethod,
          amount_paid: payload.amountPaid,
          payment_id: payload.paymentId ?? null,
        },
      });
    } catch (error) {
      if (error instanceof ApiError && (error.status === 404 || error.status === 405)) {
        raw = await this.http.request<RawRecord>(
          `/api/v1/orders/${encodeURIComponent(orderId)}/payment-status`,
          {
            method: 'PATCH',
            body: {
              payment_status: 'PAID',
              payment_method: payload.paymentMethod,
              amount_paid: payload.amountPaid,
            },
          },
        );
      } else {
        throw error;
      }
    }

    const order = raw.order && typeof raw.order === 'object'
      ? normalizeOrder(raw.order as RawRecord, restaurantId)
      : normalizeOrder(
          {
            ...raw,
            id: raw.id ?? orderId,
            payment_status: 'PAID',
            payment_method: payload.paymentMethod,
          },
          restaurantId,
        );

    return {
      order,
      billNo: order.billNo ?? (raw.bill_no ? toStr(raw.bill_no) : null),
      tableFreed: toBool(raw.table_freed ?? raw.tableFreed, false),
    };
  }

  async sendReceipt(restaurantId: string, payload: SendReceiptPayload): Promise<SendReceiptResult> {
    const numericRid = Number(restaurantId);
    const ridValue = Number.isFinite(numericRid) && restaurantId.trim() !== '' ? numericRid : restaurantId;

    const raw = await this.http.request<RawRecord>('/api/v1/whatsapp/send-bill-bundle', {
      method: 'POST',
      headers: payload.idempotencyKey ? { 'Idempotency-Key': payload.idempotencyKey } : undefined,
      body: {
        phone: payload.phone,
        bill_number: payload.billNo ?? payload.billId ?? payload.orderId,
        restaurant_id: ridValue,
        bill: {
          restaurant_name: payload.tenant.name,
          branch_name: payload.tenant.branchName,
          currency_symbol: payload.tenant.currencySymbol,
          order_id: payload.orderId,
          bill_id: payload.billId ?? null,
          bill_no: payload.billNo ?? payload.orderId,
          customer_session_id: payload.customerSessionId ?? null,
          table_number: payload.tableNumber ?? '',
          customer_phone: payload.phone,
          payment_method: payload.paymentMethod ?? '',
          subtotal: payload.subtotal,
          tax_amount: 0,
          service_charge_amount: 0,
          total_amount: payload.subtotal,
          items: payload.items,
        },
      },
    });

    return {
      sent: true,
      status: 'SENT',
      channel: 'backend_whatsapp',
      message: toStr(raw?.message ?? raw?.detail, 'Digital receipt sent via backend WhatsApp API.'),
    };
  }
}
