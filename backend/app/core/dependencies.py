from collections.abc import Callable, Generator
from typing import Annotated
from uuid import UUID

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.security import TokenError, decode_access_token
from app.models.user import User, UserRole

bearer_scheme = HTTPBearer(auto_error=False)


def get_app_settings(request: Request) -> Settings:
    """Resolve the active application Settings stored on `app.state`."""
    return request.app.state.settings


def get_db(request: Request) -> Generator[Session, None, None]:
    """Yield a database session from the engine bound to `app.state`."""
    session_factory = request.app.state.session_factory
    db = session_factory()
    try:
        yield db
    finally:
        db.close()


def get_current_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_app_settings)],
) -> User:
    """Authenticate Bearer JWT and reload the live User row from PostgreSQL."""
    auth_error = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Authentication required.",
        headers={"WWW-Authenticate": "Bearer"},
    )

    if credentials is None or credentials.scheme.lower() != "bearer" or not credentials.credentials:
        raise auth_error

    try:
        claims = decode_access_token(credentials.credentials, settings)
        user_id = UUID(str(claims["sub"]))
    except (TokenError, ValueError):
        raise auth_error

    user = db.scalar(select(User).where(User.id == user_id))
    if user is None or not user.is_active:
        raise auth_error

    return user


def require_role(*allowed_roles: UserRole) -> Callable[[User], User]:
    """Return a FastAPI dependency enforcing server-side role authorization from DB state."""
    allowed_set = set(allowed_roles)

    def _check_role(current_user: Annotated[User, Depends(get_current_user)]) -> User:
        if current_user.role not in allowed_set:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not have permission to perform this action.",
            )
        return current_user

    return _check_role


require_admin = require_role(UserRole.ADMIN)
