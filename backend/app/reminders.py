import calendar
from datetime import date, timedelta
from typing import Literal
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, model_validator
from sqlalchemy.orm import Session

from app.auth import get_db
from app.models import Client, Fee, Filing, ImportantDate, Task

router = APIRouter(prefix="/api/reminders", tags=["Reminders"])
WINDOW = 7

FESTIVALS_BY_RELIGION = {
    "Hindu": [("Pongal", 1, 14), ("Holi", 3, 4), ("Tamil New Year", 4, 14), ("Ayudha Pooja", 10, 19), ("Diwali", 11, 8)],
    "Muslim": [("Eid al-Fitr", 3, 21), ("Eid al-Adha", 5, 27), ("Muharram", 6, 26), ("Milad-un-Nabi", 8, 26)],
    "Christian": [("Christmas", 12, 25), ("Easter", 4, 5), ("New Year", 1, 1)],
    "Sikh": [("Vaisakhi", 4, 14), ("Guru Nanak Jayanti", 11, 24)],
    "Jain": [("Mahavir Jayanti", 3, 31), ("Paryushan", 8, 25)],
    "Buddhist": [("Buddha Purnima", 5, 1)],
}

# Movable lunar festivals move every year, so a fixed month/day drifts.
# Overrides use the official India (gazetted holiday) date for that year;
# years without an override fall back to the fixed month/day above.
FESTIVAL_OVERRIDES = {
    ("Holi", 2026): date(2026, 3, 4),
    ("Muharram", 2026): date(2026, 6, 26),
    ("Eid al-Fitr", 2026): date(2026, 3, 21),
    ("Eid al-Adha", 2026): date(2026, 5, 27),
    ("Milad-un-Nabi", 2026): date(2026, 8, 26),
    ("Mahavir Jayanti", 2026): date(2026, 3, 31),
    ("Buddha Purnima", 2026): date(2026, 5, 1),
    ("Ayudha Pooja", 2026): date(2026, 10, 19),
    ("Guru Nanak Jayanti", 2026): date(2026, 11, 24),
    ("Diwali", 2026): date(2026, 11, 8),
    ("Diwali", 2027): date(2027, 10, 29),
}

# Clients type religion free-text ("Hinduism", "Islam", ...). Map common
# spellings/aliases to the canonical name used in FESTIVALS_BY_RELIGION so
# festivals actually match.
RELIGION_ALIASES = {
    "hindu": "Hindu",
    "hinduism": "Hindu",
    "muslim": "Muslim",
    "islam": "Muslim",
    "islamic": "Muslim",
    "christian": "Christian",
    "christianity": "Christian",
    "catholic": "Christian",
    "protestant": "Christian",
    "sikh": "Sikh",
    "sikhism": "Sikh",
    "jain": "Jain",
    "jainism": "Jain",
    "buddhist": "Buddhist",
    "buddhism": "Buddhist",
}


def _canonical_religion(raw: str | None) -> str | None:
    if not raw:
        return None
    normalized = " ".join(raw.strip().lower().split())
    if not normalized:
        return None
    if normalized in RELIGION_ALIASES:
        return RELIGION_ALIASES[normalized]
    for alias, canonical in RELIGION_ALIASES.items():
        if normalized.startswith(alias) or f" {alias}" in normalized or normalized.endswith(f" {alias}"):
            return canonical
    return None


def _festival_date(name: str, year: int, month: int, day: int) -> date:
    override = FESTIVAL_OVERRIDES.get((name, year))
    if override:
        return override
    return date(year, month, min(day, calendar.monthrange(year, month)[1]))


def _next_festival(name: str, month: int, day: int, today: date) -> date:
    for year in (today.year, today.year + 1):
        candidate = _festival_date(name, year, month, day)
        if candidate >= today:
            return candidate
    return _festival_date(name, today.year + 2, month, day)


class DateIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    kind: Literal["Registration", "Anniversary", "Deadline", "Custom", "Company Start"] = "Custom"
    event_date: date
    repeat_yearly: bool = True
    repeat_frequency: Literal["None", "Every N days", "Monthly", "Yearly"] | None = None
    repeat_interval: int | None = Field(default=7, ge=1, le=3650)
    client_id: int | None = None
    notes: str | None = None

    @model_validator(mode="after")
    def normalize_repeat(self):
        if self.repeat_frequency is None:
            self.repeat_frequency = "Yearly" if self.repeat_yearly else "None"
        if self.repeat_frequency == "Every N days" and not self.repeat_interval:
            raise ValueError("Repeat interval is required")
        if self.repeat_frequency != "Every N days":
            self.repeat_interval = None
        self.repeat_yearly = self.repeat_frequency == "Yearly"
        return self


def next_occurrence(
    d: date,
    today: date,
    frequency: str = "Yearly",
    interval: int | None = None,
) -> date:
    if frequency == "None":
        return d

    if frequency == "Every N days":
        step = max(1, interval or 7)
        elapsed = (today - d).days
        if elapsed <= 0:
            return d
        cycles = (elapsed + step - 1) // step
        return d + timedelta(days=cycles * step)

    if frequency == "Monthly":
        def on_month(year: int, month: int) -> date:
            return date(year, month, min(d.day, calendar.monthrange(year, month)[1]))

        year, month = today.year, today.month
        candidate = on_month(year, month)
        if candidate < today:
            month += 1
            if month > 12:
                month = 1
                year += 1
            candidate = on_month(year, month)
        return candidate

    def on_year(y):
        try:
            return d.replace(year=y)
        except ValueError:                 # 29 Feb in a non-leap year
            return date(y, 3, 1)
    n = on_year(today.year)
    return n if n >= today else on_year(today.year + 1)


def _clean_phone(phone: str | None) -> str | None:
    """Normalize to wa.me digits (country code, no punctuation).

    Indian numbers typed as 98765 43210, 09876543210 or +91 98765 43210 all
    become 919876543210. Anything that cannot be a full international number
    returns None so the UI disables the button instead of opening a broken
    WhatsApp link.
    """
    if not phone:
        return None
    digits = "".join(ch for ch in str(phone) if ch.isdigit())
    if digits.startswith("00"):
        digits = digits[2:]
    if len(digits) == 11 and digits.startswith("0"):
        digits = "91" + digits[1:]
    elif len(digits) == 10:
        digits = "91" + digits
    if not (10 <= len(digits) <= 15):
        return None
    return digits


def _wish_message(item: dict) -> str:
    name = item.get("client_name") or "there"
    kind = item.get("kind") or "Custom"
    if kind == "Birthday":
        return f"Happy Birthday, {name}! Wishing you a wonderful year ahead."
    if kind == "Company Start":
        title = item.get("title") or "company anniversary"
        return f"Congratulations to {name} on {title}! Wishing continued growth and success."
    if kind == "Festival":
        festival = item.get("festival") or item.get("title") or "the festival"
        return f"Warm wishes to {name} on {festival}. May it bring happiness and prosperity."
    title = item.get("title") or "this special day"
    return f"Best wishes to {name} on {title}."


def _with_wish(item: dict, client: Client | None):
    phone = _clean_phone(client.phone if client else None)
    message = _wish_message(item)
    item["phone"] = client.phone if client else None
    item["whatsapp_phone"] = phone
    item["religion"] = client.religion if client else None
    item["whatsapp_url"] = f"https://wa.me/{phone}?text={quote(message)}" if phone else None
    item["whatsapp_message"] = message
    return item


def date_items(db: Session, today: date):
    items = []
    clients = db.query(Client).all()
    client_by_id = {c.id: c for c in clients}

    for c in clients:
        if c.date_of_birth:
            n = next_occurrence(c.date_of_birth, today)
            items.append(_with_wish({
                "key": f"b{c.id}", "id": None, "source": "birthday", "kind": "Birthday",
                "title": f"{c.client_name}'s birthday", "date": n,
                "days": (n - today).days, "client_name": c.client_name,
                "repeat_yearly": True, "repeat_frequency": "Yearly", "repeat_interval": None,
                "notes": None, "client_id": c.id, "event_date": c.date_of_birth,
            }, c))

        canonical = _canonical_religion(c.religion)
        if canonical:
            for name, month, day in FESTIVALS_BY_RELIGION.get(canonical, []):
                n = _next_festival(name, month, day, today)
                items.append(_with_wish({
                    "key": f"f{c.id}-{canonical}-{name}", "id": None, "source": "festival", "kind": "Festival",
                    "title": f"{name} wishes", "festival": name,
                    "date": n, "days": (n - today).days, "client_name": c.client_name,
                    "repeat_yearly": True, "repeat_frequency": "Yearly", "repeat_interval": None,
                    "notes": f"{canonical} festival", "client_id": c.id, "event_date": n,
                }, c))

    rows = db.query(ImportantDate).all()
    for d in rows:
        client = client_by_id.get(d.client_id)
        cname = client.client_name if client else None
        frequency = d.repeat_frequency or ("Yearly" if d.repeat_yearly else "None")
        interval = d.repeat_interval or 7
        n = next_occurrence(d.event_date, today, frequency, interval)
        items.append(_with_wish({
            "key": f"d{d.id}", "id": d.id, "source": "custom", "kind": d.kind,
            "title": d.title, "date": n, "days": (n - today).days,
            "client_name": cname, "repeat_yearly": frequency == "Yearly",
            "repeat_frequency": frequency,
            "repeat_interval": interval if frequency == "Every N days" else None,
            "notes": d.notes, "client_id": d.client_id, "event_date": d.event_date,
        }, client))
    return sorted(items, key=lambda x: (x["days"], x.get("client_name") or "", x["title"]))


@router.get("/dates")
def list_dates(db: Session = Depends(get_db)):
    return date_items(db, date.today())


@router.post("/dates", status_code=201)
def create_date(data: DateIn, db: Session = Depends(get_db)):
    if data.client_id and not db.get(Client, data.client_id):
        raise HTTPException(404, "Client not found")
    d = ImportantDate(**data.model_dump())
    db.add(d); db.commit()
    return {"id": d.id}


@router.put("/dates/{date_id}")
def update_date(date_id: int, data: DateIn, db: Session = Depends(get_db)):
    d = db.get(ImportantDate, date_id)
    if not d:
        raise HTTPException(404, "Not found")
    if data.client_id and not db.get(Client, data.client_id):
        raise HTTPException(404, "Client not found")
    for k, v in data.model_dump().items():
        setattr(d, k, v)
    db.commit()
    return {"id": d.id}


@router.delete("/dates/{date_id}", status_code=204)
def delete_date(date_id: int, db: Session = Depends(get_db)):
    d = db.get(ImportantDate, date_id)
    if not d:
        raise HTTPException(404, "Not found")
    db.delete(d); db.commit()


@router.get("/upcoming")
def upcoming(db: Session = Depends(get_db)):
    today = date.today()
    names = {c.id: c.client_name for c in db.query(Client).all()}
    out = []

    for f in db.query(Filing).filter(Filing.status != "Filed").all():
        days = (f.due_date - today).days
        if days <= WINDOW:
            out.append({"type": "Filing", "title": names.get(f.client_id, "Client"),
                        "subtitle": f"{f.return_type} · {f.period}", "days": days, "link": "/filings"})

    for f in db.query(Fee).filter(Fee.status != "Paid").all():
        days = (f.due_date - today).days
        if days <= WINDOW:
            out.append({"type": "Fee", "title": names.get(f.client_id, "Client"),
                        "subtitle": f"Fee ₹{float(f.amount - (f.paid_amount or 0)):,.0f} · {f.purpose}", "days": days, "link": "/fees"})


    for t in db.query(Task).filter(Task.is_done == False).all():
        days = (t.due_date - today).days
        if days <= 0 or (t.priority == "High" and days <= 3):
            subtitle = "Important task" if t.priority == "High" else "Task"
            if t.due_time:
                subtitle = f"{subtitle} · {t.due_time}"
            out.append({"type": "Task", "title": t.title,
                        "subtitle": subtitle,
                        "days": days, "link": "/tasks"})

    for i in date_items(db, today):
        if 0 <= i["days"] <= WINDOW:
            out.append({"type": i["kind"], "title": i["title"],
                        "subtitle": i["client_name"] or i["kind"], "days": i["days"], "link": "/dates"})

    return sorted(out, key=lambda x: x["days"])