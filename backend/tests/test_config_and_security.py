from datetime import UTC, datetime, timedelta
from uuid import uuid4

import jwt
import pytest
from pydantic import SecretStr, ValidationError

from app.core.config import Settings, normalize_database_url
from app.core.security import (
    TokenError,
    create_access_token,
    decode_access_token,
    hash_password,
    password_needs_rehash,
    verify_password,
)

STRONG_SECRET = "a-very-strong-test-secret-with-more-than-32-characters"


def test_normalize_database_url_converts_legacy_postgres_schemes() -> None:
    assert (
        normalize_database_url("postgres://user:pass@host:5432/db")
        == "postgresql+psycopg://user:pass@host:5432/db"
    )
    assert (
        normalize_database_url("postgresql://user:pass@host:5432/db")
        == "postgresql+psycopg://user:pass@host:5432/db"
    )
    assert (
        normalize_database_url("postgresql+psycopg://user:pass@host:5432/db")
        == "postgresql+psycopg://user:pass@host:5432/db"
    )
    assert normalize_database_url("sqlite:///./local.db") == "sqlite:///./local.db"


@pytest.mark.parametrize(
    "bad_secret",
    [
        "short",
        "CHANGE_ME_TO_A_LONG_RANDOM_SECRET_AT_LEAST_32_CHARS",
        "change_me_lowercase_placeholder_over_32_chars",
    ],
)
def test_settings_rejects_weak_or_placeholder_jwt_secret(bad_secret: str) -> None:
    with pytest.raises(ValidationError):
        Settings(
            _env_file=None,
            database_url="sqlite:///./x.db",
            jwt_secret_key=bad_secret,
        )


def test_settings_rejects_disallowed_jwt_algorithm() -> None:
    with pytest.raises(ValidationError):
        Settings(
            _env_file=None,
            database_url="sqlite:///./x.db",
            jwt_secret_key=STRONG_SECRET,
            jwt_algorithm="none",
        )


def test_settings_production_guards() -> None:
    with pytest.raises(ValidationError):
        Settings(
            _env_file=None,
            app_env="production",
            debug=True,
            database_url="postgresql://u:p@host/db",
            jwt_secret_key=STRONG_SECRET,
        )

    with pytest.raises(ValidationError):
        Settings(
            _env_file=None,
            app_env="production",
            cors_origins="*",
            database_url="postgresql://u:p@host/db",
            jwt_secret_key=STRONG_SECRET,
        )

    with pytest.raises(ValidationError):
        Settings(
            _env_file=None,
            app_env="production",
            database_url="sqlite:///./prod.db",
            jwt_secret_key=STRONG_SECRET,
        )


def test_argon2id_hashing_verification_and_rehash_check(test_settings: Settings) -> None:
    hashed = hash_password("StrongPass99", test_settings)
    assert hashed.startswith("$argon2id$")
    assert verify_password("StrongPass99", hashed, test_settings) is True
    assert verify_password("WrongPass99", hashed, test_settings) is False
    assert verify_password("", hashed, test_settings) is False
    assert verify_password("StrongPass99", "not-a-valid-hash", test_settings) is False
    assert password_needs_rehash(hashed, test_settings) is False

    stronger_settings = test_settings.model_copy(update={"argon2_time_cost": 2})
    assert password_needs_rehash(hashed, stronger_settings) is True


def test_jwt_create_and_strict_decode(test_settings: Settings) -> None:
    uid = uuid4()
    token, expires_in = create_access_token(user_id=uid, role="user", settings=test_settings)
    assert expires_in == test_settings.jwt_access_token_expire_minutes * 60

    claims = decode_access_token(token, test_settings)
    assert claims["sub"] == str(uid)
    assert claims["role"] == "user"
    assert claims["iss"] == test_settings.jwt_issuer
    assert claims["aud"] == test_settings.jwt_audience


def test_jwt_rejects_expired_tampered_wrong_aud_and_invalid_sub(test_settings: Settings) -> None:
    uid = uuid4()
    expired_token, _ = create_access_token(
        user_id=uid,
        role="user",
        settings=test_settings,
        expires_delta=timedelta(seconds=-10),
    )
    with pytest.raises(TokenError):
        decode_access_token(expired_token, test_settings)

    valid_token, _ = create_access_token(user_id=uid, role="user", settings=test_settings)
    wrong_key_settings = test_settings.model_copy(
        update={"jwt_secret_key": SecretStr("completely-different-secret-key-over-32-characters")}
    )
    with pytest.raises(TokenError):
        decode_access_token(valid_token, wrong_key_settings)

    wrong_aud = jwt.encode(
        {
            "sub": str(uid),
            "iss": test_settings.jwt_issuer,
            "aud": "other-audience",
            "iat": int(datetime.now(UTC).timestamp()),
            "exp": int((datetime.now(UTC) + timedelta(minutes=5)).timestamp()),
        },
        test_settings.jwt_secret_key.get_secret_value(),
        algorithm=test_settings.jwt_algorithm,
    )
    with pytest.raises(TokenError):
        decode_access_token(wrong_aud, test_settings)

    non_uuid_sub = jwt.encode(
        {
            "sub": "not-a-uuid",
            "iss": test_settings.jwt_issuer,
            "aud": test_settings.jwt_audience,
            "iat": int(datetime.now(UTC).timestamp()),
            "exp": int((datetime.now(UTC) + timedelta(minutes=5)).timestamp()),
        },
        test_settings.jwt_secret_key.get_secret_value(),
        algorithm=test_settings.jwt_algorithm,
    )
    with pytest.raises(TokenError):
        decode_access_token(non_uuid_sub, test_settings)
