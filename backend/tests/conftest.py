"""Shared fixtures: isolated temp APPDATA + SQLite file per test session.

Env must be set before importing app modules (database/engine bind at import).
"""
import os
import sys
import tempfile
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))

_TMP = tempfile.mkdtemp(prefix="gst-tests-")
os.environ["APPDATA"] = os.path.join(_TMP, "AppData")
os.environ["DATABASE_URL"] = "sqlite:///" + os.path.join(_TMP, "test.db").replace("\\", "/")
os.environ.pop("SYNC_ACCOUNTS", None)

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal, engine  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Base, User  # noqa: E402
from app.security import hash_password  # noqa: E402

Base.metadata.create_all(bind=engine)

H = {"X-Requested-With": "XMLHttpRequest"}


def login(email, password):
    c = TestClient(app)
    r = c.post("/api/auth/login", json={"email": email, "password": password}, headers=H)
    assert r.status_code == 200, r.text
    return c


@pytest.fixture(scope="session")
def raw_client():
    return TestClient(app)


@pytest.fixture(scope="session")
def admin(raw_client):
    r = raw_client.post("/api/setup/admin", json={
        "setup_token": "", "full_name": "Test Admin",
        "email": "boss@firm.in", "password": "Secret123",
    }, headers=H)
    assert r.status_code == 201, r.text
    return raw_client


@pytest.fixture(scope="session")
def db_session():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


@pytest.fixture(scope="session")
def service(admin):
    r = admin.post("/api/services/", json={"name": "GSTR-1", "frequency": "Monthly", "due_day": 11}, headers=H)
    assert r.status_code == 201, r.text
    return r.json()


@pytest.fixture(scope="session")
def client_record(admin, service):
    r = admin.post("/api/clients/", json={
        "client_name": "Acme Traders", "business_name": "Acme",
        "phone": "9876500001", "email": "a@b.com", "religion": "Hinduism",
        "date_of_birth": "1990-12-20", "service_ids": [service["id"]],
    }, headers=H)
    assert r.status_code == 201, r.text
    return r.json()
