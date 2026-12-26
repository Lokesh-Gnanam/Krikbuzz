from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.security import create_access_token, hash_password
from app.models.user import User, UserRole


def test_signup_creates_standard_user_and_hashes_password(
    client: TestClient, db_session: Session
) -> None:
    response = client.post(
        "/api/auth/signup",
        json={
            "email": "  Alice@Example.COM ",
            "display_name": "  Alice   Smith  ",
            "password": "StrongPassword1",
        },
    )
    assert response.status_code == 201
    data = response.json()
    assert data["token_type"] == "bearer"
    assert data["access_token"]
    assert data["user"]["email"] == "alice@example.com"
    assert data["user"]["display_name"] == "Alice Smith"
    assert data["user"]["role"] == "user"
    assert "password_hash" not in data["user"]
    assert "password" not in data["user"]

    stored = db_session.scalar(select(User).where(User.email == "alice@example.com"))
    assert stored is not None
    assert stored.password_hash.startswith("$argon2id$")
    assert "StrongPassword1" not in stored.password_hash
    assert stored.role == UserRole.USER


def test_signup_blocks_role_privilege_escalation(client: TestClient) -> None:
    response = client.post(
        "/api/auth/signup",
        json={
            "email": "attacker@example.com",
            "display_name": "Attacker",
            "password": "Password123",
            "role": "admin",
        },
    )
    assert response.status_code == 422


def test_signup_rejects_duplicate_email_case_insensitively(client: TestClient) -> None:
    payload = {
        "email": "dup@example.com",
        "display_name": "First User",
        "password": "Password123",
    }
    assert client.post("/api/auth/signup", json=payload).status_code == 201
    dup_payload = {**payload, "email": "DUP@EXAMPLE.COM"}
    response = client.post("/api/auth/signup", json=dup_payload)
    assert response.status_code == 409


@pytest.mark.parametrize(
    "bad_password",
    [
        "short1",
        "onlylettersonly",
        "1234567890",
    ],
)
def test_signup_rejects_weak_passwords(client: TestClient, bad_password: str) -> None:
    response = client.post(
        "/api/auth/signup",
        json={
            "email": "weak@example.com",
            "display_name": "Weak Pass",
            "password": bad_password,
        },
    )
    assert response.status_code == 422


def test_login_success_and_error_cases(client: TestClient, user_factory) -> None:
    user_factory(email="rohit@example.com", password="Hitman264", is_active=True)

    ok_res = client.post(
        "/api/auth/login",
        json={"email": "ROHIT@EXAMPLE.COM", "password": "Hitman264"},
    )
    assert ok_res.status_code == 200
    assert ok_res.json()["user"]["email"] == "rohit@example.com"
    assert ok_res.json()["access_token"]

    bad_pw = client.post(
        "/api/auth/login",
        json={"email": "rohit@example.com", "password": "WrongPassword1"},
    )
    missing_user = client.post(
        "/api/auth/login",
        json={"email": "nobody@example.com", "password": "WrongPassword1"},
    )
    assert bad_pw.status_code == 401
    assert missing_user.status_code == 401
    assert bad_pw.json()["detail"] == missing_user.json()["detail"]

    user_factory(email="banned@example.com", password="Password123", is_active=False)
    banned_res = client.post(
        "/api/auth/login",
        json={"email": "banned@example.com", "password": "Password123"},
    )
    assert banned_res.status_code == 403


def test_login_rehashes_outdated_argon2_parameters(
    client: TestClient, db_session: Session, test_settings: Settings
) -> None:
    weaker_settings = test_settings.model_copy(
        update={"argon2_time_cost": 1, "argon2_memory_cost": 8192}
    )
    # Bump app settings so stored hash appears outdated.
    stronger_settings = test_settings.model_copy(update={"argon2_time_cost": 2})
    client.app.state.settings = stronger_settings

    old_hash = hash_password("UpgradeMe1", weaker_settings)
    user = User(
        email="upgrade@example.com",
        display_name="Upgrade User",
        password_hash=old_hash,
        role=UserRole.USER,
        is_active=True,
    )
    db_session.add(user)
    db_session.commit()

    response = client.post(
        "/api/auth/login",
        json={"email": "upgrade@example.com", "password": "UpgradeMe1"},
    )
    assert response.status_code == 200

    db_session.expire_all()
    refreshed = db_session.scalar(select(User).where(User.email == "upgrade@example.com"))
    assert refreshed is not None
    assert refreshed.password_hash != old_hash
    assert ",t=2," in refreshed.password_hash


def test_auth_me_validation_edge_cases(
    client: TestClient,
    db_session: Session,
    test_settings: Settings,
    user_factory,
    make_auth_headers,
) -> None:
    assert client.get("/api/auth/me").status_code == 401
    assert (
        client.get("/api/auth/me", headers={"Authorization": "Bearer not-a-jwt"}).status_code == 401
    )

    user = user_factory(email="me@example.com", role=UserRole.USER)
    valid_headers = make_auth_headers(user)
    ok_res = client.get("/api/auth/me", headers=valid_headers)
    assert ok_res.status_code == 200
    assert ok_res.json()["id"] == str(user.id)

    expired_token, _ = create_access_token(
        user_id=user.id,
        role=user.role.value,
        settings=test_settings,
        expires_delta=timedelta(seconds=-5),
    )
    assert (
        client.get("/api/auth/me", headers={"Authorization": f"Bearer {expired_token}"}).status_code
        == 401
    )

    user.is_active = False
    db_session.commit()
    assert client.get("/api/auth/me", headers=valid_headers).status_code == 401
