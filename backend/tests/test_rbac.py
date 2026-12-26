from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models import Match, MatchStatus, UserRole


def test_admin_diagnostics_enforces_server_side_rbac(
    client: TestClient,
    db_session: Session,
    user_factory,
    make_auth_headers,
) -> None:
    # Unauthenticated -> 401
    assert client.get("/api/admin/diagnostics").status_code == 401

    regular_user = user_factory(email="fan@example.com", role=UserRole.USER)
    admin_user = user_factory(email="admin@example.com", role=UserRole.ADMIN)

    # Regular user -> 403
    assert (
        client.get("/api/admin/diagnostics", headers=make_auth_headers(regular_user)).status_code
        == 403
    )

    # Forged `role="admin"` claim on a regular DB user MUST still fail with 403
    forged_headers = make_auth_headers(regular_user, role_claim="admin")
    assert client.get("/api/admin/diagnostics", headers=forged_headers).status_code == 403

    db_session.add(
        Match(
            id="demo",
            title="Demo T20",
            team_a_name="India",
            team_a_code="IND",
            team_b_name="Australia",
            team_b_code="AUS",
            status=MatchStatus.LIVE,
        )
    )
    db_session.commit()

    # Genuine admin -> 200 with real DB counts
    admin_headers = make_auth_headers(admin_user)
    response = client.get("/api/admin/diagnostics", headers=admin_headers)
    assert response.status_code == 200
    body = response.json()
    assert body["requested_by"] == "admin@example.com"
    assert body["counts"]["users"] == 2
    assert body["counts"]["matches"] == 1
    assert body["counts"]["balls"] == 0

    # Demoting admin immediately revokes access even while token is still unexpired
    admin_user.role = UserRole.USER
    db_session.commit()
    assert client.get("/api/admin/diagnostics", headers=admin_headers).status_code == 403

    # Deleting user immediately revokes authentication
    db_session.delete(admin_user)
    db_session.commit()
    assert client.get("/api/admin/diagnostics", headers=admin_headers).status_code == 401
