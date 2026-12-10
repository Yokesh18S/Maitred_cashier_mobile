"""
Integration Test Suite for Multi-Customer Table Management, Independent Bills,
Tax-Free Calculation, Multi-Tenant Isolation, Concurrency, and Automatic WhatsApp Delivery.
Executes ALL 11 mandatory scenarios over live HTTP + transactional SQLite.
"""

from __future__ import annotations

import json
import os
import sys
import threading
import unittest
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from server import (
    PosDatabase,
    PosService,
    WhatsAppDispatchOutcome,
    create_app_server,
    hash_password,
)


def seed_database(db: PosDatabase) -> None:
    def _tx(cur):
        # Two independent hotels (Tenant A = 1, Tenant B = 2)
        cur.execute(
            "INSERT INTO restaurants (id, name, branch_name, currency_symbol, service_charge_rate) VALUES (1, 'Hotel Sunrise', 'Main Branch', '₹', 5.0)"
        )
        cur.execute(
            "INSERT INTO restaurants (id, name, branch_name, currency_symbol, service_charge_rate) VALUES (2, 'Ocean Breeze Hotel', 'Beach Road', '$', 10.0)"
        )
        cur.execute(
            "INSERT INTO whatsapp_configs (restaurant_id, enabled, template_name, sender_number, waba_token_secret) VALUES (1, 1, 'pos_receipt', '+919000000001', 'SERVER_SECRET_A')"
        )
        cur.execute(
            "INSERT INTO whatsapp_configs (restaurant_id, enabled, template_name, sender_number, waba_token_secret) VALUES (2, 1, 'pos_receipt', '+15550000002', 'SERVER_SECRET_B')"
        )

        # Staff users
        cur.execute(
            "INSERT INTO users (id, restaurant_id, name, email, phone, password_hash, role, status) VALUES (1, 1, 'Waiter A', 'waitera@hotel1.test', '9111111111', ?, 'WAITER', 'ACTIVE')",
            (hash_password("pass1"),),
        )
        cur.execute(
            "INSERT INTO users (id, restaurant_id, name, email, phone, password_hash, role, status) VALUES (2, 2, 'Waiter B', 'waiterb@hotel2.test', '9222222222', ?, 'WAITER', 'ACTIVE')",
            (hash_password("pass2"),),
        )

        # 15 tables for Restaurant 1, 5 tables for Restaurant 2
        for i in range(1, 16):
            cur.execute(
                "INSERT INTO tables (restaurant_id, table_number, capacity, section, is_ac, status) VALUES (1, ?, 4, ?, ?, 'VACANT')",
                (str(i), "AC" if i <= 5 else "Regular", 1 if i <= 5 else 0),
            )
        for i in range(1, 6):
            cur.execute(
                "INSERT INTO tables (restaurant_id, table_number, capacity, section, is_ac, status) VALUES (2, ?, 4, 'Main', 0, 'VACANT')",
                (str(i),),
            )

        # Menu categories & items
        cur.execute("INSERT INTO categories (id, restaurant_id, name, sort_order) VALUES (1, 1, 'Tiffin & Beverages', 1)")
        cur.execute("INSERT INTO categories (id, restaurant_id, name, sort_order) VALUES (2, 2, 'Mains', 1)")

        cur.execute("INSERT INTO menu_items (id, restaurant_id, category_id, code, name, price) VALUES (101, 1, 1, '101', 'Masala Dosa', 60.0)")
        cur.execute("INSERT INTO menu_items (id, restaurant_id, category_id, code, name, price) VALUES (102, 1, 1, '102', 'Idly', 35.0)")
        cur.execute("INSERT INTO menu_items (id, restaurant_id, category_id, code, name, price) VALUES (103, 1, 1, '103', 'Coffee', 20.0)")
        cur.execute("INSERT INTO menu_items (id, restaurant_id, category_id, code, name, price) VALUES (104, 1, 1, '104', 'Vada', 15.0)")

        cur.execute("INSERT INTO menu_items (id, restaurant_id, category_id, code, name, price) VALUES (201, 2, 2, '201', 'Pasta', 12.0)")

    db.run_tx(_tx)


class PosScenarioTests(unittest.TestCase):
    def setUp(self) -> None:
        self.db = PosDatabase(":memory:")
        seed_database(self.db)
        self.fail_next_wa = False
        self.dispatched_wa: list[dict] = []

        def mock_wa_sender(payload: dict) -> WhatsAppDispatchOutcome:
            if self.fail_next_wa:
                self.fail_next_wa = False
                return WhatsAppDispatchOutcome("FAILED", None, "Simulated Meta Cloud API timeout")
            self.dispatched_wa.append(payload)
            return WhatsAppDispatchOutcome("SENT", f"wamid.{len(self.dispatched_wa)}", None)

        self.service = PosService(self.db, wa_sender=mock_wa_sender)
        self.server = create_app_server(self.db, self.service, host="127.0.0.1", port=0)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

        self.token_a = self._login("9111111111", "pass1")
        self.token_b = self._login("9222222222", "pass2")

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()

    def _req(self, method: str, path: str, body=None, token: str | None = None, headers: dict | None = None):
        url = f"http://127.0.0.1:{self.port}{path}"
        req_headers = {"Accept": "application/json"}
        data = None
        if body is not None:
            req_headers["Content-Type"] = "application/json"
            data = json.dumps(body).encode("utf-8")
        if token:
            req_headers["Authorization"] = f"Bearer {token}"
        if headers:
            req_headers.update(headers)
        req = urllib.request.Request(url, data=data, method=method, headers=req_headers)
        try:
            with urllib.request.urlopen(req, timeout=5) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as he:
            return he.code, json.loads(he.read().decode("utf-8"))

    def _login(self, phone: str, password: str) -> str:
        code, data = self._req("POST", "/auth/waiter/login", {"phone": phone, "password": password})
        self.assertEqual(code, 200)
        return data["token"]

    def _get_table_id(self, token: str, table_number: str) -> str:
        code, tables = self._req("GET", "/tables", token=token)
        self.assertEqual(code, 200)
        return next(t["id"] for t in tables if t["tableNumber"] == table_number)

    def test_01_to_09_multi_customer_independent_bills_tax_free_and_whatsapp(self) -> None:
        # Verify 15 tables dynamically loaded for Restaurant A
        code, tables = self._req("GET", "/tables", token=self.token_a)
        self.assertEqual(code, 200)
        self.assertEqual(len(tables), 15)
        t1_id = self._get_table_id(self.token_a, "1")

        # TEST 1: Two customers at one table (also verify duplicate phone number is allowed if separate session!)
        c1_code, cust_a = self._req("POST", f"/tables/{t1_id}/customers", {"phone": "9876543210"}, self.token_a)
        c2_code, cust_b = self._req("POST", f"/tables/{t1_id}/customers", {"phone": "9876543211"}, self.token_a)
        self.assertEqual(c1_code, 201)
        self.assertEqual(c2_code, 201)
        self.assertNotEqual(cust_a["id"], cust_b["id"])
        self.assertNotEqual(cust_a["runningBillId"], cust_b["runningBillId"])

        # TEST 2: Independent ordering (Customer A: 2 Masala Dosa = 120; Customer B: 1 Idly = 35)
        s_a, _ = self._req(
            "POST",
            f"/customers/{cust_a['id']}/orders",
            {"items": [{"menuItemId": "101", "quantity": 2}]},
            self.token_a,
        )
        s_b, _ = self._req(
            "POST",
            f"/customers/{cust_b['id']}/orders",
            {"items": [{"menuItemId": "102", "quantity": 1}]},
            self.token_a,
        )
        self.assertEqual(s_a, 201)
        self.assertEqual(s_b, 201)

        _, bill_a = self._req("GET", f"/customers/{cust_a['id']}/bill", token=self.token_a)
        _, bill_b = self._req("GET", f"/customers/{cust_b['id']}/bill", token=self.token_a)
        self.assertEqual([i["name"] for i in bill_a["items"]], ["Masala Dosa"])
        self.assertEqual([i["name"] for i in bill_b["items"]], ["Idly"])
        self.assertEqual(bill_a["totalAmount"], 120.0)
        self.assertEqual(bill_b["totalAmount"], 35.0)

        # TEST 3 & TEST 8: Additional KOT round for Customer A (1 Coffee = 20, 1 Vada = 15) + Tax-free verification
        s_a2, kot2 = self._req(
            "POST",
            f"/customers/{cust_a['id']}/orders",
            {"items": [{"menuItemId": "103", "quantity": 1}, {"menuItemId": "104", "quantity": 1}]},
            self.token_a,
        )
        self.assertEqual(s_a2, 201)
        self.assertEqual(kot2["kotRound"], 2)

        _, bill_a_after = self._req("GET", f"/customers/{cust_a['id']}/bill", token=self.token_a)
        self.assertEqual(bill_a_after["session"]["runningBillId"], cust_a["runningBillId"])
        self.assertEqual(len(bill_a_after["session"]["orders"]), 2)
        self.assertEqual(bill_a_after["subtotal"], 155.0)
        self.assertEqual(bill_a_after["taxAmount"], 0.0)
        self.assertEqual(bill_a_after["serviceChargeAmount"], 0.0)
        self.assertEqual(bill_a_after["totalAmount"], 155.0)

        # Verify Customer B unaffected
        _, bill_b_check = self._req("GET", f"/customers/{cust_b['id']}/bill", token=self.token_a)
        self.assertEqual(bill_b_check["totalAmount"], 35.0)

        # TEST 4: Third customer at the same table (even sharing Customer A's phone number!)
        c3_code, cust_c = self._req("POST", f"/tables/{t1_id}/customers", {"phone": "9876543210"}, self.token_a)
        self.assertEqual(c3_code, 201)
        self.assertNotEqual(cust_c["id"], cust_a["id"])
        self._req(
            "POST",
            f"/customers/{cust_c['id']}/orders",
            {"items": [{"menuItemId": "103", "quantity": 2}]},
            self.token_a,
        )
        _, bill_c = self._req("GET", f"/customers/{cust_c['id']}/bill", token=self.token_a)
        self.assertEqual(bill_c["totalAmount"], 40.0)

        # TEST 5: Independent settlement of Customer A
        settle_code, settled_a = self._req(
            "POST",
            f"/customers/{cust_a['id']}/settle",
            {"payment_method": "UPI", "amount_paid": 155.0},
            self.token_a,
        )
        self.assertEqual(settle_code, 200)
        self.assertFalse(settled_a["tableFreed"])
        self.assertEqual(settled_a["session"]["billStatus"], "CLOSED")
        self.assertEqual(settled_a["receiptDeliveryStatus"], "SENT")

        # Verify Customer B and C remain RUNNING and table remains OCCUPIED
        _, active_customers = self._req("GET", f"/tables/{t1_id}/customers", token=self.token_a)
        self.assertEqual({c["id"] for c in active_customers}, {cust_b["id"], cust_c["id"]})
        _, tables_mid = self._req("GET", "/tables", token=self.token_a)
        t1_mid = next(t for t in tables_mid if t["id"] == t1_id)
        self.assertEqual(t1_mid["status"], "OCCUPIED")
        self.assertEqual(t1_mid["activeBillCount"], 2)

        # TEST 7: Phone number correction on Customer B before settlement (must not alter Customer C!)
        patch_code, patched_b = self._req(
            "PATCH",
            f"/customers/{cust_b['id']}/phone",
            {"phone": "9998887776"},
            self.token_a,
        )
        self.assertEqual(patch_code, 200)
        self.assertEqual(patched_b["customerPhone"], "9998887776")
        _, bill_c_phone_check = self._req("GET", f"/customers/{cust_c['id']}/bill", token=self.token_a)
        self.assertEqual(bill_c_phone_check["session"]["customerPhone"], "9876543210")

        # TEST 6: Settle Customer B -> WhatsApp receipt goes ONLY to 9998887776 with ONLY Customer B's items (tax-free)
        settle_b_code, settled_b = self._req(
            "POST",
            f"/customers/{cust_b['id']}/settle",
            {"payment_method": "Cash", "amount_paid": 50.0},
            self.token_a,
        )
        self.assertEqual(settle_b_code, 200)
        self.assertFalse(settled_b["tableFreed"])
        last_pdf = self.dispatched_wa[-1]
        self.assertEqual(last_pdf["recipient_phone"], "9998887776")
        self.assertEqual([i["name"] for i in last_pdf["items"]], ["Idly"])
        self.assertEqual(last_pdf["tax_amount"], 0.0)
        self.assertEqual(last_pdf["service_charge_amount"], 0.0)
        self.assertEqual(last_pdf["total_amount"], 35.0)

        # Also test WhatsApp failure -> bill stays CLOSED, then idempotent retry succeeds
        self.fail_next_wa = True
        settle_c_code, settled_c = self._req(
            "POST",
            f"/customers/{cust_c['id']}/settle",
            {"payment_method": "Card", "amount_paid": 40.0},
            self.token_a,
        )
        self.assertEqual(settle_c_code, 200)
        self.assertEqual(settled_c["session"]["billStatus"], "CLOSED")
        self.assertEqual(settled_c["receiptDeliveryStatus"], "FAILED")
        # TEST 9: Table becomes VACANT only after third (last) customer settles!
        self.assertTrue(settled_c["tableFreed"])

        _, tables_end = self._req("GET", "/tables", token=self.token_a)
        t1_end = next(t for t in tables_end if t["id"] == t1_id)
        self.assertEqual(t1_end["status"], "VACANT")
        self.assertEqual(t1_end["activeBillCount"], 0)

        # Retry WhatsApp receipt
        retry_code, retry_res = self._req(
            "POST",
            f"/bills/{settled_c['billId']}/send-receipt",
            {"phone": "9876543210", "idempotency_key": f"wa_{settled_c['billId']}"},
            self.token_a,
        )
        self.assertEqual(retry_code, 200)
        self.assertEqual(retry_res["status"], "SENT")

    def test_10_multi_tenant_isolation(self) -> None:
        _, tables_a = self._req("GET", "/tables", token=self.token_a)
        _, tables_b = self._req("GET", "/tables", token=self.token_b)
        self.assertEqual(len(tables_a), 15)
        self.assertEqual(len(tables_b), 5)

        t1_a_id = tables_a[0]["id"]
        _, cust_a = self._req("POST", f"/tables/{t1_a_id}/customers", {"phone": "9876543210"}, self.token_a)

        # Restaurant B staff attempting to read Restaurant A table, bill, or config must be rejected (403)
        c_tbl, _ = self._req("GET", f"/tables/{t1_a_id}/customers", token=self.token_b)
        c_bill, _ = self._req("GET", f"/customers/{cust_a['id']}/bill", token=self.token_b)
        c_cfg, _ = self._req("GET", "/tenants/1/config", token=self.token_b)
        self.assertEqual(c_tbl, 403)
        self.assertEqual(c_bill, 403)
        self.assertEqual(c_cfg, 403)

    def test_11_concurrent_kot_submissions_same_table(self) -> None:
        t2_id = self._get_table_id(self.token_a, "2")
        _, cust_1 = self._req("POST", f"/tables/{t2_id}/customers", {"phone": "9000000001"}, self.token_a)
        _, cust_2 = self._req("POST", f"/tables/{t2_id}/customers", {"phone": "9000000002"}, self.token_a)

        def submit_orders(cust_id: str, item_id: str, qty: int, tag: str):
            return self._req(
                "POST",
                f"/customers/{cust_id}/orders",
                {"items": [{"menuItemId": item_id, "quantity": qty}], "idempotency_key": tag},
                self.token_a,
            )

        with ThreadPoolExecutor(max_workers=6) as pool:
            futures = [
                pool.submit(submit_orders, cust_1["id"], "101", 1, f"c1_r{i}")
                for i in range(5)
            ] + [
                pool.submit(submit_orders, cust_2["id"], "102", 1, f"c2_r{i}")
                for i in range(5)
            ]
            results = [f.result() for f in futures]

        for status_code, _ in results:
            self.assertEqual(status_code, 201)

        _, bill_1 = self._req("GET", f"/customers/{cust_1['id']}/bill", token=self.token_a)
        _, bill_2 = self._req("GET", f"/customers/{cust_2['id']}/bill", token=self.token_a)

        self.assertEqual(len(bill_1["session"]["orders"]), 5)
        self.assertEqual(len(bill_2["session"]["orders"]), 5)
        self.assertEqual(bill_1["totalAmount"], 300.0)  # 5 * Masala Dosa (60)
        self.assertEqual(bill_2["totalAmount"], 175.0)  # 5 * Idly (35)
        self.assertTrue(all(i["name"] == "Masala Dosa" for i in bill_1["items"]))
        self.assertTrue(all(i["name"] == "Idly" for i in bill_2["items"]))


if __name__ == "__main__":
    unittest.main(verbosity=2)
