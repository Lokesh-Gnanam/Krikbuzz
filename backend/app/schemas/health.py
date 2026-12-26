from typing import Literal

from pydantic import BaseModel


class DependencyCheck(BaseModel):
    status: Literal["ok", "error", "disabled"]
    detail: str | None = None


class HealthResponse(BaseModel):
    status: Literal["ok", "degraded"]
    service: str
    environment: str
    database: DependencyCheck
    redis: DependencyCheck
