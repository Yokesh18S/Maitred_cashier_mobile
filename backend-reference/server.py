"""
Reference Multi-Tenant Hotel / Restaurant POS Backend (Python stdlib + SQLite)
Implements:
- Strict restaurant_id tenant isolation + HMAC-SHA256 JWT authentication
- Multi-customer sessions at the same table (customer_sessions + running_bills)
- Transactional KOT creation (multi-round consolidation) & concurrency safety
- Strictly tax-free & service-charge-free server-side totals: SUM(price * qty)
- Independent customer bill settlement & table vacancy only when all bills close
- Editable customer mobile number per session
- Idempotent server-side WhatsApp Cloud API PDF receipt dispatch (no secrets exposed to clients)
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
import sqlite3
import threading
import time
import uuid
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Callable, Dict, List, Optional, Tuple
from urllib.parse import parse_qs, urlparse


JWT_SECRET = b"maitred-reference-dev-secret-do-not-hardcode-in-prod"


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(s: str) -> bytes:
    pad = "=" * ((4 - len(s) % 4) % 4)
    return base64.urlsafe_b64decode(s + pad)


def sign_jwt(payload: Dict[str, Any]) -> str:
    header = _b64url(json.dumps({"alg": "HS256", "typ": "JWT"}).encode("utf-8"))
    body = _b64url(json.dumps(payload).encode("utf-8"))
    signing_input = f"{header}.{body}".encode("ascii")
    sig = _b64url(hmac.new(JWT_SECRET, signing_input, hashlib.sha256).digest())
    return f"{header}.{body}.{sig}"


def verify_jwt(token: str) -> Optional[Dict[str, Any]]:
    try:
        parts = token.split(".")
        if len(parts) != 3:
            return None
        signing_input = f"{parts[0]}.{parts[1]}".encode("ascii")
        expected = _b64url(hmac.new(JWT_SECRET, signing_input, hashlib.sha256).digest())
        if not hmac.compare_digest(parts[2], expected):
            return None
        payload = json.loads(_b64url_decode(parts[1]).decode("utf-8"))
        if payload.get("exp", 0) < time.time():
            return None
        return payload
    except Exception:
        return None


def hash_password(password: str) -> str:
    return hashlib.sha256(password.encode("utf-8")).hexdigest()


def is_valid_phone(raw: str) -> Optional[str]:
    digits = re.sub(r"\D", "", raw or "")
    if len(digits) == 10:
        return digits
    return None


@dataclass
class WhatsAppDispatchOutcome:
    status: str  # SENT | DELIVERED | FAILED
    provider_message_id: Optional[str]
    error_message: Optional[str]


WhatsAppSenderFn = Callable[[Dict[str, Any]], WhatsAppDispatchOutcome]


def default_whatsapp_sender(receipt_payload: Dict[str, Any]) -> WhatsAppDispatchOutcome:
    """Default server-side WhatsApp Cloud API stub. Never exposes credentials to clients."""
    phone = receipt_payload.get("recipient_phone", "")
    if not phone:
        return WhatsAppDispatchOutcome("FAILED", None, "Missing recipient phone")
    msg_id = f"wamid.{uuid.uuid4().hex[:16]}"
    return WhatsAppDispatchOutcome("SENT", msg_id, None)


class PosDatabase:
    def __init__(self, db_path: str = ":memory:") -> None:
        self.conn = sqlite3.connect(db_path, check_same_thread=False, isolation_level=None)
        self.conn.row_factory = sqlite3.Row
        self.lock = threading.RLock()
        self._init_schema()

    def _init_schema(self) -> None:
        with self.lock:
            cur = self.conn.cursor()
            cur.execute("PRAGMA foreign_keys = ON;")
            cur.executescript(
                """
                CREATE TABLE IF NOT EXISTS restaurants (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    branch_name TEXT NOT NULL DEFAULT '',
                    address TEXT DEFAULT '',
                    phone TEXT DEFAULT '',
                    currency_symbol TEXT NOT NULL DEFAULT '₹',
                    service_charge_rate REAL NOT NULL DEFAULT 0.0,
                    is_active INTEGER NOT NULL DEFAULT 1
                );

                CREATE TABLE IF NOT EXISTS users (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    restaurant_id INTEGER REFERENCES restaurants(id),
                    name TEXT NOT NULL,
                    email TEXT UNIQUE,
                    phone TEXT UNIQUE,
                    password_hash TEXT NOT NULL,
                    role TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'PENDING'
                );

                CREATE TABLE IF NOT EXISTS tables (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    restaurant_id INTEGER NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
                    table_number TEXT NOT NULL,
                    capacity INTEGER NOT NULL DEFAULT 4,
                    section TEXT NOT NULL DEFAULT 'Main',
                    is_ac INTEGER NOT NULL DEFAULT 0,
                    status TEXT NOT NULL DEFAULT 'VACANT',
                    is_active INTEGER NOT NULL DEFAULT 1,
                    UNIQUE (restaurant_id, table_number)
                );

                CREATE TABLE IF NOT EXISTS categories (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    restaurant_id INTEGER NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
                    name TEXT NOT NULL,
                    sort_order INTEGER NOT NULL DEFAULT 0,
                    UNIQUE (restaurant_id, name)
                );

                CREATE TABLE IF NOT EXISTS menu_items (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    restaurant_id INTEGER NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
                    category_id INTEGER NOT NULL REFERENCES categories(id),
                    code TEXT NOT NULL,
                    name TEXT NOT NULL,
                    price REAL NOT NULL,
                    is_veg INTEGER NOT NULL DEFAULT 1,
                    is_available INTEGER NOT NULL DEFAULT 1,
                    UNIQUE (restaurant_id, code)
                );

                CREATE TABLE IF NOT EXISTS customer_sessions (
                    id TEXT PRIMARY KEY,
                    restaurant_id INTEGER NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
                    table_id INTEGER NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
                    table_number TEXT NOT NULL,
                    customer_phone TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'ACTIVE',
                    created_at TEXT NOT NULL,
                    closed_at TEXT
                );

                CREATE TABLE IF NOT EXISTS running_bills (
                    id TEXT PRIMARY KEY,
                    restaurant_id INTEGER NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
                    table_id INTEGER NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
                    customer_session_id TEXT NOT NULL UNIQUE REFERENCES customer_sessions(id) ON DELETE CASCADE,
                    bill_no TEXT,
                    status TEXT NOT NULL DEFAULT 'RUNNING',
                    payment_status TEXT NOT NULL DEFAULT 'UNPAID',
                    payment_method TEXT,
                    subtotal REAL NOT NULL DEFAULT 0.0,
                    tax_amount REAL NOT NULL DEFAULT 0.0,
                    cgst_amount REAL NOT NULL DEFAULT 0.0,
                    sgst_amount REAL NOT NULL DEFAULT 0.0,
                    service_charge_amount REAL NOT NULL DEFAULT 0.0,
                    total_amount REAL NOT NULL DEFAULT 0.0,
                    created_at TEXT NOT NULL,
                    settled_at TEXT
                );

                CREATE TABLE IF NOT EXISTS orders (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    restaurant_id INTEGER NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
                    customer_session_id TEXT NOT NULL REFERENCES customer_sessions(id) ON DELETE RESTRICT,
                    running_bill_id TEXT NOT NULL REFERENCES running_bills(id) ON DELETE RESTRICT,
                    kot_round INTEGER NOT NULL DEFAULT 1,
                    branch_order_id TEXT NOT NULL,
                    table_number TEXT NOT NULL,
                    customer_phone TEXT NOT NULL,
                    order_type TEXT NOT NULL DEFAULT 'DINE_IN',
                    order_source TEXT NOT NULL DEFAULT 'CASHIER_MOBILE',
                    status TEXT NOT NULL DEFAULT 'PENDING',
                    payment_status TEXT NOT NULL DEFAULT 'UNPAID',
                    payment_method TEXT,
                    is_ac INTEGER NOT NULL DEFAULT 0,
                    subtotal REAL NOT NULL DEFAULT 0.0,
                    tax_amount REAL NOT NULL DEFAULT 0.0,
                    cgst_amount REAL NOT NULL DEFAULT 0.0,
                    sgst_amount REAL NOT NULL DEFAULT 0.0,
                    service_charge_amount REAL NOT NULL DEFAULT 0.0,
                    total_amount REAL NOT NULL DEFAULT 0.0,
                    idempotency_key TEXT,
                    cancel_reason TEXT,
                    created_at TEXT NOT NULL,
                    UNIQUE (restaurant_id, idempotency_key)
                );

                CREATE TABLE IF NOT EXISTS order_items (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    restaurant_id INTEGER NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
                    customer_session_id TEXT NOT NULL REFERENCES customer_sessions(id) ON DELETE RESTRICT,
                    running_bill_id TEXT NOT NULL REFERENCES running_bills(id) ON DELETE RESTRICT,
                    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
                    menu_item_id INTEGER NOT NULL REFERENCES menu_items(id),
                    name TEXT NOT NULL,
                    price REAL NOT NULL,
                    quantity INTEGER NOT NULL,
                    status TEXT NOT NULL DEFAULT 'ACTIVE',
                    cancel_reason TEXT
                );

                CREATE TABLE IF NOT EXISTS payments (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    restaurant_id INTEGER NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
                    customer_session_id TEXT NOT NULL REFERENCES customer_sessions(id),
                    running_bill_id TEXT NOT NULL REFERENCES running_bills(id),
                    payment_method TEXT NOT NULL,
                    amount_paid REAL NOT NULL,
                    settled_by INTEGER REFERENCES users(id),
                    settled_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS whatsapp_configs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    restaurant_id INTEGER NOT NULL UNIQUE REFERENCES restaurants(id) ON DELETE CASCADE,
                    enabled INTEGER NOT NULL DEFAULT 1,
                    template_name TEXT,
                    sender_number TEXT,
                    waba_token_secret TEXT
                );

                CREATE TABLE IF NOT EXISTS whatsapp_receipt_logs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    restaurant_id INTEGER NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
                    running_bill_id TEXT NOT NULL REFERENCES running_bills(id) ON DELETE CASCADE,
                    customer_session_id TEXT NOT NULL REFERENCES customer_sessions(id) ON DELETE CASCADE,
                    recipient_phone TEXT NOT NULL,
                    idempotency_key TEXT NOT NULL,
                    delivery_status TEXT NOT NULL DEFAULT 'PENDING',
                    provider_message_id TEXT,
                    receipt_snapshot_json TEXT NOT NULL,
                    error_message TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    UNIQUE (restaurant_id, idempotency_key)
                );
                """
            )

    def run_tx(self, fn: Callable[[sqlite3.Cursor], Any]) -> Any:
        with self.lock:
            cur = self.conn.cursor()
            cur.execute("BEGIN IMMEDIATE;")
            try:
                result = fn(cur)
                self.conn.commit()
                return result
            except Exception:
                self.conn.rollback()
                raise


class PosService:
    def __init__(self, db: PosDatabase, wa_sender: WhatsAppSenderFn = default_whatsapp_sender) -> None:
        self.db = db
        self.wa_sender = wa_sender
        self.last_dispatched_pdfs: List[Dict[str, Any]] = []

    def _now(self) -> str:
        return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

    def _recalculate_bill_tx(self, cur: sqlite3.Cursor, restaurant_id: int, running_bill_id: str) -> float:
        row = cur.execute(
            """
            SELECT COALESCE(SUM(oi.price * oi.quantity), 0.0) AS total
            FROM order_items oi
            JOIN orders o ON o.id = oi.order_id
            WHERE oi.restaurant_id = ?
              AND oi.running_bill_id = ?
              AND oi.status = 'ACTIVE'
              AND o.status != 'CANCELLED'
            """,
            (restaurant_id, running_bill_id),
        ).fetchone()
        total = round(float(row["total"] or 0.0), 2)
        cur.execute(
            """
            UPDATE running_bills
            SET subtotal = ?, tax_amount = 0.0, cgst_amount = 0.0, sgst_amount = 0.0,
                service_charge_amount = 0.0, total_amount = ?
            WHERE id = ? AND restaurant_id = ?
            """,
            (total, total, running_bill_id, restaurant_id),
        )
        return total

    def get_tables(self, restaurant_id: int) -> List[Dict[str, Any]]:
        def _tx(cur: sqlite3.Cursor) -> List[Dict[str, Any]]:
            rows = cur.execute(
                """
                SELECT t.*,
                  (SELECT COUNT(*) FROM customer_sessions cs
                   WHERE cs.table_id = t.id AND cs.restaurant_id = t.restaurant_id AND cs.status = 'ACTIVE') AS active_customers,
                  (SELECT COUNT(*) FROM running_bills rb
                   WHERE rb.table_id = t.id AND rb.restaurant_id = t.restaurant_id AND rb.status = 'RUNNING') AS active_bills
                FROM tables t
                WHERE t.restaurant_id = ? AND t.is_active = 1
                ORDER BY CAST(t.table_number AS INTEGER), t.table_number
                """,
                (restaurant_id,),
            ).fetchall()
            return [
                {
                    "id": str(r["id"]),
                    "restaurantId": str(r["restaurant_id"]),
                    "tableNumber": str(r["table_number"]),
                    "capacity": int(r["capacity"]),
                    "section": r["section"],
                    "isAc": bool(r["is_ac"]),
                    "status": "OCCUPIED" if r["active_bills"] > 0 else r["status"],
                    "currentOrderId": None,
                    "activeCustomerCount": int(r["active_customers"]),
                    "activeBillCount": int(r["active_bills"]),
                }
                for r in rows
            ]

        return self.db.run_tx(_tx)

    def create_customer_session(self, restaurant_id: int, table_id: str, phone: str) -> Dict[str, Any]:
        clean_phone = is_valid_phone(phone)
        if not clean_phone:
            raise ValueError("Invalid 10-digit mobile number")

        def _tx(cur: sqlite3.Cursor) -> Dict[str, Any]:
            tbl = cur.execute(
                "SELECT * FROM tables WHERE id = ? AND restaurant_id = ?",
                (table_id, restaurant_id),
            ).fetchone()
            if not tbl:
                raise PermissionError("Table not found for this restaurant")

            now = self._now()
            session_id = f"CS-{uuid.uuid4().hex[:12].upper()}"
            bill_id = f"BILL-{uuid.uuid4().hex[:12].upper()}"

            cur.execute(
                """
                INSERT INTO customer_sessions (id, restaurant_id, table_id, table_number, customer_phone, status, created_at)
                VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?)
                """,
                (session_id, restaurant_id, tbl["id"], tbl["table_number"], clean_phone, now),
            )
            cur.execute(
                """
                INSERT INTO running_bills (id, restaurant_id, table_id, customer_session_id, status, payment_status, subtotal, tax_amount, cgst_amount, sgst_amount, service_charge_amount, total_amount, created_at)
                VALUES (?, ?, ?, ?, 'RUNNING', 'UNPAID', 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, ?)
                """,
                (bill_id, restaurant_id, tbl["id"], session_id, now),
            )
            cur.execute(
                "UPDATE tables SET status = 'OCCUPIED' WHERE id = ? AND restaurant_id = ?",
                (tbl["id"], restaurant_id),
            )
            return {
                "id": session_id,
                "restaurantId": str(restaurant_id),
                "tableId": str(tbl["id"]),
                "tableNumber": str(tbl["table_number"]),
                "customerPhone": clean_phone,
                "runningBillId": bill_id,
                "billNo": None,
                "billStatus": "RUNNING",
                "paymentStatus": "UNPAID",
                "paymentMethod": None,
                "receiptDeliveryStatus": None,
                "orders": [],
                "createdAt": now,
            }

        return self.db.run_tx(_tx)

    def get_table_customers(self, restaurant_id: int, table_id: str) -> List[Dict[str, Any]]:
        def _tx(cur: sqlite3.Cursor) -> List[Dict[str, Any]]:
            tbl = cur.execute(
                "SELECT * FROM tables WHERE id = ? AND restaurant_id = ?",
                (table_id, restaurant_id),
            ).fetchone()
            if not tbl:
                raise PermissionError("Table not found for this restaurant")

            sessions = cur.execute(
                """
                SELECT cs.*, rb.id AS bill_id, rb.bill_no, rb.status AS bill_status,
                       rb.payment_status, rb.payment_method
                FROM customer_sessions cs
                JOIN running_bills rb ON rb.customer_session_id = cs.id
                WHERE cs.restaurant_id = ? AND cs.table_id = ? AND cs.status = 'ACTIVE'
                ORDER BY cs.created_at ASC
                """,
                (restaurant_id, tbl["id"]),
            ).fetchall()

            result = []
            for s in sessions:
                orders = self._fetch_orders_for_session_tx(cur, restaurant_id, s["id"])
                result.append(
                    {
                        "id": s["id"],
                        "restaurantId": str(restaurant_id),
                        "tableId": str(s["table_id"]),
                        "tableNumber": str(s["table_number"]),
                        "customerPhone": s["customer_phone"],
                        "runningBillId": s["bill_id"],
                        "billNo": s["bill_no"],
                        "billStatus": s["bill_status"],
                        "paymentStatus": s["payment_status"],
                        "paymentMethod": s["payment_method"],
                        "receiptDeliveryStatus": None,
                        "orders": orders,
                        "createdAt": s["created_at"],
                    }
                )
            return result

        return self.db.run_tx(_tx)

    def _fetch_orders_for_session_tx(
        self, cur: sqlite3.Cursor, restaurant_id: int, session_id: str
    ) -> List[Dict[str, Any]]:
        order_rows = cur.execute(
            """
            SELECT * FROM orders
            WHERE restaurant_id = ? AND customer_session_id = ?
            ORDER BY kot_round ASC, id ASC
            """,
            (restaurant_id, session_id),
        ).fetchall()
        out = []
        for o in order_rows:
            items = cur.execute(
                "SELECT * FROM order_items WHERE restaurant_id = ? AND order_id = ? ORDER BY id ASC",
                (restaurant_id, o["id"]),
            ).fetchall()
            out.append(
                {
                    "id": str(o["id"]),
                    "branchOrderId": o["branch_order_id"],
                    "billNo": None,
                    "restaurantId": str(o["restaurant_id"]),
                    "tableNumber": str(o["table_number"]),
                    "customerSessionId": o["customer_session_id"],
                    "runningBillId": o["running_bill_id"],
                    "customerPhone": o["customer_phone"],
                    "kotRound": int(o["kot_round"]),
                    "orderType": o["order_type"],
                    "orderSource": o["order_source"],
                    "status": o["status"],
                    "paymentStatus": o["payment_status"],
                    "paymentMethod": o["payment_method"],
                    "isAc": bool(o["is_ac"]),
                    "subtotal": float(o["subtotal"]),
                    "taxAmount": 0.0,
                    "serviceChargeAmount": 0.0,
                    "discountAmount": 0.0,
                    "totalAmount": float(o["total_amount"]),
                    "items": [
                        {
                            "id": str(it["id"]),
                            "orderId": str(o["id"]),
                            "menuItemId": str(it["menu_item_id"]),
                            "name": it["name"],
                            "price": float(it["price"]),
                            "quantity": int(it["quantity"]),
                            "status": it["status"],
                        }
                        for it in items
                    ],
                    "createdAt": o["created_at"],
                }
            )
        return out

    def update_customer_phone(
        self, restaurant_id: int, customer_session_id: str, phone: str
    ) -> Dict[str, Any]:
        clean_phone = is_valid_phone(phone)
        if not clean_phone:
            raise ValueError("Invalid 10-digit mobile number")

        def _tx(cur: sqlite3.Cursor) -> Dict[str, Any]:
            cs = cur.execute(
                """
                SELECT cs.*, rb.id AS bill_id, rb.bill_no, rb.status AS bill_status,
                       rb.payment_status, rb.payment_method
                FROM customer_sessions cs
                JOIN running_bills rb ON rb.customer_session_id = cs.id
                WHERE cs.id = ? AND cs.restaurant_id = ?
                """,
                (customer_session_id, restaurant_id),
            ).fetchone()
            if not cs:
                raise PermissionError("Customer session not found for this restaurant")

            cur.execute(
                "UPDATE customer_sessions SET customer_phone = ? WHERE id = ? AND restaurant_id = ?",
                (clean_phone, customer_session_id, restaurant_id),
            )
            cur.execute(
                "UPDATE orders SET customer_phone = ? WHERE customer_session_id = ? AND restaurant_id = ?",
                (clean_phone, customer_session_id, restaurant_id),
            )
            return {
                "id": cs["id"],
                "restaurantId": str(restaurant_id),
                "tableId": str(cs["table_id"]),
                "tableNumber": str(cs["table_number"]),
                "customerPhone": clean_phone,
                "runningBillId": cs["bill_id"],
                "billNo": cs["bill_no"],
                "billStatus": cs["bill_status"],
                "paymentStatus": cs["payment_status"],
                "paymentMethod": cs["payment_method"],
                "receiptDeliveryStatus": None,
                "orders": [],
                "createdAt": cs["created_at"],
            }

        return self.db.run_tx(_tx)

    def create_customer_order(
        self,
        restaurant_id: int,
        customer_session_id: str,
        items_input: List[Dict[str, Any]],
        idempotency_key: Optional[str] = None,
        order_type: str = "DINE_IN",
        is_ac: bool = False,
    ) -> Dict[str, Any]:
        if not items_input:
            raise ValueError("Order must contain at least one item")

        def _tx(cur: sqlite3.Cursor) -> Dict[str, Any]:
            cs = cur.execute(
                """
                SELECT cs.*, rb.id AS bill_id, rb.status AS bill_status
                FROM customer_sessions cs
                JOIN running_bills rb ON rb.customer_session_id = cs.id
                WHERE cs.id = ? AND cs.restaurant_id = ?
                """,
                (customer_session_id, restaurant_id),
            ).fetchone()
            if not cs:
                raise PermissionError("Customer session not found for this restaurant")
            if cs["status"] != "ACTIVE" or cs["bill_status"] != "RUNNING":
                raise ValueError("Cannot add items to a closed/settled customer bill")

            if idempotency_key:
                dup = cur.execute(
                    "SELECT id FROM orders WHERE restaurant_id = ? AND idempotency_key = ?",
                    (restaurant_id, idempotency_key),
                ).fetchone()
                if dup:
                    orders = self._fetch_orders_for_session_tx(cur, restaurant_id, customer_session_id)
                    return next(o for o in orders if o["id"] == str(dup["id"]))

            round_row = cur.execute(
                "SELECT COALESCE(MAX(kot_round), 0) + 1 AS next_round FROM orders WHERE restaurant_id = ? AND customer_session_id = ?",
                (restaurant_id, customer_session_id),
            ).fetchone()
            next_round = int(round_row["next_round"])

            verified_items: List[Tuple[int, str, float, int]] = []
            subtotal = 0.0
            for raw_item in items_input:
                mid = int(raw_item["menuItemId"])
                qty = int(raw_item["quantity"])
                if qty <= 0:
                    raise ValueError("Item quantity must be positive")
                menu_row = cur.execute(
                    "SELECT id, name, price FROM menu_items WHERE id = ? AND restaurant_id = ?",
                    (mid, restaurant_id),
                ).fetchone()
                if not menu_row:
                    raise PermissionError("Menu item does not belong to this restaurant")
                unit_price = float(menu_row["price"])
                subtotal += unit_price * qty
                verified_items.append((menu_row["id"], menu_row["name"], unit_price, qty))

            subtotal = round(subtotal, 2)
            now = self._now()
            branch_order_id = f"KOT-{uuid.uuid4().hex[:8].upper()}"

            cur.execute(
                """
                INSERT INTO orders (
                    restaurant_id, customer_session_id, running_bill_id, kot_round,
                    branch_order_id, table_number, customer_phone, order_type,
                    order_source, status, payment_status, is_ac,
                    subtotal, tax_amount, cgst_amount, sgst_amount, service_charge_amount,
                    total_amount, idempotency_key, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'CASHIER_MOBILE', 'PENDING', 'UNPAID', ?, ?, 0.0, 0.0, 0.0, 0.0, ?, ?, ?)
                """,
                (
                    restaurant_id,
                    customer_session_id,
                    cs["bill_id"],
                    next_round,
                    branch_order_id,
                    cs["table_number"],
                    cs["customer_phone"],
                    order_type,
                    1 if is_ac else 0,
                    subtotal,
                    subtotal,
                    idempotency_key,
                    now,
                ),
            )
            order_id = cur.lastrowid

            for mid, name, price, qty in verified_items:
                cur.execute(
                    """
                    INSERT INTO order_items (
                        restaurant_id, customer_session_id, running_bill_id, order_id,
                        menu_item_id, name, price, quantity, status
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE')
                    """,
                    (
                        restaurant_id,
                        customer_session_id,
                        cs["bill_id"],
                        order_id,
                        mid,
                        name,
                        price,
                        qty,
                    ),
                )

            self._recalculate_bill_tx(cur, restaurant_id, cs["bill_id"])
            orders = self._fetch_orders_for_session_tx(cur, restaurant_id, customer_session_id)
            return next(o for o in orders if o["id"] == str(order_id))

        return self.db.run_tx(_tx)

    def get_customer_bill(self, restaurant_id: int, customer_session_id: str) -> Dict[str, Any]:
        def _tx(cur: sqlite3.Cursor) -> Dict[str, Any]:
            cs = cur.execute(
                """
                SELECT cs.*, rb.id AS bill_id, rb.bill_no, rb.status AS bill_status,
                       rb.payment_status, rb.payment_method, rb.total_amount
                FROM customer_sessions cs
                JOIN running_bills rb ON rb.customer_session_id = cs.id
                WHERE cs.id = ? AND cs.restaurant_id = ?
                """,
                (customer_session_id, restaurant_id),
            ).fetchone()
            if not cs:
                raise PermissionError("Customer session not found for this restaurant")

            orders = self._fetch_orders_for_session_tx(cur, restaurant_id, customer_session_id)
            active_items = [
                it
                for o in orders
                if o["status"] != "CANCELLED"
                for it in o["items"]
                if it["status"] != "CANCELLED"
            ]
            subtotal = round(sum(i["price"] * i["quantity"] for i in active_items), 2)
            return {
                "session": {
                    "id": cs["id"],
                    "restaurantId": str(restaurant_id),
                    "tableId": str(cs["table_id"]),
                    "tableNumber": str(cs["table_number"]),
                    "customerPhone": cs["customer_phone"],
                    "runningBillId": cs["bill_id"],
                    "billNo": cs["bill_no"],
                    "billStatus": cs["bill_status"],
                    "paymentStatus": cs["payment_status"],
                    "paymentMethod": cs["payment_method"],
                    "receiptDeliveryStatus": None,
                    "orders": orders,
                    "createdAt": cs["created_at"],
                },
                "items": active_items,
                "subtotal": subtotal,
                "taxAmount": 0.0,
                "serviceChargeAmount": 0.0,
                "totalAmount": subtotal,
            }

        return self.db.run_tx(_tx)

    def settle_customer_session(
        self,
        restaurant_id: int,
        customer_session_id: str,
        payment_method: str,
        amount_paid: Optional[float],
        settled_by: Optional[int],
    ) -> Dict[str, Any]:
        if payment_method not in ("Cash", "UPI", "Card"):
            raise ValueError("Invalid payment method")

        def _tx(cur: sqlite3.Cursor) -> Tuple[Dict[str, Any], Dict[str, Any]]:
            cs = cur.execute(
                """
                SELECT cs.*, rb.id AS bill_id, rb.status AS bill_status, rb.bill_no
                FROM customer_sessions cs
                JOIN running_bills rb ON rb.customer_session_id = cs.id
                WHERE cs.id = ? AND cs.restaurant_id = ?
                """,
                (customer_session_id, restaurant_id),
            ).fetchone()
            if not cs:
                raise PermissionError("Customer session not found for this restaurant")
            if cs["bill_status"] != "RUNNING":
                raise ValueError("Customer bill is already settled/closed")

            final_total = self._recalculate_bill_tx(cur, restaurant_id, cs["bill_id"])
            paid_amt = final_total if amount_paid is None else float(amount_paid)
            if paid_amt < final_total:
                raise ValueError("Amount paid is less than the final customer bill total")

            now = self._now()
            bill_no = cs["bill_no"] or f"INV-{restaurant_id}-{uuid.uuid4().hex[:6].upper()}"

            cur.execute(
                """
                UPDATE running_bills
                SET status = 'CLOSED', payment_status = 'PAID', payment_method = ?,
                    bill_no = ?, settled_at = ?
                WHERE id = ? AND restaurant_id = ?
                """,
                (payment_method, bill_no, now, cs["bill_id"], restaurant_id),
            )
            cur.execute(
                "UPDATE customer_sessions SET status = 'CLOSED', closed_at = ? WHERE id = ? AND restaurant_id = ?",
                (now, customer_session_id, restaurant_id),
            )
            cur.execute(
                """
                UPDATE orders
                SET payment_status = 'PAID', payment_method = ?
                WHERE customer_session_id = ? AND restaurant_id = ? AND status != 'CANCELLED'
                """,
                (payment_method, customer_session_id, restaurant_id),
            )
            cur.execute(
                """
                INSERT INTO payments (restaurant_id, customer_session_id, running_bill_id, payment_method, amount_paid, settled_by, settled_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (restaurant_id, customer_session_id, cs["bill_id"], payment_method, paid_amt, settled_by, now),
            )

            remaining = cur.execute(
                "SELECT COUNT(*) AS cnt FROM customer_sessions WHERE restaurant_id = ? AND table_id = ? AND status = 'ACTIVE'",
                (restaurant_id, cs["table_id"]),
            ).fetchone()["cnt"]
            table_freed = remaining == 0
            if table_freed:
                cur.execute(
                    "UPDATE tables SET status = 'VACANT' WHERE id = ? AND restaurant_id = ?",
                    (cs["table_id"], restaurant_id),
                )

            orders = self._fetch_orders_for_session_tx(cur, restaurant_id, customer_session_id)
            rest = cur.execute("SELECT * FROM restaurants WHERE id = ?", (restaurant_id,)).fetchone()

            receipt_snapshot = {
                "restaurant_id": restaurant_id,
                "restaurant_name": rest["name"],
                "branch_name": rest["branch_name"],
                "currency_symbol": rest["currency_symbol"],
                "bill_id": cs["bill_id"],
                "bill_no": bill_no,
                "bill_datetime": now,
                "table_number": cs["table_number"],
                "customer_session_id": customer_session_id,
                "recipient_phone": cs["customer_phone"],
                "payment_method": payment_method,
                "items": [
                    {
                        "name": it["name"],
                        "quantity": it["quantity"],
                        "price": it["price"],
                        "line_total": round(it["price"] * it["quantity"], 2),
                    }
                    for o in orders
                    if o["status"] != "CANCELLED"
                    for it in o["items"]
                    if it["status"] != "CANCELLED"
                ],
                "subtotal": final_total,
                "tax_amount": 0.0,
                "cgst_amount": 0.0,
                "sgst_amount": 0.0,
                "service_charge_amount": 0.0,
                "total_amount": final_total,
            }

            result = {
                "session": {
                    "id": customer_session_id,
                    "restaurantId": str(restaurant_id),
                    "tableId": str(cs["table_id"]),
                    "tableNumber": str(cs["table_number"]),
                    "customerPhone": cs["customer_phone"],
                    "runningBillId": cs["bill_id"],
                    "billNo": bill_no,
                    "billStatus": "CLOSED",
                    "paymentStatus": "PAID",
                    "paymentMethod": payment_method,
                    "receiptDeliveryStatus": "PENDING",
                    "orders": orders,
                    "createdAt": cs["created_at"],
                },
                "billId": cs["bill_id"],
                "billNo": bill_no,
                "tableFreed": table_freed,
                "receiptDeliveryStatus": "PENDING",
            }
            return result, receipt_snapshot

        settled_result, receipt_snapshot = self.db.run_tx(_tx)
        wa_res = self.send_bill_receipt(
            restaurant_id,
            settled_result["billId"],
            phone=receipt_snapshot["recipient_phone"],
            idempotency_key=f"wa_{settled_result['billId']}",
            snapshot_override=receipt_snapshot,
        )
        settled_result["receiptDeliveryStatus"] = wa_res["status"]
        settled_result["session"]["receiptDeliveryStatus"] = wa_res["status"]
        if wa_res["status"] == "FAILED":
            settled_result["receiptError"] = wa_res["message"]
        return settled_result

    def send_bill_receipt(
        self,
        restaurant_id: int,
        bill_id: str,
        phone: Optional[str] = None,
        idempotency_key: Optional[str] = None,
        snapshot_override: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        idem_key = idempotency_key or f"wa_{bill_id}"

        def _prepare_tx(cur: sqlite3.Cursor) -> Tuple[Optional[Dict[str, Any]], Dict[str, Any]]:
            rb = cur.execute(
                """
                SELECT rb.*, cs.customer_phone, cs.table_number
                FROM running_bills rb
                JOIN customer_sessions cs ON cs.id = rb.customer_session_id
                WHERE rb.id = ? AND rb.restaurant_id = ?
                """,
                (bill_id, restaurant_id),
            ).fetchone()
            if not rb:
                raise PermissionError("Bill not found for this restaurant")

            existing_log = cur.execute(
                """
                SELECT * FROM whatsapp_receipt_logs
                WHERE restaurant_id = ? AND idempotency_key = ?
                """,
                (restaurant_id, idem_key),
            ).fetchone()
            if existing_log and existing_log["delivery_status"] in ("SENT", "DELIVERED"):
                return {
                    "sent": True,
                    "status": existing_log["delivery_status"],
                    "message": "Receipt already delivered (idempotent)",
                    "billId": bill_id,
                }, {}

            target_phone = is_valid_phone(phone or rb["customer_phone"]) or rb["customer_phone"]
            if snapshot_override:
                snapshot = dict(snapshot_override)
                snapshot["recipient_phone"] = target_phone
            else:
                orders = self._fetch_orders_for_session_tx(cur, restaurant_id, rb["customer_session_id"])
                rest = cur.execute("SELECT * FROM restaurants WHERE id = ?", (restaurant_id,)).fetchone()
                items = [
                    {
                        "name": it["name"],
                        "quantity": it["quantity"],
                        "price": it["price"],
                        "line_total": round(it["price"] * it["quantity"], 2),
                    }
                    for o in orders
                    if o["status"] != "CANCELLED"
                    for it in o["items"]
                    if it["status"] != "CANCELLED"
                ]
                total = round(sum(i["line_total"] for i in items), 2)
                snapshot = {
                    "restaurant_id": restaurant_id,
                    "restaurant_name": rest["name"],
                    "branch_name": rest["branch_name"],
                    "currency_symbol": rest["currency_symbol"],
                    "bill_id": bill_id,
                    "bill_no": rb["bill_no"] or bill_id,
                    "bill_datetime": rb["settled_at"] or self._now(),
                    "table_number": rb["table_number"],
                    "customer_session_id": rb["customer_session_id"],
                    "recipient_phone": target_phone,
                    "payment_method": rb["payment_method"] or "",
                    "items": items,
                    "subtotal": total,
                    "tax_amount": 0.0,
                    "cgst_amount": 0.0,
                    "sgst_amount": 0.0,
                    "service_charge_amount": 0.0,
                    "total_amount": total,
                }

            now = self._now()
            if existing_log:
                cur.execute(
                    """
                    UPDATE whatsapp_receipt_logs
                    SET recipient_phone = ?, delivery_status = 'PENDING', error_message = NULL,
                        receipt_snapshot_json = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (target_phone, json.dumps(snapshot), now, existing_log["id"]),
                )
            else:
                cur.execute(
                    """
                    INSERT INTO whatsapp_receipt_logs (
                        restaurant_id, running_bill_id, customer_session_id, recipient_phone,
                        idempotency_key, delivery_status, receipt_snapshot_json, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, 'PENDING', ?, ?, ?)
                    """,
                    (
                        restaurant_id,
                        bill_id,
                        rb["customer_session_id"],
                        target_phone,
                        idem_key,
                        json.dumps(snapshot),
                        now,
                        now,
                    ),
                )
            return None, snapshot

        cached, snapshot = self.db.run_tx(_prepare_tx)
        if cached is not None:
            return cached

        outcome = self.wa_sender(snapshot)
        if outcome.status in ("SENT", "DELIVERED"):
            self.last_dispatched_pdfs.append(snapshot)

        def _update_tx(cur: sqlite3.Cursor) -> Dict[str, Any]:
            now = self._now()
            cur.execute(
                """
                UPDATE whatsapp_receipt_logs
                SET delivery_status = ?, provider_message_id = ?, error_message = ?, updated_at = ?
                WHERE restaurant_id = ? AND idempotency_key = ?
                """,
                (
                    outcome.status,
                    outcome.provider_message_id,
                    outcome.error_message,
                    now,
                    restaurant_id,
                    idem_key,
                ),
            )
            return {
                "sent": outcome.status in ("SENT", "DELIVERED"),
                "status": outcome.status,
                "billId": bill_id,
                "message": outcome.error_message or "WhatsApp receipt sent.",
            }

        return self.db.run_tx(_update_tx)

    def get_bill_receipt_status(self, restaurant_id: int, bill_id: str) -> Dict[str, Any]:
        def _tx(cur: sqlite3.Cursor) -> Dict[str, Any]:
            rb = cur.execute(
                "SELECT id FROM running_bills WHERE id = ? AND restaurant_id = ?",
                (bill_id, restaurant_id),
            ).fetchone()
            if not rb:
                raise PermissionError("Bill not found for this restaurant")

            row = cur.execute(
                """
                SELECT delivery_status, error_message
                FROM whatsapp_receipt_logs
                WHERE restaurant_id = ? AND running_bill_id = ?
                ORDER BY id DESC LIMIT 1
                """,
                (restaurant_id, bill_id),
            ).fetchone()
            if not row:
                return {"billId": bill_id, "status": "PENDING", "error": None}
            return {
                "billId": bill_id,
                "status": row["delivery_status"],
                "error": row["error_message"],
            }

        return self.db.run_tx(_tx)


def create_app_server(
    db: PosDatabase, service: PosService, host: str = "127.0.0.1", port: int = 0
) -> ThreadingHTTPServer:
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            return

        def _send_json(self, code: int, payload: Any) -> None:
            raw = json.dumps(payload).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def _read_json(self) -> Dict[str, Any]:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0:
                return {}
            return json.loads(self.rfile.read(length).decode("utf-8"))

        def _require_auth(self) -> Optional[Dict[str, Any]]:
            auth = self.headers.get("Authorization", "")
            if not auth.startswith("Bearer "):
                self._send_json(401, {"detail": "Missing bearer token"})
                return None
            claims = verify_jwt(auth.split(" ", 1)[1].strip())
            if not claims:
                self._send_json(401, {"detail": "Invalid or expired token"})
                return None
            if claims.get("role") not in ("WAITER", "CASHIER", "MANAGER", "ADMIN"):
                self._send_json(403, {"detail": "Access denied: Unsupported staff role"})
                return None
            return claims

        def do_GET(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path

            if path == "/health":
                self._send_json(200, {"status": "ok"})
                return

            if path == "/tenants":
                rows = db.run_tx(
                    lambda cur: [
                        {"id": str(r["id"]), "name": r["name"], "branchName": r["branch_name"]}
                        for r in cur.execute("SELECT id, name, branch_name FROM restaurants").fetchall()
                    ]
                )
                self._send_json(200, rows)
                return

            claims = self._require_auth()
            if not claims:
                return
            rid = int(claims["restaurant_id"])

            try:
                if path == "/auth/me":
                    user = db.run_tx(
                        lambda cur: cur.execute(
                            "SELECT u.*, r.name AS restaurant_name FROM users u LEFT JOIN restaurants r ON r.id = u.restaurant_id WHERE u.id = ?",
                            (claims["user_id"],),
                        ).fetchone()
                    )
                    self._send_json(
                        200,
                        {
                            "id": str(user["id"]),
                            "name": user["name"],
                            "email": user["email"],
                            "phone": user["phone"],
                            "role": user["role"],
                            "status": user["status"],
                            "restaurantId": str(user["restaurant_id"]),
                            "restaurantName": user["restaurant_name"],
                        },
                    )
                    return

                m = re.fullmatch(r"/tenants/(\d+)/config", path)
                if m:
                    if int(m.group(1)) != rid:
                        self._send_json(403, {"detail": "Cross-tenant access denied"})
                        return
                    cfg = db.run_tx(
                        lambda cur: cur.execute("SELECT * FROM restaurants WHERE id = ?", (rid,)).fetchone()
                    )
                    wa = db.run_tx(
                        lambda cur: cur.execute(
                            "SELECT enabled, template_name, sender_number FROM whatsapp_configs WHERE restaurant_id = ?",
                            (rid,),
                        ).fetchone()
                    )
                    self._send_json(
                        200,
                        {
                            "id": str(cfg["id"]),
                            "name": cfg["name"],
                            "branchName": cfg["branch_name"],
                            "address": cfg["address"],
                            "phone": cfg["phone"],
                            "currencySymbol": cfg["currency_symbol"],
                            "serviceChargeRate": 0,
                            "packagingCharge": 0,
                            "whatsapp": {
                                "enabled": bool(wa["enabled"]) if wa else False,
                                "templateName": wa["template_name"] if wa else None,
                                "senderMetadata": {"senderNumber": wa["sender_number"]} if wa else None,
                            },
                        },
                    )
                    return

                m = re.fullmatch(r"/tenants/(\d+)/tables", path)
                if m:
                    if int(m.group(1)) != rid:
                        self._send_json(403, {"detail": "Cross-tenant access denied"})
                        return
                    self._send_json(200, service.get_tables(rid))
                    return

                if path == "/tables":
                    self._send_json(200, service.get_tables(rid))
                    return

                m = re.fullmatch(r"/tenants/(\d+)/categories", path)
                if m:
                    if int(m.group(1)) != rid:
                        self._send_json(403, {"detail": "Cross-tenant access denied"})
                        return
                    cats = db.run_tx(
                        lambda cur: [
                            {
                                "id": str(r["id"]),
                                "restaurantId": str(r["restaurant_id"]),
                                "name": r["name"],
                                "sortOrder": int(r["sort_order"]),
                            }
                            for r in cur.execute(
                                "SELECT * FROM categories WHERE restaurant_id = ? ORDER BY sort_order",
                                (rid,),
                            ).fetchall()
                        ]
                    )
                    self._send_json(200, cats)
                    return

                m = re.fullmatch(r"/tenants/(\d+)/menu-items", path)
                if m:
                    if int(m.group(1)) != rid:
                        self._send_json(403, {"detail": "Cross-tenant access denied"})
                        return
                    items = db.run_tx(
                        lambda cur: [
                            {
                                "id": str(r["id"]),
                                "restaurantId": str(r["restaurant_id"]),
                                "code": r["code"],
                                "name": r["name"],
                                "categoryId": str(r["category_id"]),
                                "category": r["category_name"],
                                "price": float(r["price"]),
                                "isVeg": bool(r["is_veg"]),
                                "isAvailable": bool(r["is_available"]),
                            }
                            for r in cur.execute(
                                """
                                SELECT m.*, c.name AS category_name
                                FROM menu_items m
                                JOIN categories c ON c.id = m.category_id
                                WHERE m.restaurant_id = ?
                                """,
                                (rid,),
                            ).fetchall()
                        ]
                    )
                    self._send_json(200, items)
                    return

                m = re.fullmatch(r"/tables/([^/]+)/customers", path)
                if m:
                    self._send_json(200, service.get_table_customers(rid, m.group(1)))
                    return

                m = re.fullmatch(r"/customers/([^/]+)/bill", path)
                if m:
                    self._send_json(200, service.get_customer_bill(rid, m.group(1)))
                    return

                m = re.fullmatch(r"/customers/([^/]+)/orders", path)
                if m:
                    orders = db.run_tx(
                        lambda cur: service._fetch_orders_for_session_tx(cur, rid, m.group(1))
                    )
                    self._send_json(200, orders)
                    return

                m = re.fullmatch(r"/bills/([^/]+)/receipt-status", path)
                if m:
                    self._send_json(200, service.get_bill_receipt_status(rid, m.group(1)))
                    return

                self._send_json(404, {"detail": "Not found"})
            except PermissionError as pe:
                self._send_json(403, {"detail": str(pe)})
            except ValueError as ve:
                self._send_json(400, {"detail": str(ve)})

        def do_POST(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path
            body = self._read_json()

            if path in ("/auth/login", "/auth/waiter/login"):
                user = db.run_tx(
                    lambda cur: cur.execute(
                        "SELECT u.*, r.name AS restaurant_name FROM users u LEFT JOIN restaurants r ON r.id = u.restaurant_id WHERE (u.email = ? OR u.phone = ?) AND u.password_hash = ?",
                        (body.get("email", ""), body.get("phone", ""), hash_password(body.get("password", ""))),
                    ).fetchone()
                )
                if not user:
                    self._send_json(401, {"detail": "Invalid credentials"})
                    return
                if user["status"] == "PENDING":
                    self._send_json(403, {"detail": "Account pending admin approval"})
                    return
                token = sign_jwt(
                    {
                        "user_id": user["id"],
                        "restaurant_id": user["restaurant_id"],
                        "role": user["role"],
                        "exp": time.time() + 86400,
                    }
                )
                self._send_json(
                    200,
                    {
                        "token": token,
                        "user": {
                            "id": str(user["id"]),
                            "name": user["name"],
                            "email": user["email"],
                            "phone": user["phone"],
                            "role": user["role"],
                            "status": user["status"],
                            "restaurantId": str(user["restaurant_id"]),
                            "restaurantName": user["restaurant_name"],
                        },
                    },
                )
                return

            claims = self._require_auth()
            if not claims:
                return
            rid = int(claims["restaurant_id"])

            try:
                m = re.fullmatch(r"/tables/([^/]+)/customers", path)
                if m:
                    res = service.create_customer_session(rid, m.group(1), body.get("phone", ""))
                    self._send_json(201, res)
                    return

                m = re.fullmatch(r"/customers/([^/]+)/orders", path)
                if m:
                    idem = self.headers.get("Idempotency-Key") or body.get("idempotency_key")
                    res = service.create_customer_order(
                        rid,
                        m.group(1),
                        body.get("items", []),
                        idempotency_key=idem,
                        order_type=body.get("order_type", "DINE_IN"),
                        is_ac=bool(body.get("is_ac", False)),
                    )
                    self._send_json(201, res)
                    return

                m = re.fullmatch(r"/customers/([^/]+)/settle", path)
                if m:
                    res = service.settle_customer_session(
                        rid,
                        m.group(1),
                        payment_method=body.get("payment_method", "Cash"),
                        amount_paid=body.get("amount_paid"),
                        settled_by=claims["user_id"],
                    )
                    self._send_json(200, res)
                    return

                m = re.fullmatch(r"/bills/([^/]+)/send-receipt", path)
                if m:
                    idem = self.headers.get("Idempotency-Key") or body.get("idempotency_key")
                    res = service.send_bill_receipt(
                        rid,
                        m.group(1),
                        phone=body.get("phone"),
                        idempotency_key=idem,
                    )
                    self._send_json(200, res)
                    return

                self._send_json(404, {"detail": "Not found"})
            except PermissionError as pe:
                self._send_json(403, {"detail": str(pe)})
            except ValueError as ve:
                self._send_json(400, {"detail": str(ve)})

        def do_PATCH(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path
            body = self._read_json()

            claims = self._require_auth()
            if not claims:
                return
            rid = int(claims["restaurant_id"])

            try:
                m = re.fullmatch(r"/customers/([^/]+)/phone", path)
                if m:
                    res = service.update_customer_phone(rid, m.group(1), body.get("phone", ""))
                    self._send_json(200, res)
                    return
                self._send_json(404, {"detail": "Not found"})
            except PermissionError as pe:
                self._send_json(403, {"detail": str(pe)})
            except ValueError as ve:
                self._send_json(400, {"detail": str(ve)})

    return ThreadingHTTPServer((host, port), Handler)
