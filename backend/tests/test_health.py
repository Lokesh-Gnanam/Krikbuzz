from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app


def test_health_ok(client: TestClient) -> None:
    response = client.get("/api/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["database"]["status"] == "ok"
    assert body["redis"]["status"] == "disabled"


def test_health_degraded_when_database_disposed(test_settings: Settings) -> None:
    broken_settings = test_settings.model_copy(
        update={"database_url": "sqlite:////nonexistent_dir_xyz/missing.db"}
    )
    broken_app = create_app(broken_settings)
    try:
        with TestClient(broken_app) as test_client:
            response = test_client.get("/api/health")
        assert response.status_code == 503
        body = response.json()
        assert body["status"] == "degraded"
        assert body["database"]["status"] == "error"
    finally:
        broken_app.state.engine.dispose()
