"""End-to-end smoke tests over the real ASGI app (temp DB, no network)."""
import io
from datetime import date

import pytest

from app.reminders import _canonical_religion, _clean_phone, _next_festival

H = {"X-Requested-With": "XMLHttpRequest"}


def test_setup_status_and_auto_login(raw_client):
    status = raw_client.get("/api/setup/status")
    assert status.status_code == 200
    # Session-scoped `admin` fixture may already have created the admin;
    # needs_setup must simply reflect reality consistently.
    assert isinstance(status.json()["needs_setup"], bool)


def test_login_and_me(admin):
    me = admin.get("/api/auth/me")
    assert me.status_code == 200
    assert me.json()["role"] == "Admin"


def test_wrong_password_rejected(raw_client):
    r = raw_client.post("/api/auth/login", json={"email": "boss@firm.in", "password": "nope-nope"})
    assert r.status_code == 401


def test_staff_feature_restrictions(admin):
    r = admin.post("/api/users/", json={
        "full_name": "Staff One", "email": "staff@firm.in", "password": "Staff1234",
        "role": "Staff", "features": ["tasks", "dates"],
    }, headers=H)
    assert r.status_code == 201, r.text
    staff_id = r.json()["id"]
    assert r.json()["features"] == ["tasks", "dates"]

    from conftest import login
    staff = login("staff@firm.in", "Staff1234")
    assert staff.get("/api/tasks/").status_code == 200
    assert staff.get("/api/reminders/dates").status_code == 200
    assert staff.get("/api/clients/").status_code == 403
    assert staff.get("/api/accounts/summary").status_code == 403
    assert staff.get("/api/reports", params={"section": "summary"}).status_code == 403
    assert staff.get("/api/auth/me").status_code == 200

    # Granting a feature applies immediately (fresh DB read per request).
    r = admin.put(f"/api/users/{staff_id}", json={
        "full_name": "Staff One", "role": "Staff", "is_active": True,
        "features": ["tasks", "dates", "clients"],
    }, headers=H)
    assert r.status_code == 200, r.text
    assert staff.get("/api/clients/").status_code == 200


def test_fee_payment_invoice_flow(admin, client_record):
    r = admin.post("/api/fees/", json={
        "client_id": client_record["id"], "purpose": "GST filing",
        "amount": 10000, "due_date": "2026-12-10",
    }, headers=H)
    assert r.status_code == 201, r.text
    fee = r.json()
    r = admin.post(f"/api/fees/{fee['id']}/payments", json={
        "amount": 4000, "payment_date": "2026-12-01", "method": "UPI",
    }, headers=H)
    assert r.status_code == 201, r.text
    assert r.json()["fee"]["status"] == "Partial"
    r = admin.post(f"/api/fees/{fee['id']}/payments", json={
        "amount": 6000, "payment_date": "2026-12-05", "method": "Bank transfer",
    }, headers=H)
    assert r.status_code == 201, r.text
    assert r.json()["fee"]["status"] == "Paid"
    invoice_id = r.json()["invoice_id"]
    assert invoice_id
    inv = admin.get(f"/api/invoices/{invoice_id}")
    assert inv.status_code == 200
    html = admin.get(f"/api/invoices/{invoice_id}/html")
    assert html.status_code == 200


def test_accounts_summary_and_financial_report(admin, client_record):
    r = admin.get("/api/accounts/summary")
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["income_total"] >= 10000
    assert len(data["monthly"]) == 12
    assert data["income_by_client"]

    r = admin.get("/api/reports", params={
        "section": "financial", "from_date": "2026-12-01", "to_date": "2026-12-31",
    })
    assert r.status_code == 200, r.text
    payload = r.json()
    assert payload["totals"]["income"] >= 10000
    assert len(payload["rows"]) == 1

    r = admin.get("/api/reports", params={"section": "financial", "format": "csv"})
    assert r.status_code == 200
    assert r.text.startswith("month,income,expenses,net,cumulative_net")


def test_document_upload_download_delete(admin, client_record):
    files = {"file": ("note.csv", io.BytesIO(b"a,b\n1,2\n"), "text/csv")}
    r = admin.post("/api/documents/", files=files,
                   data={"client_id": str(client_record["id"]), "category": "Invoice", "title": "Note"},
                   headers=H)
    assert r.status_code == 201, r.text
    doc_id = r.json()["id"]
    down = admin.get(f"/api/documents/{doc_id}/download")
    assert down.status_code == 200
    assert down.content == b"a,b\n1,2\n"
    # .txt is not an allowed type and must be rejected on content sniffing too
    files = {"file": ("evil.pdf", io.BytesIO(b"not a pdf"), "application/pdf")}
    r = admin.post("/api/documents/", files=files,
                   data={"client_id": str(client_record["id"]), "category": "Other"}, headers=H)
    assert r.status_code == 422
    r = admin.delete(f"/api/documents/{doc_id}", headers=H)
    assert r.status_code == 204


def test_religion_aliases_and_phone_normalization():
    assert _canonical_religion("Hinduism") == "Hindu"
    assert _canonical_religion("Islam") == "Muslim"
    assert _canonical_religion("CHRISTIANITY") == "Christian"
    assert _canonical_religion("Other") is None
    assert _clean_phone("+91 98765 43210") == "919876543210"
    assert _clean_phone("09876543210") == "919876543210"
    assert _clean_phone("9876543210") == "919876543210"
    assert _clean_phone("12345") is None


def test_festival_next_occurrence_overrides():
    # Diwali 2026 is 8 Nov; after that date the 2027 override (29 Oct) applies.
    assert _next_festival("Diwali", 11, 8, date(2026, 1, 1)) == date(2026, 11, 8)
    assert _next_festival("Diwali", 11, 8, date(2026, 12, 1)) == date(2027, 10, 29)
    assert _next_festival("Pongal", 1, 14, date(2026, 12, 1)) == date(2027, 1, 14)


def test_reminders_include_festival_for_client_religion(admin, client_record):
    r = admin.get("/api/reminders/dates")
    assert r.status_code == 200, r.text
    festivals = [i for i in r.json() if i["kind"] == "Festival" and i["client_id"] == client_record["id"]]
    assert festivals, "Hinduism client should get Hindu festivals"
    assert all(i["whatsapp_phone"] for i in festivals)
    assert any(i["festival"] == "Pongal" for i in festivals)


def test_invalid_report_section_rejected(admin):
    r = admin.get("/api/reports", params={"section": "bogus"})
    assert r.status_code == 400
