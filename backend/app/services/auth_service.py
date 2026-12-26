from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.security import (
    create_access_token,
    hash_password,
    password_needs_rehash,
    verify_password,
)
from app.models.user import User, UserRole
from app.schemas.auth import LoginRequest, SignupRequest

# Cached dummy hash used when an email is not found to reduce login timing leakage.
_DUMMY_HASH_CACHE: dict[tuple[int, int, int], str] = {}


class AuthServiceError(Exception):
    """Base domain error for authentication workflows."""


class EmailAlreadyExistsError(AuthServiceError):
    """Raised when attempting to register with an email that already exists."""


class InvalidCredentialsError(AuthServiceError):
    """Raised when email or password does not match."""


class InactiveAccountError(AuthServiceError):
    """Raised when a deactivated user attempts to log in."""


def _get_dummy_hash(settings: Settings) -> str:
    key = (settings.argon2_time_cost, settings.argon2_memory_cost, settings.argon2_parallelism)
    if key not in _DUMMY_HASH_CACHE:
        _DUMMY_HASH_CACHE[key] = hash_password("dummy-constant-time-sentinel-1", settings)
    return _DUMMY_HASH_CACHE[key]


def register_user(db: Session, payload: SignupRequest, settings: Settings) -> tuple[User, str, int]:
    """Create a new standard user (`role=user`) and return `(user, access_token, expires_in)`."""
    existing = db.scalar(select(User.id).where(User.email == payload.email))
    if existing is not None:
        raise EmailAlreadyExistsError("An account with this email already exists.")

    # Never allow client input to elevate role on signup.
    user = User(
        email=payload.email,
        display_name=payload.display_name,
        password_hash=hash_password(payload.password, settings),
        role=UserRole.USER,
        is_active=True,
    )
    db.add(user)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise EmailAlreadyExistsError("An account with this email already exists.") from exc

    db.refresh(user)
    token, expires_in = create_access_token(user_id=user.id, role=user.role.value, settings=settings)
    return user, token, expires_in


def authenticate_user(db: Session, payload: LoginRequest, settings: Settings) -> tuple[User, str, int]:
    """Verify credentials using Argon2id and return `(user, access_token, expires_in)`."""
    user = db.scalar(select(User).where(User.email == payload.email))
    if user is None:
        verify_password(payload.password, _get_dummy_hash(settings), settings)
        raise InvalidCredentialsError("Invalid email or password.")

    if not verify_password(payload.password, user.password_hash, settings):
        raise InvalidCredentialsError("Invalid email or password.")

    if not user.is_active:
        raise InactiveAccountError("This account has been deactivated.")

    # Transparently upgrade stored hash when Argon2 cost parameters increase.
    if password_needs_rehash(user.password_hash, settings):
        user.password_hash = hash_password(payload.password, settings)
        db.add(user)
        db.commit()
        db.refresh(user)

    token, expires_in = create_access_token(user_id=user.id, role=user.role.value, settings=settings)
    return user, token, expires_in
