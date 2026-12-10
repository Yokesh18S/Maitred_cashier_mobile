# MaitreD Multi-Tenant Mobile POS

Multi-tenant Hotel / Restaurant Waiter & Cashier Mobile POS built with React Native (Expo + TypeScript) and a decoupled backend adapter layer (`src/services/api/`).

## Configuration

Set the default backend endpoint in `.env`:

```env
EXPO_PUBLIC_API_URL=https://dev-api.maitrepos.com
EXPO_PUBLIC_BACKEND_ADAPTER=maitred
```

Staff can also switch backend URLs or toggle between the **MaitreD FastAPI** adapter and the **Generic 13-Endpoint REST** adapter at runtime from the **Server Configuration** modal.

## Run & Verify

```bash
npm install
npm run start
npm run lint
npm run typecheck
```

## Multi-Tenant Design

- **Zero hardcoded tenant data**: Outlet name, branch, currency symbol, service charge rate, table list, categories, menu items, and WhatsApp dispatch flags are loaded dynamically per `restaurantId`.
- **Tenant-isolated persistence**: JWT tokens, user profiles, draft carts, and WhatsApp preferences use `expo-secure-store` (with `localStorage` fallback on web) and are strictly isolated by `restaurantId`.
- **Live multi-device sync**: Active table occupancy, split-bill customers, and KDS round statuses (`PENDING → PREPARING → READY → SERVED → CANCELLED`) synchronize every 4 seconds.
