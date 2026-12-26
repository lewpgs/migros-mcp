/**
 * Unit tests for the in-store catalogue calls. The expected requests were
 * recorded from migros-api-wrapper 1.1.37, which made these calls before.
 * No network: the HTTP layer is replaced by a fake.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  fetchGuestToken,
  fetchProductDetails,
  fetchProductSupply,
  fetchPromotions,
  fetchStores,
  searchInStore,
} from "../src/catalogue.js";
import { DEFAULT_USER_AGENT, migrosHeaders, type Get, type HttpResponse, type Post } from "../src/http.js";

const BASE = "https://www.migros.ch";

function fake(reply: HttpResponse) {
  const calls: Array<{ url: string; body?: any; headers: Record<string, string> }> = [];
  const get: Get = async (url, headers) => {
    calls.push({ url, headers });
    return reply;
  };
  const post: Post = async (url, body, headers) => {
    calls.push({ url, body, headers });
    return reply;
  };
  return { get, post, calls };
}

describe("guest token", () => {
  it("comes from the leshopch response header", async () => {
    const f = fake({ status: 200, data: {}, guestToken: "guest" });
    assert.equal(await fetchGuestToken(f.get), "guest");
    assert.equal(f.calls[0].url, `${BASE}/authentication/public/v1/api/guest?authorizationNotRequired=true`);
    assert.equal("leshopch" in f.calls[0].headers, false);
    assert.ok(f.calls[0].headers["User-Agent"]);
  });

  it("throws without the header, and on an error status", async () => {
    await assert.rejects(fetchGuestToken(fake({ status: 200, data: {} }).get), /No guest token/);
    await assert.rejects(fetchGuestToken(fake({ status: 403, data: "", guestToken: "x" }).get), /403/);
  });
});

describe("User-Agent", () => {
  const name = "MIGROS_API_WRAPPER_USERAGENT";

  it("is a browser's by default, and the environment variable still overrides it", () => {
    const before = process.env[name];
    try {
      delete process.env[name];
      assert.equal(migrosHeaders("t")["User-Agent"], DEFAULT_USER_AGENT);
      assert.match(DEFAULT_USER_AGENT, /^Mozilla\/5\.0 /);
      process.env[name] = "custom/1";
      assert.equal(migrosHeaders("t")["User-Agent"], "custom/1");
    } finally {
      if (before === undefined) delete process.env[name];
      else process.env[name] = before;
    }
  });
});

describe("in-store requests", () => {
  it("searches products", async () => {
    const f = fake({ status: 200, data: { productIds: ["1"], numberOfProducts: 1 } });
    const out = await searchInStore("Käse & Brot", "de", "guest", f.post);
    assert.deepEqual(out, { productIds: ["1"], numberOfProducts: 1 });
    assert.equal(f.calls[0].url, `${BASE}/onesearch-oc-seaapi/public/v5/search`);
    assert.equal(f.calls[0].headers.leshopch, "guest");
    assert.deepEqual(f.calls[0].body, {
      regionId: "national",
      language: "de",
      productIds: [],
      query: "Käse & Brot",
      sortFields: [],
      sortOrder: "asc",
      algorithm: "DEFAULT",
    });
  });

  it("loads details by uid or by migrosId", async () => {
    const f = fake({ status: 200, data: [{ uid: 1 }] });
    assert.deepEqual(await fetchProductDetails(["1", "2"], "uids", "guest", f.get), [{ uid: 1 }]);
    await fetchProductDetails(["123456789012", "123456789013"], "migrosIds", "guest", f.get);
    const start = `${BASE}/product-display/public/v2/product-detail?warehouseId=1&storeType=OFFLINE&region=national`;
    assert.equal(f.calls[0].url, `${start}&uids=1,2`);
    assert.equal(f.calls[1].url, `${start}&migrosIds=123456789012,123456789013`);
  });

  it("loads the stock of one product in one store", async () => {
    const data = { catalogItemId: "100", availabilities: [{ id: "0150", stock: 3 }] };
    const f = fake({ status: 200, data });
    assert.deepEqual(await fetchProductSupply("100", "0150", "guest", f.get), data);
    assert.equal(f.calls[0].url, `${BASE}/store-availability/public/v2/availabilities/products/100?costCenterIds=0150`);
  });

  it("searches stores", async () => {
    const f = fake({ status: 200, data: [{ storeId: "1" }] });
    assert.deepEqual(await fetchStores("Zürich HB", "guest", f.get), [{ storeId: "1" }]);
    assert.equal(f.calls[0].url, `${BASE}/store/public/v1/stores/search?query=Z%C3%BCrich%20HB`);
  });

  it("searches promotions", async () => {
    const f = fake({ status: 200, data: { items: [{ id: 1 }] } });
    assert.deepEqual(await fetchPromotions("Milch", "guest", f.post), [{ id: 1 }]);
    assert.equal(f.calls[0].url, `${BASE}/product-display/public/web/v2/products/promotion/search`);
    assert.deepEqual(f.calls[0].body, {
      storeType: "OFFLINE",
      period: "CURRENT",
      language: "en",
      filters: {},
      sortFields: ["categoryLevel"],
      sortOrder: "asc",
      from: 0,
      until: 100,
      region: "national",
      warehouse: "1",
      query: "Milch",
    });
  });

  it("keeps text inside its own part of the address", async () => {
    const f = fake({ status: 200, data: [] });
    await fetchStores("a&b=c#d", "t", f.get);
    await fetchProductSupply("1/../2?x", "3&y=4", "t", f.get);
    await fetchProductDetails(["1&region=x"], "uids", "t", f.get);
    assert.ok(f.calls[0].url.endsWith("?query=a%26b%3Dc%23d"));
    assert.ok(f.calls[1].url.endsWith("/products/1%2F..%2F2%3Fx?costCenterIds=3%26y%3D4"));
    assert.ok(f.calls[2].url.endsWith("&uids=1%26region%3Dx"));
  });

  it("throws on an error status, so the caller retries with a new token", async () => {
    const f = fake({ status: 401, data: "" });
    await assert.rejects(searchInStore("x", "de", "t", f.post), /401/);
    await assert.rejects(fetchProductDetails(["1"], "uids", "t", f.get), /401/);
    await assert.rejects(fetchProductSupply("1", "2", "t", f.get), /401/);
    await assert.rejects(fetchStores("x", "t", f.get), /401/);
    await assert.rejects(fetchPromotions("x", "t", f.post), /401/);
  });

  it("copes with empty answers", async () => {
    const f = fake({ status: 200, data: null });
    assert.deepEqual(await searchInStore("x", "de", "t", f.post), {});
    assert.deepEqual(await fetchProductDetails(["1"], "uids", "t", f.get), []);
    assert.deepEqual(await fetchStores("x", "t", f.get), []);
    assert.deepEqual(await fetchPromotions("x", "t", f.post), []);
  });
});
