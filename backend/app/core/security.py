from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

import jwt
from argon2 import PasswordHasher, Type
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError
from jwt import InvalidTokenError

from app.core.config import Settings


class TokenError(Exception):
    """Raised when an access token is missing, malformed, expired, or invalid."""


def build_password_hasher(settings: Settings) -> PasswordHasher:
    """Construct an Argon2id hasher configured from application settings."""
    return PasswordHasher(
        time_cost=settings.argon2_time_cost,
        memory_cost=settings.argon2_memory_cost,
        parallelism=settings.argon2_parallelism,
        type=Type.ID,
    )


def hash_password(password: str, settings: Settings) -> str:
    """Hash a plaintext password using Argon2id."""
    hasher = build_password_hasher(settings)
    return hasher.hash(password)


def verify_password(password: str, password_hash: str, settings: Settings) -> bool:
    """Verify a plaintext password against an Argon2id hash in constant time."""
    if not password or not password_hash:
        return False
    hasher = build_password_hasher(settings)
    try:
        return hasher.verify(password_hash, password)
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def password_needs_rehash(password_hash: str, settings: Settings) -> bool:
    """Return True if an existing Argon2 hash should be upgraded to current cost parameters."""
    hasher = build_password_hasher(settings)
    try:
        return hasher.check_needs_rehash(password_hash)
    except (InvalidHashError, VerificationError):
        return False


def create_access_token(
    *,
    user_id: UUID,
    role: str,
    settings: Settings,
    expires_delta: timedelta | None = None,
) -> tuple[str, int]:
    """Sign a short-lived JWT access token. Returns (token, expires_in_seconds)."""
    now = datetime.now(UTC)
    ttl = expires_delta or timedelta(minutes=settings.jwt_access_token_expire_minutes)
    exp = now + ttl

    payload: dict[str, Any] = {
        "sub": str(user_id),
        "role": role,
        "iss": settings.jwt_issuer,
        "aud": settings.jwt_audience,
        "iat": int(now.timestamp()),
        "nbf": int(now.timestamp()),
        "exp": int(exp.timestamp()),
        "jti": str(uuid4()),
    }

    token = jwt.encode(
        payload,
        settings.jwt_secret_key.get_secret_value(),
        algorithm=settings.jwt_algorithm,
    )
    return token, int(ttl.total_seconds())


def decode_access_token(token: str, settings: Settings) -> dict[str, Any]:
    """Validate signature, algorithm allowlist, expiry, issuer, and audience claims."""
    if not token or not isinstance(token, str):
        raise TokenError("Access token is missing.")

    try:
        claims = jwt.decode(
            token,
            settings.jwt_secret_key.get_secret_value(),
            algorithms=[settings.jwt_algorithm],
            issuer=settings.jwt_issuer,
            audience=settings.jwt_audience,
            options={"require": ["sub", "exp", "iat", "iss", "aud"]},
        )
    except InvalidTokenError as exc:
        raise TokenError("Invalid or expired access token.") from exc

    # Ensure subject is a valid UUID string.
    try:
        UUID(str(claims["sub"]))
    except (ValueError, KeyError, TypeError) as exc:
        raise TokenError("Token subject is invalid.") from exc

    return claims
