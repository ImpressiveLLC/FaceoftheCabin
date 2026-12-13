"""W-222: local HA product evidence is separate from discovery/apply."""
import hashlib

import pytest
from fastapi.testclient import TestClient
from app.main import app


def test_ha_route_exists_without_web_search():
    response = TestClient(app).post("/ha-lookup", json={})
    assert response.status_code == 200
    assert response.json()["status"] == "incomplete"


@pytest.fixture
def catalog(monkeypatch):
    from app import ha_products as ha
    def row(number, name):
        return dict(deviceName=name, fullName="Example " + name, modelNumber=number,
                    protocol=["Zigbee"], region=["USA"], deviceType="Sensor",
                    websiteLink="javascript:untrusted")
    data = dict(companyName="Example Inc", brand="example", devices=[
        row("AA-1", "Outdoor"), row("AA-2", "Door"), row("AA-2", "Window"),
        row("AA-3 / AA-4", "Multi"), row("", "No number"), row("AA-10", "Other")])
    products = ha.parse_brand("example", data)
    monkeypatch.setattr(ha, "load_products", lambda: products)
    return TestClient(app)


def test_unique_requires_brand_and_complete_model_and_cites_pin(catalog):
    body = catalog.post("/ha-lookup", json={"vendor":"EXAMPLE inc", "model":" aa-1 "}).json()
    assert body["status"] == "exact"
    assert len(body["revision"]) == 40
    assert body["products"] == [dict(brand="Example Inc", model="AA-1", name="Example Outdoor",
        protocols=["Zigbee"], regions=["USA"], category="Sensor",
        sourceUrl="https://github.com/home-assistant/works-with.home-assistant.io/blob/"
                  + body["revision"] + "/src/data/devices/example.json")]


@pytest.mark.parametrize("vendor,model,status,count", [
    ("example", "aa-2", "ambiguous", 2), ("example", "AA-3", "ambiguous", 1),
    ("example", "AA-3 / AA-4", "ambiguous", 1),
    ("", "aa-1", "ambiguous", 1), ("example", "No number", "ambiguous", 1),
    ("wrong", "aa-1", "none", 0), ("example", "AA-", "none", 0),
    ("example", "AA1", "none", 0), ("example", "", "incomplete", 0)])
def test_no_guessing(catalog, vendor, model, status, count):
    body = catalog.post("/ha-lookup", json={"vendor":vendor, "model":model}).json()
    assert body["status"] == status
    assert len(body["products"]) == count


def test_missing_index_is_distinct_from_no_match(monkeypatch):
    from app import ha_products as ha
    monkeypatch.setattr(ha, "load_products", lambda: [])
    assert TestClient(app).post("/ha-lookup", json={"model":"abc"}).json()["status"] == "unavailable"


def test_source_digest_and_structure_checked_before_release():
    from app import ha_products as ha
    data = b'{"brand":"example","companyName":"Example","devices":[]}'
    with pytest.raises(ValueError, match="digest"):
        ha.checked_rows("example", data, "0"*64)
    with pytest.raises(ValueError, match="empty"):
        ha.checked_rows("example", data, hashlib.sha256(data).hexdigest())
