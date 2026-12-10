import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import type { AdapterKind, ServerConfig, StaffUser } from './api/types';

const KEYS = {
  AUTH_TOKEN: 'maitred_pos_auth_token',
  REFRESH_TOKEN: 'maitred_pos_refresh_token',
  USER_PROFILE: 'maitred_pos_user_profile',
  SERVER_CONFIG: 'maitred_pos_server_config',
} as const;

const memoryFallback = new Map<string, string>();

async function setItem(key: string, value: string): Promise<void> {
  if (Platform.OS === 'web') {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(key, value);
        return;
      }
    } catch {
      // Fall back to in-memory map if localStorage is blocked.
    }
    memoryFallback.set(key, value);
    return;
  }

  try {
    await SecureStore.setItemAsync(key, value);
  } catch {
    memoryFallback.set(key, value);
  }
}

async function getItem(key: string): Promise<string | null> {
  if (Platform.OS === 'web') {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        return window.localStorage.getItem(key);
      }
    } catch {
      // Fall back to in-memory map if localStorage is blocked.
    }
    return memoryFallback.get(key) ?? null;
  }

  try {
    const val = await SecureStore.getItemAsync(key);
    if (val !== null) return val;
  } catch {
    // Fall back to in-memory map.
  }
  return memoryFallback.get(key) ?? null;
}

async function removeItem(key: string): Promise<void> {
  memoryFallback.delete(key);
  if (Platform.OS === 'web') {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.removeItem(key);
      }
    } catch {
      // Ignore storage errors on cleanup.
    }
    return;
  }

  try {
    await SecureStore.deleteItemAsync(key);
  } catch {
    // Ignore storage errors on cleanup.
  }
}

export async function saveAuthSession(
  token: string,
  user: StaffUser,
  refreshToken?: string | null,
): Promise<void> {
  await setItem(KEYS.AUTH_TOKEN, token);
  await setItem(KEYS.USER_PROFILE, JSON.stringify(user));
  if (refreshToken) {
    await setItem(KEYS.REFRESH_TOKEN, refreshToken);
  } else {
    await removeItem(KEYS.REFRESH_TOKEN);
  }
}

export async function loadAuthSession(): Promise<{
  token: string | null;
  refreshToken: string | null;
  user: StaffUser | null;
}> {
  const [token, refreshToken, rawUser] = await Promise.all([
    getItem(KEYS.AUTH_TOKEN),
    getItem(KEYS.REFRESH_TOKEN),
    getItem(KEYS.USER_PROFILE),
  ]);

  let user: StaffUser | null = null;
  if (rawUser) {
    try {
      user = JSON.parse(rawUser) as StaffUser;
    } catch {
      user = null;
    }
  }

  return { token, refreshToken, user };
}

export async function clearAuthSession(): Promise<void> {
  await Promise.all([
    removeItem(KEYS.AUTH_TOKEN),
    removeItem(KEYS.REFRESH_TOKEN),
    removeItem(KEYS.USER_PROFILE),
  ]);
}

export async function saveServerConfig(config: ServerConfig): Promise<void> {
  await setItem(KEYS.SERVER_CONFIG, JSON.stringify(config));
}

export async function loadServerConfig(defaultUrl: string, defaultKind: AdapterKind): Promise<ServerConfig> {
  const raw = await getItem(KEYS.SERVER_CONFIG);
  if (!raw) {
    return { baseUrl: defaultUrl, adapterKind: defaultKind };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<ServerConfig>;
    return {
      baseUrl: parsed.baseUrl?.trim() ? parsed.baseUrl.trim() : defaultUrl,
      adapterKind: parsed.adapterKind === 'generic' || parsed.adapterKind === 'maitred' ? parsed.adapterKind : defaultKind,
    };
  } catch {
    return { baseUrl: defaultUrl, adapterKind: defaultKind };
  }
}

function tenantKey(restaurantId: string, suffix: string): string {
  const safeTenant = restaurantId.replace(/[^a-zA-Z0-9_-]/g, '_');
  return `maitred_pos_t_${safeTenant}_${suffix}`;
}

export interface WhatsAppLocalPrefs {
  autoSendOnSettle: boolean;
  lastTestPhone: string;
}

export async function saveWhatsAppPrefs(restaurantId: string, prefs: WhatsAppLocalPrefs): Promise<void> {
  await setItem(tenantKey(restaurantId, 'wa_prefs'), JSON.stringify(prefs));
}

export async function loadWhatsAppPrefs(restaurantId: string): Promise<WhatsAppLocalPrefs> {
  const raw = await getItem(tenantKey(restaurantId, 'wa_prefs'));
  if (!raw) {
    return { autoSendOnSettle: false, lastTestPhone: '' };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<WhatsAppLocalPrefs>;
    return {
      autoSendOnSettle: Boolean(parsed.autoSendOnSettle),
      lastTestPhone: typeof parsed.lastTestPhone === 'string' ? parsed.lastTestPhone : '',
    };
  } catch {
    return { autoSendOnSettle: false, lastTestPhone: '' };
  }
}

export async function saveTenantDraftCarts(restaurantId: string, serializedDrafts: string): Promise<void> {
  await setItem(tenantKey(restaurantId, 'draft_carts'), serializedDrafts);
}

export async function loadTenantDraftCarts(restaurantId: string): Promise<string | null> {
  return getItem(tenantKey(restaurantId, 'draft_carts'));
}

export async function clearTenantDraftCarts(restaurantId: string): Promise<void> {
  await removeItem(tenantKey(restaurantId, 'draft_carts'));
}
