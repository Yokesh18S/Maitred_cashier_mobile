import { ApiError, HttpClient, normalizeBaseUrl } from './httpClient';
import type {
  AuthSessionResponse,
  BackendAdapter,
  Category,
  CreateOrderPayload,
  CustomerBillDetail,
  CustomerSession,
  HealthCheckResult,
  MenuItem,
  Order,
  ReceiptDeliveryStatus,
  SendReceiptPayload,
  SendReceiptResult,
  SettleCustomerResult,
  SettleOrderPayload,
  SettleOrderResult,
  StaffUser,
  Table,
  TenantConfig,
  TenantSummary,
  WaiterRegisterPayload,
  WaiterRegisterResponse,
} from './types';

type RawRecord = Record<string, unknown>;

/**
 * Generic REST adapter implementing the multi-tenant & multi-customer-session POS contract.
 * Compatible with backend-reference/server.py or any Node/NestJS/FastAPI/Django/Go backend
 * implementing the customer-session and tax-free billing endpoints.
 */
export class GenericRestAdapter implements BackendAdapter {
  readonly kind = 'generic' as const;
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
      await this.http.request('/health', { baseUrlOverride: cleanUrl, skipAuth: true, timeoutMs: 8000 });
      const latencyMs = Date.now() - start;
      let tenants: TenantSummary[] = [];
      try {
        const res = await this.http.request<TenantSummary[]>('/tenants', {
          baseUrlOverride: cleanUrl,
          skipAuth: true,
          timeoutMs: 8000,
        });
        if (Array.isArray(res)) tenants = res;
      } catch {
        // /tenants may require authentication on some deployments.
      }
      return {
        ok: true,
        baseUrl: cleanUrl,
        adapterKind: this.kind,
        latencyMs,
        tenants,
        message: `Connected in ${latencyMs}ms`,
      };
    } catch (error) {
      return {
        ok: false,
        baseUrl: cleanUrl,
        adapterKind: this.kind,
        latencyMs: Date.now() - start,
        tenants: [],
        message: error instanceof Error ? error.message : 'Unable to reach server',
      };
    }
  }

  async listTenants(): Promise<TenantSummary[]> {
    const res = await this.http.request<TenantSummary[]>('/tenants', { skipAuth: true });
    return Array.isArray(res) ? res : [];
  }

  async login(email: string, password: string): Promise<AuthSessionResponse> {
    const res = await this.http.request<AuthSessionResponse>('/auth/login', {
      method: 'POST',
      body: { email: email.trim(), password },
      skipAuth: true,
    });
    if (this.onSessionToken && res.token) {
      this.onSessionToken(res.token, res.refreshToken ?? null);
    }
    return res;
  }

  async waiterLogin(phone: string, password: string): Promise<AuthSessionResponse> {
    const res = await this.http.request<AuthSessionResponse>('/auth/waiter/login', {
      method: 'POST',
      body: { phone: phone.trim(), password },
      skipAuth: true,
    });
    if (res.user?.status === 'PENDING') {
      throw new ApiError(403, 'Account pending admin approval.');
    }
    if (this.onSessionToken && res.token) {
      this.onSessionToken(res.token, res.refreshToken ?? null);
    }
    return res;
  }

  async waiterRegister(payload: WaiterRegisterPayload): Promise<WaiterRegisterResponse> {
    return this.http.request<WaiterRegisterResponse>('/auth/waiter/register', {
      method: 'POST',
      body: {
        name: payload.name.trim(),
        phone: payload.phone.trim(),
        password: payload.password,
        confirm_password: payload.confirmPassword,
      },
      skipAuth: true,
    });
  }

  async getMe(): Promise<StaffUser> {
    return this.http.request<StaffUser>('/auth/me');
  }

  async logout(): Promise<void> {
    // Stateless JWT logout.
  }

  async getTenantConfig(restaurantId: string): Promise<TenantConfig> {
    return this.http.request<TenantConfig>(`/tenants/${encodeURIComponent(restaurantId)}/config`);
  }

  async getTables(restaurantId: string): Promise<Table[]> {
    return this.http.request<Table[]>(`/tenants/${encodeURIComponent(restaurantId)}/tables`);
  }

  async getTableCustomers(
    _restaurantId: string,
    tableId: string,
  ): Promise<CustomerSession[]> {
    return this.http.request<CustomerSession[]>(
      `/tables/${encodeURIComponent(tableId)}/customers`,
    );
  }

  async createTableCustomer(
    _restaurantId: string,
    tableId: string,
    _tableNumber: string,
    phone: string,
  ): Promise<CustomerSession> {
    return this.http.request<CustomerSession>(
      `/tables/${encodeURIComponent(tableId)}/customers`,
      {
        method: 'POST',
        body: { phone },
      },
    );
  }

  async getCustomerBill(_restaurantId: string, customerSessionId: string): Promise<CustomerBillDetail> {
    return this.http.request<CustomerBillDetail>(
      `/customers/${encodeURIComponent(customerSessionId)}/bill`,
    );
  }

  async updateCustomerPhone(
    _restaurantId: string,
    customerSessionId: string,
    phone: string,
  ): Promise<CustomerSession> {
    return this.http.request<CustomerSession>(
      `/customers/${encodeURIComponent(customerSessionId)}/phone`,
      {
        method: 'PATCH',
        body: { phone },
      },
    );
  }

  async createCustomerOrder(
    _restaurantId: string,
    customerSessionId: string,
    payload: CreateOrderPayload,
  ): Promise<Order> {
    return this.http.request<Order>(
      `/customers/${encodeURIComponent(customerSessionId)}/orders`,
      {
        method: 'POST',
        headers: payload.idempotencyKey ? { 'Idempotency-Key': payload.idempotencyKey } : undefined,
        body: {
          running_bill_id: payload.runningBillId,
          order_type: payload.orderType,
          is_ac: payload.isAc,
          items: payload.items,
          subtotal: payload.subtotal,
          tax_amount: 0,
          service_charge_amount: 0,
          total_amount: payload.subtotal,
          idempotency_key: payload.idempotencyKey,
        },
      },
    );
  }

  async getCustomerOrders(_restaurantId: string, customerSessionId: string): Promise<Order[]> {
    return this.http.request<Order[]>(
      `/customers/${encodeURIComponent(customerSessionId)}/orders`,
    );
  }

  async settleCustomerSession(
    _restaurantId: string,
    customerSessionId: string,
    payload: SettleOrderPayload,
  ): Promise<SettleCustomerResult> {
    return this.http.request<SettleCustomerResult>(
      `/customers/${encodeURIComponent(customerSessionId)}/settle`,
      {
        method: 'POST',
        body: {
          payment_method: payload.paymentMethod,
          amount_paid: payload.amountPaid,
          payment_id: payload.paymentId ?? null,
        },
      },
    );
  }

  async sendBillReceipt(
    _restaurantId: string,
    billId: string,
    payload: SendReceiptPayload,
  ): Promise<SendReceiptResult> {
    const res = await this.http.request<RawRecord>(`/bills/${encodeURIComponent(billId)}/send-receipt`, {
      method: 'POST',
      headers: payload.idempotencyKey ? { 'Idempotency-Key': payload.idempotencyKey } : undefined,
      body: {
        phone: payload.phone,
        idempotency_key: payload.idempotencyKey,
      },
    });
    const status = (typeof res?.status === 'string' ? res.status : 'SENT') as ReceiptDeliveryStatus;
    return {
      sent: status === 'SENT' || status === 'DELIVERED',
      status,
      channel: 'backend_whatsapp',
      message: typeof res?.message === 'string' ? res.message : 'Receipt dispatched.',
    };
  }

  async getBillReceiptStatus(
    _restaurantId: string,
    billId: string,
  ): Promise<{ billId: string; status: ReceiptDeliveryStatus; error?: string | null }> {
    return this.http.request<{ billId: string; status: ReceiptDeliveryStatus; error?: string | null }>(
      `/bills/${encodeURIComponent(billId)}/receipt-status`,
    );
  }

  async getCategories(restaurantId: string): Promise<Category[]> {
    return this.http.request<Category[]>(`/tenants/${encodeURIComponent(restaurantId)}/categories`);
  }

  async getMenuItems(restaurantId: string): Promise<MenuItem[]> {
    return this.http.request<MenuItem[]>(`/tenants/${encodeURIComponent(restaurantId)}/menu-items`);
  }

  async getLiveOrders(restaurantId: string): Promise<Order[]> {
    return this.http.request<Order[]>(`/tenants/${encodeURIComponent(restaurantId)}/orders/live`);
  }

  async getOrderById(_restaurantId: string, orderId: string): Promise<Order> {
    return this.http.request<Order>(`/orders/${encodeURIComponent(orderId)}`);
  }

  async createOrder(restaurantId: string, payload: CreateOrderPayload): Promise<Order> {
    return this.http.request<Order>(`/tenants/${encodeURIComponent(restaurantId)}/orders`, {
      method: 'POST',
      headers: payload.idempotencyKey ? { 'Idempotency-Key': payload.idempotencyKey } : undefined,
      body: {
        table_number: payload.tableNumber,
        customer_session_id: payload.customerSessionId,
        running_bill_id: payload.runningBillId,
        customer_phone: payload.customerPhone || null,
        customer_name: payload.customerName || null,
        order_type: payload.orderType,
        is_ac: payload.isAc,
        payment_method: payload.paymentMethod ?? null,
        items: payload.items,
        subtotal: payload.subtotal,
        tax_amount: 0,
        service_charge_amount: 0,
        total_amount: payload.subtotal,
      },
    });
  }

  async cancelOrder(_restaurantId: string, orderId: string, reason: string, phone?: string): Promise<void> {
    await this.http.request(`/orders/${encodeURIComponent(orderId)}/cancel`, {
      method: 'POST',
      body: { reason, phone },
    });
  }

  async cancelOrderItem(
    _restaurantId: string,
    orderId: string,
    itemId: string,
    reason: string,
  ): Promise<void> {
    await this.http.request(
      `/orders/${encodeURIComponent(orderId)}/items/${encodeURIComponent(itemId)}/cancel`,
      {
        method: 'POST',
        body: { reason },
      },
    );
  }

  async settleOrder(
    _restaurantId: string,
    orderId: string,
    payload: SettleOrderPayload,
  ): Promise<SettleOrderResult> {
    return this.http.request<SettleOrderResult>(`/orders/${encodeURIComponent(orderId)}/settle`, {
      method: 'POST',
      body: {
        payment_method: payload.paymentMethod,
        amount_paid: payload.amountPaid,
        payment_id: payload.paymentId ?? null,
      },
    });
  }

  async sendReceipt(_restaurantId: string, payload: SendReceiptPayload): Promise<SendReceiptResult> {
    const res = await this.http.request<RawRecord>(
      `/orders/${encodeURIComponent(payload.orderId)}/send-receipt`,
      {
        method: 'POST',
        headers: payload.idempotencyKey ? { 'Idempotency-Key': payload.idempotencyKey } : undefined,
        body: {
          phone: payload.phone,
          bill_id: payload.billId,
          bill_no: payload.billNo,
          customer_session_id: payload.customerSessionId,
          table_number: payload.tableNumber,
          items: payload.items,
          total_amount: payload.subtotal,
        },
      },
    );
    const status = (typeof res?.status === 'string' ? res.status : 'SENT') as ReceiptDeliveryStatus;
    return {
      sent: status === 'SENT' || status === 'DELIVERED',
      status,
      channel: 'backend_api',
      message: typeof res?.message === 'string' ? res.message : 'Receipt dispatched by backend.',
    };
  }
}
