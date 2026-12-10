export type StaffRole = 'WAITER' | 'CASHIER' | 'ADMIN' | 'MANAGER';
export type AccountStatus = 'PENDING' | 'ACTIVE' | 'INACTIVE';

export type TableStatus = 'VACANT' | 'OCCUPIED' | 'RESERVED';
export type OrderType = 'DINE_IN' | 'TAKEAWAY';
export type OrderStatus = 'PENDING' | 'PREPARING' | 'READY' | 'SERVED' | 'CANCELLED';
export type PaymentStatus = 'UNPAID' | 'PAID';
export type BillStatus = 'RUNNING' | 'PAID' | 'CLOSED';
export type ReceiptDeliveryStatus = 'PENDING' | 'SENT' | 'DELIVERED' | 'FAILED';
export type PaymentMethod = 'Cash' | 'UPI' | 'Card';
export type OrderItemStatus = 'ACTIVE' | 'CANCELLED';

export type AdapterKind = 'maitred' | 'generic';

export interface WhatsAppConfig {
  enabled: boolean;
  templateName: string | null;
  senderMetadata: {
    phoneNumberId?: string | null;
    senderNumber?: string | null;
    wabaId?: string | null;
  } | null;
}

export interface TenantConfig {
  id: string;
  name: string;
  branchName: string;
  address?: string;
  phone?: string;
  currencySymbol: string;
  serviceChargeRate: number;
  packagingCharge: number;
  whatsapp: WhatsAppConfig;
}

export interface TenantSummary {
  id: string;
  name: string;
  branchName?: string;
  address?: string;
}

export interface StaffUser {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  role: StaffRole;
  status: AccountStatus;
  restaurantId: string;
  restaurantName: string;
}

export interface Category {
  id: string;
  restaurantId: string;
  name: string;
  sortOrder: number;
}

export interface MenuItem {
  id: string;
  restaurantId: string;
  code: string;
  name: string;
  description?: string;
  categoryId: string;
  category: string;
  price: number;
  isVeg: boolean;
  acType?: string;
  imageUrl?: string | null;
  isAvailable: boolean;
}

export interface Table {
  id: string;
  restaurantId: string;
  tableNumber: string;
  capacity: number;
  section: string;
  isAc: boolean;
  status: TableStatus;
  currentOrderId: string | null;
  activeCustomerCount?: number;
  activeBillCount?: number;
}

export interface OrderItem {
  id: string;
  orderId: string;
  menuItemId: string;
  code?: string;
  name: string;
  price: number;
  quantity: number;
  status: OrderItemStatus;
}

export interface Order {
  id: string;
  branchOrderId: string;
  billNo: string | null;
  restaurantId: string;
  tableNumber: string;
  customerSessionId: string;
  runningBillId: string;
  customerPhone: string;
  customerName?: string;
  sessionId?: string | null;
  kotRound?: number;
  orderType: OrderType;
  orderSource: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  paymentMethod: PaymentMethod | string | null;
  isAc: boolean;
  subtotal: number;
  taxAmount: number;
  serviceChargeAmount: number;
  discountAmount: number;
  totalAmount: number;
  items: OrderItem[];
  createdAt: string;
}

export interface CustomerSession {
  id: string;
  restaurantId: string;
  tableId: string;
  tableNumber: string;
  customerPhone: string;
  runningBillId: string;
  billNo: string | null;
  billStatus: BillStatus;
  paymentStatus: PaymentStatus;
  paymentMethod: PaymentMethod | string | null;
  receiptDeliveryStatus: ReceiptDeliveryStatus | null;
  receiptError?: string | null;
  orders: Order[];
  createdAt: string;
}

export interface CustomerBillDetail {
  session: CustomerSession;
  items: OrderItem[];
  subtotal: number;
  taxAmount: number;
  serviceChargeAmount: number;
  totalAmount: number;
}

export interface AuthSessionResponse {
  token: string;
  refreshToken?: string | null;
  user: StaffUser;
}

export interface WaiterRegisterPayload {
  name: string;
  phone: string;
  password: string;
  confirmPassword: string;
}

export interface WaiterRegisterResponse {
  message: string;
  status: AccountStatus;
  user?: Partial<StaffUser>;
}

export interface CreateOrderItemInput {
  menuItemId: string;
  name: string;
  price: number;
  quantity: number;
  code?: string;
}

export interface CreateOrderPayload {
  tableNumber: string;
  customerSessionId: string;
  runningBillId: string;
  customerPhone?: string;
  customerName?: string;
  orderType: OrderType;
  isAc: boolean;
  paymentMethod?: PaymentMethod;
  items: CreateOrderItemInput[];
  subtotal: number;
  serviceChargeAmount: number;
  discountAmount?: number;
  totalAmount: number;
  idempotencyKey?: string;
}

export interface SettleOrderPayload {
  paymentMethod: PaymentMethod;
  amountPaid: number;
  paymentId?: string;
  customerPhone?: string;
  tableNumber?: string;
  customerSessionId?: string;
  runningBillId?: string;
  orderIds?: string[];
}

export interface SettleOrderResult {
  order: Order;
  billNo: string | null;
  tableFreed: boolean;
}

export interface SettleCustomerResult {
  session: CustomerSession;
  billId: string;
  billNo: string | null;
  tableFreed: boolean;
  receiptDeliveryStatus: ReceiptDeliveryStatus;
  receiptError?: string | null;
}

export interface SendReceiptPayload {
  orderId: string;
  billId?: string;
  billNo?: string | null;
  customerSessionId?: string;
  phone: string;
  customerName?: string;
  tableNumber?: string;
  items: {
    name: string;
    quantity: number;
    price: number;
    amount: number;
  }[];
  subtotal: number;
  serviceChargeAmount: number;
  totalAmount: number;
  paymentMethod?: string | null;
  idempotencyKey?: string;
  tenant: TenantConfig;
}

export interface SendReceiptResult {
  sent: boolean;
  status: ReceiptDeliveryStatus;
  channel: 'backend_whatsapp' | 'backend_api' | 'direct_whatsapp';
  message: string;
}

export interface HealthCheckResult {
  ok: boolean;
  baseUrl: string;
  adapterKind: AdapterKind;
  latencyMs: number;
  tenants: TenantSummary[];
  message: string;
}

export interface ServerPreset {
  id: string;
  label: string;
  url: string;
  adapterKind: AdapterKind;
  description: string;
}

export interface ServerConfig {
  baseUrl: string;
  adapterKind: AdapterKind;
}

export interface BackendAdapter {
  readonly kind: AdapterKind;
  checkHealth(baseUrl: string): Promise<HealthCheckResult>;
  listTenants(): Promise<TenantSummary[]>;
  login(email: string, password: string): Promise<AuthSessionResponse>;
  waiterLogin(phone: string, password: string): Promise<AuthSessionResponse>;
  waiterRegister(payload: WaiterRegisterPayload): Promise<WaiterRegisterResponse>;
  getMe(): Promise<StaffUser>;
  logout(): Promise<void>;
  getTenantConfig(restaurantId: string): Promise<TenantConfig>;
  getTables(restaurantId: string): Promise<Table[]>;
  getTableCustomers(restaurantId: string, tableId: string, tableNumber?: string): Promise<CustomerSession[]>;
  createTableCustomer(
    restaurantId: string,
    tableId: string,
    tableNumber: string,
    phone: string,
  ): Promise<CustomerSession>;
  getCustomerBill(restaurantId: string, customerSessionId: string): Promise<CustomerBillDetail>;
  updateCustomerPhone(restaurantId: string, customerSessionId: string, phone: string): Promise<CustomerSession>;
  createCustomerOrder(
    restaurantId: string,
    customerSessionId: string,
    payload: CreateOrderPayload,
  ): Promise<Order>;
  getCustomerOrders(restaurantId: string, customerSessionId: string): Promise<Order[]>;
  settleCustomerSession(
    restaurantId: string,
    customerSessionId: string,
    payload: SettleOrderPayload,
  ): Promise<SettleCustomerResult>;
  sendBillReceipt(restaurantId: string, billId: string, payload: SendReceiptPayload): Promise<SendReceiptResult>;
  getBillReceiptStatus(
    restaurantId: string,
    billId: string,
  ): Promise<{ billId: string; status: ReceiptDeliveryStatus; error?: string | null }>;
  getCategories(restaurantId: string): Promise<Category[]>;
  getMenuItems(restaurantId: string): Promise<MenuItem[]>;
  getLiveOrders(restaurantId: string): Promise<Order[]>;
  getOrderById(restaurantId: string, orderId: string): Promise<Order>;
  createOrder(restaurantId: string, payload: CreateOrderPayload): Promise<Order>;
  cancelOrder(restaurantId: string, orderId: string, reason: string, phone?: string): Promise<void>;
  cancelOrderItem(restaurantId: string, orderId: string, itemId: string, reason: string): Promise<void>;
  settleOrder(restaurantId: string, orderId: string, payload: SettleOrderPayload): Promise<SettleOrderResult>;
  sendReceipt(restaurantId: string, payload: SendReceiptPayload): Promise<SendReceiptResult>;
}
