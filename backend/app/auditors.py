from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.database import SessionLocal
from app.models import Auditor, Expense
from app.schemas import AuditorCreate, AuditorPaymentCreate, AuditorResponse

router = APIRouter(prefix="/api/auditors", tags=["Auditors"])


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


@router.get("/", response_model=list[AuditorResponse])
def list_auditors(db: Session = Depends(get_db)):
    return db.query(Auditor).order_by(Auditor.name).all()


@router.post("/", response_model=AuditorResponse, status_code=201)
def create_auditor(data: AuditorCreate, db: Session = Depends(get_db)):
    auditor = Auditor(**data.model_dump())
    db.add(auditor)
    db.commit()
    db.refresh(auditor)
    return auditor


@router.put("/{auditor_id}", response_model=AuditorResponse)
def update_auditor(
    auditor_id: int,
    data: AuditorCreate,
    db: Session = Depends(get_db),
):
    auditor = db.query(Auditor).filter(Auditor.id == auditor_id).first()
    if not auditor:
        raise HTTPException(status_code=404, detail="Auditor not found")

    for field, value in data.model_dump().items():
        setattr(auditor, field, value)

    db.commit()
    db.refresh(auditor)
    return auditor


@router.get("/{auditor_id}/payments")
def list_auditor_payments(auditor_id: int, db: Session = Depends(get_db)):
    auditor = db.query(Auditor).filter(Auditor.id == auditor_id).first()
    if not auditor:
        raise HTTPException(status_code=404, detail="Auditor not found")
    rows = (
        db.query(Expense)
        .filter(Expense.auditor_id == auditor_id, Expense.category == "Auditor fee")
        .order_by(Expense.expense_date.desc(), Expense.id.desc())
        .all()
    )
    return [
        {
            "id": row.id,
            "auditor_id": row.auditor_id,
            "auditor_name": auditor.name,
            "amount": float(row.amount),
            "payment_date": row.expense_date,
            "method": row.method,
            "reference": row.reference,
            "notes": row.notes,
            "description": row.description,
        }
        for row in rows
    ]


@router.post("/{auditor_id}/payments", status_code=201)
def create_auditor_payment(auditor_id: int, data: AuditorPaymentCreate, db: Session = Depends(get_db)):
    auditor = db.query(Auditor).filter(Auditor.id == auditor_id).first()
    if not auditor:
        raise HTTPException(status_code=404, detail="Auditor not found")
    expense = Expense(
        category="Auditor fee",
        description=f"Auditor fee - {auditor.name}",
        amount=data.amount,
        expense_date=data.payment_date,
        method=data.method,
        auditor_id=auditor_id,
        reference=data.reference,
        notes=data.notes,
    )
    db.add(expense)
    db.commit()
    db.refresh(expense)
    return {
        "id": expense.id,
        "auditor_id": auditor_id,
        "auditor_name": auditor.name,
        "amount": float(expense.amount),
        "payment_date": expense.expense_date,
        "method": expense.method,
        "reference": expense.reference,
        "notes": expense.notes,
        "description": expense.description,
    }


@router.delete("/{auditor_id}/payments/{payment_id}", status_code=204)
def delete_auditor_payment(auditor_id: int, payment_id: int, db: Session = Depends(get_db)):
    row = db.query(Expense).filter(
        Expense.id == payment_id,
        Expense.auditor_id == auditor_id,
        Expense.category == "Auditor fee",
    ).first()
    if not row:
        raise HTTPException(status_code=404, detail="Payment not found")
    db.delete(row)
    db.commit()