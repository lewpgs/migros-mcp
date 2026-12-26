import { defaultGet, defaultPost, getMigros, guestHeaders, migrosHeaders, MIGROS_BASE, postMigros, type Get, type Post } from "./http.js";

/**
 * The in-store catalogue: guest token, product search, product details,
 * stock, stores and promotions. The requests are the ones migros-api-wrapper
 * made for these calls, with the same addresses, defaults and bodies.
 */

const GUEST_PATH = "/authentication/public/v1/api/guest?authorizationNotRequired=true";
const SEARCH_PATH = "/onesearch-oc-seaapi/public/v5/search";
const DETAIL_PATH = "/product-display/public/v2/product-detail";
const SUPPLY_PATH = "/store-availability/public/v2/availabilities/products";
const STORES_PATH = "/store/public/v1/stores/search";
const PROMOTIONS_PATH = "/product-display/public/web/v2/products/promotion/search";

/** A fresh guest token. Migros sends it in the `leshopch` response header. */
export async function fetchGuestToken(get: Get = defaultGet): Promise<string> {
  const r = await get(`${MIGROS_BASE}${GUEST_PATH}`, guestHeaders());
  if (r.status < 200 || r.status >= 300) throw new Error(`GET ${GUEST_PATH.split("?")[0]} -> ${r.status}`);
  if (!r.guestToken) throw new Error("No guest token found in the response headers.");
  return r.guestToken;
}

export function inStoreSearchBody(query: string, language: string): Record<string, unknown> {
  return {
    regionId: "national",
    language,
    productIds: [],
    query,
    sortFields: [],
    sortOrder: "asc",
    algorithm: "DEFAULT",
  };
}

export async function searchInStore(
  query: string,
  language: string,
  token: string,
  post: Post = defaultPost
): Promise<{ productIds?: string[]; numberOfProducts?: number }> {
  const data = await postMigros(post, SEARCH_PATH, inStoreSearchBody(query, language), migrosHeaders(token));
  return (data ?? {}) as { productIds?: string[]; numberOfProducts?: number };
}

/** `kind` says which sort of id the list holds: long migrosIds or short uids. */
export function productDetailPath(ids: string[], kind: "migrosIds" | "uids"): string {
  const list = ids.map((id) => encodeURIComponent(id)).join(",");
  return `${DETAIL_PATH}?warehouseId=1&storeType=OFFLINE&region=national&${kind}=${list}`;
}

export async function fetchProductDetails(
  ids: string[],
  kind: "migrosIds" | "uids",
  token: string,
  get: Get = defaultGet
): Promise<unknown[]> {
  const data = await getMigros(get, productDetailPath(ids, kind), migrosHeaders(token));
  return (data ?? []) as unknown[];
}

export interface ProductSupply {
  catalogItemId?: string;
  availabilities?: Array<{ id: string; stock: number }>;
}

export async function fetchProductSupply(
  productId: string,
  storeId: string,
  token: string,
  get: Get = defaultGet
): Promise<ProductSupply | null> {
  const path = `${SUPPLY_PATH}/${encodeURIComponent(productId)}?costCenterIds=${encodeURIComponent(storeId)}`;
  return (await getMigros(get, path, migrosHeaders(token))) as ProductSupply | null;
}

export async function fetchStores(query: string, token: string, get: Get = defaultGet): Promise<unknown[]> {
  const data = await getMigros(get, `${STORES_PATH}?query=${encodeURIComponent(query)}`, migrosHeaders(token));
  return (data ?? []) as unknown[];
}

export function promotionsBody(query: string): Record<string, unknown> {
  return {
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
    query,
  };
}

export async function fetchPromotions(query: string, token: string, post: Post = defaultPost): Promise<unknown> {
  const data = await postMigros(post, PROMOTIONS_PATH, promotionsBody(query), migrosHeaders(token));
  return (data as { items?: unknown } | null)?.items ?? [];
}
