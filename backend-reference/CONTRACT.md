# Decoupled Backend Adapter Contract

The mobile POS UI interacts exclusively through `BackendAdapter` in `src/services/api/types.ts`. Every customer sitting at a table is strictly isolated by `customer_session_id` and `running_bill_id`, and all billing is strictly tax-free (`tax_amount = 0`, `service_charge_amount = 0`, `final_total = SUM(item_price * quantity)`).

## Customer-Session & Independent-Bill Operations

- `GET /tables` (or `GET /tenants/:id/tables`) — Fetch restaurant tables with occupancy, `activeCustomerCount`, and `activeBillCount`
- `GET /tables/:table_id/customers` — Fetch active customer sessions and running bills for a table
- `POST /tables/:table_id/customers` — Create an independent `customer_session` + `running_bill` (mobile number only; duplicate phone numbers allowed as separate sessions)
- `GET /customers/:customer_session_id/bill` — Fetch consolidated tax-free running bill & all KOT rounds for one customer session
- `PATCH /customers/:customer_session_id/phone` — Update mobile number strictly for that customer session
- `POST /customers/:customer_session_id/orders` — Append a new KOT round to the customer's existing running bill (transactional + idempotent)
- `GET /customers/:customer_session_id/orders` — Fetch all KOT rounds for one customer session
- `POST /customers/:customer_session_id/settle` — Settle and close only that customer's running bill; marks table `VACANT` only when zero running bills remain
- `POST /bills/:bill_id/send-receipt` — Idempotent server-side WhatsApp Cloud API PDF receipt dispatch (credentials kept strictly server-side; allowed for all active POS staff roles: `WAITER`, `CASHIER`, `MANAGER`, `ADMIN`)
- `GET /bills/:bill_id/receipt-status` — Retrieve WhatsApp delivery status (`PENDING`, `SENT`, `DELIVERED`, `FAILED`)

## MaitreD Backend RBAC Note

On the hosted MaitreD FastAPI backend (`https://dev-api.maitrepos.com`), `POST /api/v1/whatsapp/send-bill-bundle` currently returns `403 Access denied: Role 'WAITER' is not authorized for this action` when invoked with a `WAITER` JWT. Update that route's server-side role guard on the MaitreD backend to permit `WAITER` (alongside `CASHIER`, `MANAGER`, `ADMIN`) so automatic WhatsApp API delivery succeeds for waiters on settlement without falling back to the device WhatsApp app.

## Adapter Implementations

1. **`MaitredAdapter`** (`src/services/api/maitredAdapter.ts`) — wired to `EXPO_PUBLIC_API_URL` (`https://dev-api.maitrepos.com`)
2. **`GenericRestAdapter`** (`src/services/api/genericRestAdapter.ts`) — wired to the canonical REST endpoints implemented in `backend-reference/server.py`
