import { Linking, Platform } from 'react-native';
import { getAdapter } from './api';
import type { SendReceiptPayload, SendReceiptResult } from './api/types';
import { formatCurrency } from '../theme';

/**
 * Formats a clean 10+ digit phone number with country fallback (defaulting 10-digit Indian numbers to 91
 * if no country code is prefixed).
 */
export function normalizeWhatsAppPhone(rawPhone: string): string {
  const digits = rawPhone.replace(/\D/g, '');
  if (digits.length === 10) {
    return `91${digits}`;
  }
  return digits;
}

/**
 * Builds a strictly tax-free itemized plain-text receipt driven by tenant configuration.
 * Contains zero tax or service charge lines.
 */
export function formatTextReceipt(payload: SendReceiptPayload): string {
  const { tenant } = payload;
  const cur = tenant.currencySymbol || '₹';
  const header = tenant.branchName ? `${tenant.name} (${tenant.branchName})` : tenant.name;
  const lines: string[] = [
    `*${header}*`,
    tenant.address ? tenant.address : '',
    '--------------------------------',
    `Bill No: ${payload.billNo ?? payload.billId ?? payload.orderId}`,
    `Date: ${new Date().toLocaleString()}`,
    payload.tableNumber ? `Table: ${payload.tableNumber}` : 'Takeaway',
    `Mobile: ${payload.phone}`,
    '--------------------------------',
  ].filter(Boolean);

  for (const item of payload.items) {
    lines.push(
      `${item.name} (${formatCurrency(item.price, cur)} x${item.quantity}) = ${formatCurrency(item.amount, cur)}`,
    );
  }

  lines.push('--------------------------------');
  lines.push(`*Total Payable: ${formatCurrency(payload.totalAmount, cur)}*`);
  if (payload.paymentMethod) {
    lines.push(`Paid via: ${payload.paymentMethod}`);
  }
  lines.push('Thank you for dining with us!');

  return lines.join('\n');
}

/**
 * Opens the native WhatsApp app or wa.me web link with a pre-filled itemized text receipt.
 */
export async function openDirectWhatsAppReceipt(payload: SendReceiptPayload): Promise<SendReceiptResult> {
  const cleanPhone = normalizeWhatsAppPhone(payload.phone);
  if (!cleanPhone) {
    throw new Error('A valid customer phone number is required to send a WhatsApp receipt.');
  }

  const text = encodeURIComponent(formatTextReceipt(payload));
  const nativeUrl = `whatsapp://send?phone=${cleanPhone}&text=${text}`;
  const webUrl = `https://wa.me/${cleanPhone}?text=${text}`;

  if (Platform.OS !== 'web') {
    const canOpenNative = await Linking.canOpenURL(nativeUrl);
    if (canOpenNative) {
      await Linking.openURL(nativeUrl);
      return {
        sent: true,
        status: 'SENT',
        channel: 'direct_whatsapp',
        message: 'Opened WhatsApp with formatted bill.',
      };
    }
  }

  await Linking.openURL(webUrl);
  return {
    sent: true,
    status: 'SENT',
    channel: 'direct_whatsapp',
    message: 'Opened WhatsApp Web with formatted bill.',
  };
}

/**
 * Dispatches digital receipt via backend WhatsApp Cloud API endpoint first (with idempotency key),
 * falling back to direct WhatsApp app launch only when explicitly allowed.
 * Never alters payment status on failure.
 */
export async function dispatchReceipt(
  restaurantId: string,
  payload: SendReceiptPayload,
  allowDirectFallback = false,
): Promise<SendReceiptResult> {
  const adapter = getAdapter();
  const idempotencyKey =
    payload.idempotencyKey ?? `wa_${payload.billId ?? payload.orderId}_${payload.phone}`;

  if (payload.tenant.whatsapp.enabled) {
    try {
      if (payload.billId) {
        return await adapter.sendBillReceipt(restaurantId, payload.billId, {
          ...payload,
          idempotencyKey,
        });
      }
      return await adapter.sendReceipt(restaurantId, {
        ...payload,
        idempotencyKey,
      });
    } catch (error) {
      if (!allowDirectFallback) {
        return {
          sent: false,
          status: 'FAILED',
          channel: 'backend_whatsapp',
          message:
            error instanceof Error ? error.message : 'Backend WhatsApp receipt delivery failed.',
        };
      }
    }
  }

  if (allowDirectFallback) {
    return openDirectWhatsAppReceipt(payload);
  }

  return {
    sent: false,
    status: 'FAILED',
    channel: 'backend_whatsapp',
    message: 'WhatsApp receipt dispatch is disabled or failed.',
  };
}
