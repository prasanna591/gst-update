from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.auth import get_db
from app.models import Auditor, Client, Expense, Fee
from app.schemas import ExpenseCreate, ExpenseResponse

router = APIRouter(prefix="/api/accounts", tags=["Accounts"])


def _expense_out(row: Expense, auditor_name: str | None = None) -> dict:
    return {
        "id": row.id,
        "category": row.category,
        "description": row.description,
        "amount": float(row.amount or 0),
        "expense_date": row.expense_date,
        "method": row.method,
        "auditor_id": row.auditor_id,
        "auditor_name": auditor_name,
        "reference": row.reference,
        "notes": row.notes,
    }


@router.get("/summary")
def summary(
    from_date: date | None = Query(default=None),
    to_date: date | None = Query(default=None),
    db: Session = Depends(get_db),
):
    fee_q = db.query(Fee)
    exp_q = db.query(Expense)
    if from_date:
        exp_q = exp_q.filter(Expense.expense_date >= from_date)
    if to_date:
        exp_q = exp_q.filter(Expense.expense_date <= to_date)

    fees = fee_q.all()
    expense_rows = exp_q.all()
    # Income = amount actually received from clients (includes partial payments).
    income_rows = []
    for f in fees:
        received = float(f.paid_amount or 0)
        received_date = f.paid_date
        if received <= 0:
            continue
        if from_date and (not received_date or received_date < from_date):
            continue
        if to_date and (not received_date or received_date > to_date):
            continue
        income_rows.append((f, received, received_date))
    income_total = sum(amount for _, amount, _ in income_rows)
    expense_total = sum(float(e.amount or 0) for e in expense_rows)

    by_category = {}
    for e in expense_rows:
        by_category[e.category] = by_category.get(e.category, 0.0) + float(e.amount or 0)

    recent_income = (
        db.query(Fee, Client.client_name)
        .join(Client, Client.id == Fee.client_id)
        .filter(Fee.paid_amount > 0)
        .order_by(Fee.paid_date.desc(), Fee.id.desc())
        .limit(8)
        .all()
    )
    recent_expenses = (
        db.query(Expense, Auditor.name)
        .outerjoin(Auditor, Auditor.id == Expense.auditor_id)
        .order_by(Expense.expense_date.desc(), Expense.id.desc())
        .limit(8)
        .all()
    )

    return {
        "income_total": income_total,
        "expense_total": expense_total,
        "net_total": income_total - expense_total,
        "income_count": len(income_rows),
        "expense_count": len(expense_rows),
        "expense_by_category": [
            {"category": k, "amount": v} for k, v in sorted(by_category.items(), key=lambda x: -x[1])
        ],
        "recent_income": [
            {
                "id": f.id,
                "client_name": name,
                "purpose": f.purpose,
                "amount": float(f.paid_amount or 0),
                "paid_date": f.paid_date,
            }
            for f, name in recent_income
        ],
        "recent_expenses": [_expense_out(e, name) for e, name in recent_expenses],
    }


@router.get("/expenses")
def list_expenses(
    category: str | None = None,
    auditor_id: int | None = None,
    from_date: date | None = Query(default=None),
    to_date: date | None = Query(default=None),
    db: Session = Depends(get_db),
):
    q = db.query(Expense, Auditor.name).outerjoin(Auditor, Auditor.id == Expense.auditor_id)
    if category:
        q = q.filter(Expense.category == category)
    if auditor_id:
        q = q.filter(Expense.auditor_id == auditor_id)
    if from_date:
        q = q.filter(Expense.expense_date >= from_date)
    if to_date:
        q = q.filter(Expense.expense_date <= to_date)
    rows = q.order_by(Expense.expense_date.desc(), Expense.id.desc()).all()
    return [_expense_out(e, name) for e, name in rows]


@router.post("/expenses", response_model=ExpenseResponse, status_code=201)
def create_expense(data: ExpenseCreate, db: Session = Depends(get_db)):
    if data.auditor_id and not db.query(Auditor).filter(Auditor.id == data.auditor_id).first():
        raise HTTPException(status_code=404, detail="Auditor not found")
    row = Expense(**data.model_dump())
    db.add(row)
    db.commit()
    db.refresh(row)
    auditor_name = None
    if row.auditor_id:
        a = db.query(Auditor).filter(Auditor.id == row.auditor_id).first()
        auditor_name = a.name if a else None
    return {**_expense_out(row, auditor_name)}


@router.put("/expenses/{expense_id}", response_model=ExpenseResponse)
def update_expense(expense_id: int, data: ExpenseCreate, db: Session = Depends(get_db)):
    row = db.query(Expense).filter(Expense.id == expense_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Expense not found")
    if data.auditor_id and not db.query(Auditor).filter(Auditor.id == data.auditor_id).first():
        raise HTTPException(status_code=404, detail="Auditor not found")
    for k, v in data.model_dump().items():
        setattr(row, k, v)
    db.commit()
    db.refresh(row)
    auditor_name = None
    if row.auditor_id:
        a = db.query(Auditor).filter(Auditor.id == row.auditor_id).first()
        auditor_name = a.name if a else None
    return {**_expense_out(row, auditor_name)}


@router.delete("/expenses/{expense_id}", status_code=204)
def delete_expense(expense_id: int, db: Session = Depends(get_db)):
    row = db.query(Expense).filter(Expense.id == expense_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Expense not found")
    db.delete(row)
    db.commit()
