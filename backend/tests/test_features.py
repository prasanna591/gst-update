"""Feature tests: task assignment, activity feed, email settings, local backup."""
import io
import zipfile

H = {"X-Requested-With": "XMLHttpRequest"}


def test_team_endpoint_lists_users(admin):
    r = admin.get("/api/auth/team")
    assert r.status_code == 200, r.text
    names = [u["email"] for u in r.json()] if r.json() and "email" in r.json()[0] else [u["full_name"] for u in r.json()]
    assert any("Test Admin" in str(n) for n in names)


def test_task_assignment(admin, client_record):
    team = admin.get("/api/auth/team").json()
    assignee = team[0]
    r = admin.post("/api/tasks/", json={
        "title": "Ring client", "due_date": "2026-12-20",
        "client_id": client_record["id"], "assignee_id": assignee["id"],
    }, headers=H)
    assert r.status_code == 201, r.text
    assert r.json()["assignee_id"] == assignee["id"]
    assert r.json()["assignee_name"] == assignee["full_name"]

    listed = admin.get("/api/tasks/").json()
    mine = [t for t in listed if t["id"] == r.json()["id"]]
    assert mine and mine[0]["assignee_name"] == assignee["full_name"]

    bad = admin.post("/api/tasks/", json={
        "title": "Bad assignee", "due_date": "2026-12-20", "assignee_id": 999999,
    }, headers=H)
    assert bad.status_code == 404


def test_fee_activity_feed(admin, client_record):
    fee = admin.post("/api/fees/", json={
        "client_id": client_record["id"], "purpose": "Activity check",
        "amount": 2000, "due_date": "2026-12-10",
    }, headers=H).json()
    admin.post(f"/api/fees/{fee['id']}/payments", json={
        "amount": 2000, "payment_date": "2026-12-01", "method": "UPI",
    }, headers=H)
    r = admin.get("/api/fees/activity?limit=10")
    assert r.status_code == 200, r.text
    rows = r.json()
    assert rows and any(row["fee_id"] == fee["id"] for row in rows)


def test_email_settings_mask_password(admin):
    r = admin.get("/api/settings/email")
    assert r.status_code == 200, r.text
    assert "password" not in r.json()

    r = admin.post("/api/settings/email", json={
        "host": "smtp.example.com", "port": 587,
        "user": "office@firm.in", "password": "app-pass-1234", "from_name": "Firm",
    }, headers=H)
    assert r.status_code == 200, r.text
    assert r.json()["password_set"] is True
    assert "app-pass-1234" not in r.text

    r = admin.post("/api/settings/email/test", json={"to": "not-an-email"}, headers=H)
    # SMTP server is unreachable in tests; endpoint must fail cleanly (400/502), never 500
    assert r.status_code in (400, 502), r.text


def test_google_config_save_unit():
    import app.oauth_config as oc

    before = oc.is_configured()
    assert isinstance(before, bool)
    status = oc.save_google_config("fake123.apps.googleusercontent.com", "fake-secret")
    assert status["configured"] is True
    assert oc.client_id() == "fake123.apps.googleusercontent.com"


def test_sync_history_event_persists():
    import app.sync as sync

    sync._event("Unit test sync event")
    state = sync._state()
    assert state["history"]
    assert state["history"][0]["msg"] == "Unit test sync event"


def test_setup_google_config_blocked_after_setup(admin):
    # Once an admin exists, the first-time setup endpoints must refuse.
    r = admin.post("/api/sync/setup/google-config", json={
        "client_id": "x.apps.googleusercontent.com", "client_secret": "y",
    }, headers=H)
    assert r.status_code == 403


def test_local_backup_roundtrip(admin, client_record):
    r = admin.get("/api/backup/download")
    assert r.status_code == 200, r.text
    archive = zipfile.ZipFile(io.BytesIO(r.content))
    assert "gst_client.db" in archive.namelist()

    # Soft-delete the client, then restore the backup taken before that.
    deleted = admin.delete(f"/api/clients/{client_record['id']}", headers=H)
    assert deleted.status_code in (200, 204), deleted.text

    files = {"file": ("gst-office-backup.zip", io.BytesIO(r.content), "application/zip")}
    r = admin.post("/api/backup/restore", files=files, headers=H)
    assert r.status_code == 200, r.text

    clients = admin.get("/api/clients/").json()
    restored = [c for c in clients if c["id"] == client_record["id"]]
    assert restored and restored[0]["is_active"] is True
