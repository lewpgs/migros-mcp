import https from "node:https";
import axios from "axios";
import type { AxiosInstance } from "axios";

/**
 * The HTTP layer for the anonymous calls. Tests swap it for a fake, so
 * nothing goes out.
 *
 * www.migros.ch sits behind Akamai, which turns away requests whose header
 * names look wrong. axios writes the standard names with capitals; keep using
 * it for www.migros.ch rather than `fetch`.
 */

export const MIGROS_BASE = "https://www.migros.ch";

export interface HttpResponse {
  status: number;
  data: unknown;
  /** The Location header of a redirect, if any. Redirects are not followed. */
  location?: string;
  /** The guest token (`leshopch` header), if the answer carries one. */
  guestToken?: string;
}

export type Post = (url: string, body: unknown, headers: Record<string, string>) => Promise<HttpResponse>;
export type Get = (url: string, headers: Record<string, string>) => Promise<HttpResponse>;

let _client: AxiosInstance | null = null;

/** TLS 1.3 only, with a timeout. */
function client(): AxiosInstance {
  if (!_client) {
    _client = axios.create({
      httpsAgent: new https.Agent({ minVersion: "TLSv1.3" }),
      timeout: 10_000,
      validateStatus: () => true,
      maxRedirects: 0,
    });
  }
  return _client;
}

function headerOf(headers: unknown, name: string): string | undefined {
  const value = (headers as Record<string, unknown> | undefined)?.[name];
  return typeof value === "string" ? value : undefined;
}

function toResponse(r: { status: number; data: unknown; headers: unknown }): HttpResponse {
  return {
    status: r.status,
    data: r.data,
    location: headerOf(r.headers, "location"),
    guestToken: headerOf(r.headers, "leshopch"),
  };
}

export const defaultPost: Post = async (url, body, headers) => {
  return toResponse(await client().post(url, body, { headers }));
};

export const defaultGet: Get = async (url, headers) => {
  return toResponse(await client().get(url, { headers }));
};

/** The User-Agent migros-api-wrapper used to set for all anonymous calls. */
export const DEFAULT_USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64; rv:144.0) Gecko/20100101 Firefox/144.0";

/** Headers for a www.migros.ch call without a token. The variable keeps its old name, so existing setups go on working. */
export function guestHeaders(): Record<string, string> {
  return {
    accept: "application/json, text/plain, */*",
    "User-Agent": process.env.MIGROS_API_WRAPPER_USERAGENT || DEFAULT_USER_AGENT,
  };
}

/** Headers for an anonymous www.migros.ch API call with the guest token. */
export function migrosHeaders(token: string, language?: string): Record<string, string> {
  const headers: Record<string, string> = {
    ...guestHeaders(),
    "content-type": "application/json",
    leshopch: token,
  };
  // `language` comes from the AI as free text: only pass a plain code on as a header.
  if (language && /^[a-z]{2}$/.test(language)) headers["migros-language"] = language;
  return headers;
}

function failed(method: string, path: string, status: number): Error {
  return new Error(`${method} ${path} -> ${status}`);
}

/** POST to www.migros.ch and return the JSON. Throws on a non-2xx answer. */
export async function postMigros(post: Post, path: string, body: unknown, headers: Record<string, string>): Promise<unknown> {
  const r = await post(`${MIGROS_BASE}${path}`, body, headers);
  if (r.status < 200 || r.status >= 300) throw failed("POST", path, r.status);
  return r.data;
}

/** GET from www.migros.ch and return the JSON. Throws on a non-2xx answer. */
export async function getMigros(get: Get, path: string, headers: Record<string, string>): Promise<unknown> {
  const r = await get(`${MIGROS_BASE}${path}`, headers);
  if (r.status < 200 || r.status >= 300) throw failed("GET", path.split("?")[0], r.status);
  return r.data;
}
