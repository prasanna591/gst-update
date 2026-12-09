from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.auth import require_admin
from app.oauth_config import config_status, save_google_config

router = APIRouter(prefix="/api/oauth", tags=["OAuth"], dependencies=[Depends(require_admin)])


class GoogleConfig(BaseModel):
    client_id: str = Field(default="", max_length=300)
    client_secret: str = Field(default="", max_length=300)


@router.get("/google/config")
def get_google_config():
    return config_status()


@router.put("/google/config")
def put_google_config(data: GoogleConfig):
    try:
        return save_google_config(data.client_id, data.client_secret)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
