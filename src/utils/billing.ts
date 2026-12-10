import type { Order, OrderStatus } from '../services/api/types';

export interface CartItem {
  menuItemId: string;
  code: string;
  name: string;
  price: number;
  quantity: number;
  isVeg: boolean;
}

export interface CustomerTableEntry {
  customerSessionId: string;
  runningBillId: string;
  billNo: string | null;
  tableId: string;
  tableNumber: string;
  customerPhone: string;
  cartItems: CartItem[];
  orderIds?: string[];
  placedOrders?: Order[];
  createdAt: string;
}

export interface TotalsBreakdown {
  subtotal: number;
  taxAmount: number;
  serviceChargeAmount: number;
  totalAmount: number;
}

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Strictly tax-free and service-charge-free calculation:
 * final_total = SUM(item_price * quantity).
 */
export function calculateTotals(subtotal: number): TotalsBreakdown {
  const safeSubtotal = roundMoney(Math.max(0, subtotal));
  return {
    subtotal: safeSubtotal,
    taxAmount: 0,
    serviceChargeAmount: 0,
    totalAmount: safeSubtotal,
  };
}

export function computeOrderActiveTotals(order: Order): TotalsBreakdown {
  if (order.status === 'CANCELLED') {
    return {
      subtotal: 0,
      taxAmount: 0,
      serviceChargeAmount: 0,
      totalAmount: 0,
    };
  }
  const activeItems = order.items.filter((i) => i.status !== 'CANCELLED');
  if (activeItems.length === 0) {
    return calculateTotals(order.subtotal);
  }
  const itemsSubtotal = activeItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
  return calculateTotals(itemsSubtotal);
}

const STATUS_PRIORITY: Record<OrderStatus, number> = {
  READY: 5,
  PREPARING: 4,
  PENDING: 3,
  SERVED: 2,
  CANCELLED: 1,
};

export function pickDominantKdsStatus(orders: Order[]): OrderStatus | null {
  const active = orders.filter((o) => o.status !== 'CANCELLED');
  if (active.length === 0) return null;
  let best = active[0].status;
  for (const o of active) {
    if (STATUS_PRIORITY[o.status] > STATUS_PRIORITY[best]) {
      best = o.status;
    }
  }
  return best;
}

export function normalizePhoneDigits(raw: string): string {
  return raw.replace(/\D/g, '');
}

export function isValidTenDigitPhone(raw: string): boolean {
  return /^\d{10}$/.test(normalizePhoneDigits(raw));
}

export function generateSessionIds(): { customerSessionId: string; runningBillId: string } {
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  const ts = Date.now().toString(36).toUpperCase();
  return {
    customerSessionId: `CS-${ts}-${rand}`,
    runningBillId: `BILL-${ts}-${rand}`,
  };
}
