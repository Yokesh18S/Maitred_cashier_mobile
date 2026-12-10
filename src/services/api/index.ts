import { GenericRestAdapter } from './genericRestAdapter';
import { HttpClient, normalizeBaseUrl } from './httpClient';
import { MaitredAdapter } from './maitredAdapter';
import type { AdapterKind, BackendAdapter, ServerConfig, ServerPreset } from './types';

export * from './types';
export { ApiError } from './httpClient';

export const DEFAULT_API_URL = normalizeBaseUrl(
  process.env.EXPO_PUBLIC_API_URL || 'https://dev-api.maitrepos.com',
);

export const DEFAULT_ADAPTER_KIND: AdapterKind =
  process.env.EXPO_PUBLIC_BACKEND_ADAPTER === 'generic' ? 'generic' : 'maitred';

export const SERVER_PRESETS: ServerPreset[] = [
  {
    id: 'maitred-dev',
    label: 'MaitreD Cloud (Dev)',
    url: DEFAULT_API_URL,
    adapterKind: 'maitred',
    description: 'Hosted MaitreD multi-tenant FastAPI backend',
  },
  {
    id: 'local-generic',
    label: 'Local Generic POS API',
    url: 'http://localhost:8000',
    adapterKind: 'generic',
    description: 'Local custom backend implementing the 13-endpoint REST contract',
  },
];

let currentBaseUrl = DEFAULT_API_URL;
let currentAdapterKind: AdapterKind = DEFAULT_ADAPTER_KIND;
let authToken: string | null = null;
let unauthorizedHandler: (() => void) | undefined;

const httpClient = new HttpClient({
  getBaseUrl: () => currentBaseUrl,
  getToken: () => authToken,
  onUnauthorized: () => {
    if (unauthorizedHandler) {
      unauthorizedHandler();
    }
  },
});

const handleSessionToken = (token: string) => {
  authToken = token;
};

const maitredAdapter = new MaitredAdapter(httpClient, handleSessionToken);
const genericAdapter = new GenericRestAdapter(httpClient, handleSessionToken);

export function setAuthToken(token: string | null): void {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

export function setUnauthorizedHandler(handler?: () => void): void {
  unauthorizedHandler = handler;
}

export function setServerConfig(config: ServerConfig): void {
  currentBaseUrl = normalizeBaseUrl(config.baseUrl || DEFAULT_API_URL);
  currentAdapterKind = config.adapterKind;
}

export function getServerConfig(): ServerConfig {
  return {
    baseUrl: currentBaseUrl,
    adapterKind: currentAdapterKind,
  };
}

export function getAdapter(kind: AdapterKind = currentAdapterKind): BackendAdapter {
  return kind === 'generic' ? genericAdapter : maitredAdapter;
}
