from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import pytest
from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


@pytest.mark.parametrize("name,expected", [(" Private room ", "Private room"), ("  ", "an unidentified device")])
@pytest.mark.parametrize("fields", [[], ["temperature"]])
def test_label_is_only_local_context_even_with_vendor_fields(name, expected, fields):
    with patch("app.web_lookup.urllib.request.urlopen") as outbound:
        response = client.post("/discover", json={
            "vendor": " ", "model": "\t", "description": " ", "displayName": name,
            "discoveryAttributes": {"vendorReportedFields": fields},
        })
    outbound.assert_not_called()
    match = response.json()["matches"][0]
    assert match["summary"].startswith(expected)
    assert match["confidence"] == "low"
    assert match["suggestedName"] is None
    assert match["suggestedType"] is None
    assert match["suggestedCapabilities"] == []
    assert match["suggestedReportedFields"] == fields
    assert match["sources"] == []


@pytest.mark.parametrize("identity,query", [
    ({"vendor": "SONOFF", "model": "  "}, "SONOFF"),
    ({"model": "Model 123"}, "Model 123"),
    ({"description": "Contact sensor"}, "Contact sensor"),
    ({"vendor": "Acme", "model": "123", "description": "Contact sensor"}, "Acme 123"),
])
def test_only_reported_identity_reaches_web_even_if_label_is_supplied(identity, query):
    with patch("app.web_lookup.urllib.request.urlopen", side_effect=TimeoutError) as outbound:
        response = client.post("/discover", json={**identity, "displayName": "Private room"})
    outbound.assert_called_once()
    request = outbound.call_args.args[0]
    assert parse_qs(urlsplit(request.full_url).query) == {"q": [query]}
    assert request.data is None
    assert "Private room" not in response.text
    match = response.json()["matches"][0]
    assert match["suggestedName"].strip()
    assert match["confidence"] == "low"
