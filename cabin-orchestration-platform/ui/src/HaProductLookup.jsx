import React, { useEffect, useId, useState } from "react";
import { BookOpen, ExternalLink, Search } from "lucide-react";
import { monitoringWriteReason } from "./MonitoringPreferenceEditor";
import "./HaProductLookup.css";

const sourcePattern = /^https:\/\/github\.com\/home-assistant\/works-with\.home-assistant\.io\/blob\/([0-9a-f]{40})\/src\/data\/devices\/[a-z0-9-]+\.json$/;
const unavailable = { status: "unavailable", products: [] };
const messages = {
  loading: "Checking the catalog…",
  exact: "Exact match",
  ambiguous: "Possible matches · Check the model and region.",
  incomplete: "Enter a brand and model for an exact match.",
  none: "Not listed in this catalog. Check the spelling or try another model.",
  unavailable: "Catalog unavailable. Try again later or continue without it.",
};

const strings = values => Array.isArray(values) && values.every(v => typeof v === "string");
function catalogResult(body, query) {
  if (!body || !["exact", "ambiguous", "incomplete", "none"].includes(body.status) ||
      typeof body.revision !== "string" || !/^[0-9a-f]{40}$/.test(body.revision) ||
      !Array.isArray(body.products)) return unavailable;

  const { revision } = body;
  let { status } = body;
  // A device-only request lets the hub resolve the identity through its parent.
  if (!query.deviceId && !query.model) status = "incomplete";
  if (status === "exact" && !query.deviceId && !query.vendor) status = "ambiguous";
  if (status === "none" || status === "incomplete") return { status, revision, products: [] };
  const products = body.products.slice(0, 5);
  if (!products.length || (status === "exact" && products.length !== 1) ||
      !products.every(p => p && strings([p.brand, p.model, p.name, p.category]) &&
        p.brand.trim() && (p.model.trim() || (status === "ambiguous" && p.name.trim())) &&
        strings(p.protocols) && strings(p.regions))) return unavailable;
  return { status, revision, products };
}

function Product({ product, revision }) {
  const { name, brand, model, category, protocols, regions, sourceUrl } = product;
  const pinned = typeof sourceUrl === "string" && sourcePattern.exec(sourceUrl)?.[1] === revision;
  return (
    <li>
      <b>{name || model}</b>
      <span>{brand} · {model.trim() || "Model not listed"}{category && " · " + category}</span>
      {protocols.length > 0 && <span>Protocols · {protocols.join(", ")}</span>}
      {regions.length > 0 && <span>Regions · {regions.join(", ")}</span>}
      {pinned
        ? <a href={sourceUrl} target="_blank" rel="noopener noreferrer" aria-label={"Product source for " + brand + " " + (model.trim() || name) + " (new tab)"}>
            Product source <ExternalLink aria-hidden="true" size={12} />
          </a>
        : <span>Source unavailable</span>}
    </li>
  );
}

export function HaProductLookup({ auth, apiBase, deviceId, location, compact }) {
  if (monitoringWriteReason(auth)) return null;
  return <LookupSession key={JSON.stringify([apiBase, location, deviceId])}
    compact={compact} send={auth.authedFetch} apiBase={apiBase} deviceId={deviceId} />;
}

function LookupSession({ send, apiBase, deviceId, compact }) {
  const heading = useId();
  const [fields, setFields] = useState({ vendor: "", model: "" });
  const [manual, setManual] = useState(!deviceId);
  const [request, setRequest] = useState(deviceId ? { query: { deviceId } } : null);
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    const { signal } = controller;
    const lookup = async () => {
      try {
        const response = await send(apiBase + "/api/devices/discovery/ha-lookup", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(request.query), signal, redirect: "error",
        });
        const body = response.ok ? await response.json() : null;
        if (!signal.aborted) setResult(catalogResult(body, request.query));
      } catch {
        if (!signal.aborted) setResult(unavailable);
      } finally {
        clearTimeout(timeout);
      }
    };
    const timeout = setTimeout(() => {
      controller.abort();
      setResult(unavailable);
    }, 12000);
    const timer = setTimeout(lookup, request.debounce ? 400 : 0);
    return () => {
      clearTimeout(timer);
      clearTimeout(timeout);
      controller.abort();
    };
  }, [apiBase, request, send]);

  function search(values, debounce) {
    const vendor = values.vendor.trim();
    const model = values.model.trim();
    setResult(null);
    if (debounce && (deviceId || !vendor || !model)) {
      setRequest(null);
      return;
    }
    setRequest({ query: { vendor: vendor || undefined, model: model || undefined }, debounce });
  }

  function edit(event) {
    const next = { ...fields, [event.target.name]: event.target.value };
    setManual(true);
    setFields(next);
    search(next, true);
  }

  const status = result?.status || (request ? "loading" : null);
  const showSearch = manual || (result && status !== "exact");
  const panel = (
    <section className="ha-product" aria-labelledby={heading}>
      <h4 id={heading}><BookOpen aria-hidden="true" size={16} /> Works with Home Assistant</h4>
      <div>Catalog only. Device settings stay unchanged.</div>
      {showSearch && (
        <form onSubmit={e => { e.preventDefault(); search(fields, false); }} autoComplete="off">
          <label>Brand<input name="vendor" value={fields.vendor} onChange={edit} /></label>
          <label>Model<input name="model" value={fields.model} onChange={edit} /></label>
          <button type="submit" className="btn-secondary" disabled={!fields.vendor.trim() && !fields.model.trim()}>
            <Search aria-hidden="true" size={14} /> Search catalog
          </button>
        </form>
      )}
      <div role="status">{messages[status]}</div>
      {result?.products.length > 0 && (
        <ul aria-label="Catalog products" tabIndex={result.products.length > 1 ? 0 : undefined}>
          {result.products.map((p, i) => <Product key={i} product={p} revision={result.revision} />)}
        </ul>
      )}
      {result?.revision && <small>Catalog revision <code title={result.revision}>{result.revision.slice(0, 12)}</code></small>}
      {!showSearch && (
        <button type="button" className="btn-ghost" onClick={() => setManual(true)}>
          <Search aria-hidden="true" size={14} /> Search by brand and model
        </button>
      )}
    </section>
  );
  if (!compact) return panel;
  return (
    <details className="ha-disclosure">
      <summary>Works with Home Assistant · {status === "exact" ? result.products[0].name || result.products[0].model
        : status === "ambiguous" ? "Possible matches" : status === "loading" ? "Checking…" : "Check details"}</summary>
      {panel}
    </details>
  );
}
