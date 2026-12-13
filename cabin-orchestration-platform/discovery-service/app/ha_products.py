"""W-222. Build a pinned Works with Home Assistant index, then query it offline."""
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
import hashlib
import json
from pathlib import Path
import re
from urllib.request import urlopen

from pydantic import BaseModel, ConfigDict, Field


REPO = "home-assistant/works-with.home-assistant.io"
LOCK = json.loads(Path(__file__).with_suffix(".lock.json").read_bytes())
REVISION = LOCK["revision"]
INDEX = Path(__file__).with_name("ha_products.index.json")


class ProductQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")
    vendor: str = Field(default="", max_length=256)
    model: str = Field(default="", max_length=256)


def parse_brand(slug, data):
    if data["brand"] != slug or not re.fullmatch("[a-z0-9-]+", slug):
        raise ValueError("unexpected brand")
    if not data["devices"]:
        raise ValueError("empty brand file")
    rows = []
    for item in data["devices"]:
        if not all(isinstance(value, str) and value.strip() for value in
                   (data["companyName"], item["fullName"], item["deviceName"], item["deviceType"])):
            raise ValueError("invalid product")
        if not isinstance(item["modelNumber"], str):
            raise ValueError("invalid model number")
        for key in ("protocol", "region"):
            if not isinstance(item[key], list) or not all(isinstance(x, str) for x in item[key]):
                raise ValueError("invalid " + key)
        rows.append(dict(slug=slug, short=item["deviceName"], brand=data["companyName"],
                         model=item["modelNumber"].strip(), name=item["fullName"],
                         category=item["deviceType"], protocols=item["protocol"], regions=item["region"]))
    return rows


def checked_rows(slug, raw, digest):
    if hashlib.sha256(raw).hexdigest() != digest:
        raise ValueError("HA source digest mismatch for " + slug)
    return parse_brand(slug, json.loads(raw))


def build_index():
    """Only called during the image build. No user input reaches the network."""
    if not re.fullmatch("[a-f0-9]{40}", REVISION) or not LOCK["files"]:
        raise ValueError("invalid catalog revision")

    def fetch(slug):
        if not re.fullmatch("[a-z0-9-]+", slug):
            raise ValueError("invalid source file")
        url = f"https://raw.githubusercontent.com/{REPO}/{REVISION}/src/data/devices/{slug}.json"
        with urlopen(url, timeout=15) as response:
            return checked_rows(slug, response.read(1_000_000), LOCK["files"][slug])

    with ThreadPoolExecutor(max_workers=4) as pool:
        rows = [row for group in pool.map(fetch, LOCK["files"]) for row in group]
    INDEX.write_text(json.dumps(dict(revision=REVISION, rows=rows)), encoding="utf-8")
    print(f"Works with Home Assistant {REVISION}: {len(rows)} products")


@lru_cache(maxsize=1)
def load_products():
    try:
        index = json.loads(INDEX.read_bytes())
        return index["rows"] if index["revision"] == REVISION else []
    except (OSError, ValueError, KeyError, TypeError):
        return []


def _brand_key(value):
    return re.sub(r"[\s-]+", "", value.casefold())


def lookup(query: ProductQuery):
    brand = _brand_key(query.vendor)
    model = query.model.strip().casefold()
    if not model:
        return dict(status="incomplete", revision=REVISION, products=[])
    rows = load_products()
    if not rows:
        return dict(status="unavailable", revision="", products=[])

    candidates = []
    for row in rows:
        if brand and brand not in (_brand_key(row["brand"]), _brand_key(row["slug"])):
            continue
        # Never strip punctuation from model numbers. A multi-model listing,
        # label-only match, or missing manufacturer needs human disambiguation.
        ids = [x.strip().casefold() for x in re.split(r"[,/]", row["model"])]
        if model not in ids and model not in (row["model"].casefold(), row["short"].casefold(), row["name"].casefold()):
            continue
        exact = bool(brand) and ids == [model]
        product = {k: row[k] for k in ("brand", "model", "name", "category", "protocols", "regions")}
        product["sourceUrl"] = f"https://github.com/{REPO}/blob/{REVISION}/src/data/devices/{row['slug']}.json"
        candidates.append((exact, product))

    if not candidates:
        return dict(status="none", revision=REVISION, products=[])
    status = "exact" if len(candidates) == 1 and candidates[0][0] else "ambiguous"
    return dict(status=status, revision=REVISION, products=[item for _, item in candidates[:5]])


if __name__ == "__main__":
    build_index()
