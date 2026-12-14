// The HTTP part of the Replyz TypeScript SDK (hand-written; the methods are generated in generated.ts).
// Zero dependencies: it uses the global fetch and Web Crypto, so it runs on Node 20+, Deno, Bun, Cloudflare Workers
// and browsers (never put an API key in a browser page).
//
// Every API error is an RFC 9457 problem with a stable `code` and a `fix` written for the agent. ReplyzError keeps both
// unchanged so code can branch on `code` exactly as the docs say (https://docs.replyz.io).

export const DEFAULT_BASE_URL = "https://api.replyz.io";
export const SDK_VERSION = "0.1.0";

/** An API problem (or a local failure such as a network error, with code "network_error"). */
export class ReplyzError extends Error {
  override readonly name = "ReplyzError";
  constructor(
    /** Stable machine-readable code, e.g. "inbox_limit". Branch on this, not on the message. */
    readonly code: string,
    message: string,
    /** What to do next, written for the agent. */
    readonly fix: string,
    /** The HTTP status, or null when the request never got an answer. */
    readonly status: number | null = null,
    /** Seconds from the Retry-After header, when the API sent one (429 and some 503 answers). */
    readonly retryAfter: number | null = null,
    /** The whole problem object as the API sent it (extra fields such as `reason` included). */
    readonly problem: Record<string, unknown> | null = null,
  ) {
    super(message);
  }
}

/** Options every method accepts. */
export interface RequestOptions {
  /** Abort the request (for example when your agent is cancelled). */
  signal?: AbortSignal;
  /** HTTP timeout in milliseconds. Default 30 s; long polls add the hold time on top automatically. */
  timeoutMs?: number;
}

export interface ReplyzOptions {
  /** The account's API key (`rz_live_…`). Not needed for health and signup. Default: process.env.REPLYZ_API_KEY. */
  apiKey?: string;
  /** Default https://api.replyz.io. */
  baseUrl?: string;
  /** A custom fetch (tests, proxies). Default: the global fetch. */
  fetch?: typeof fetch;
  /** Added to the User-Agent, e.g. "my-agent/1.2". */
  userAgent?: string;
}

/** One request as the generated methods describe it. */
export interface TransportRequest {
  method: string;
  path: string;
  auth: boolean;
  body?: unknown;
  query?: Record<string, unknown>;
  /** Seconds the server may hold this request (wait / events long polls). */
  holdSeconds?: number;
  idempotencyKey?: string | undefined;
  options: RequestOptions;
}

/** For a junior dev: the generated client only ever calls these two methods. */
export interface Transport {
  request<T>(r: TransportRequest): Promise<T>;
  download(r: TransportRequest): Promise<import("./generated.js").AttachmentDownload>;
}

function envKey(): string | undefined {
  const p = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return p?.env?.REPLYZ_API_KEY;
}

/** Query values: arrays are comma-joined (style form, explode false), booleans "true"/"false", undefined skipped. */
function queryString(q: Record<string, unknown> | undefined): string {
  if (!q) return "";
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined || v === null) continue;
    sp.set(k, Array.isArray(v) ? v.join(",") : String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

export class HttpTransport implements Transport {
  private readonly base: string;
  private readonly apiKey: string | undefined;
  private readonly doFetch: typeof fetch;
  private readonly ua: string;

  constructor(opts: ReplyzOptions = {}) {
    this.base = (opts.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.apiKey = opts.apiKey ?? envKey();
    this.doFetch = opts.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
    this.ua = `replyz-sdk-js/${SDK_VERSION}${opts.userAgent ? ` ${opts.userAgent}` : ""}`;
  }

  private async send(r: TransportRequest, accept: string): Promise<Response> {
    const headers: Record<string, string> = { accept, "user-agent": this.ua };
    if (r.auth) {
      if (!this.apiKey)
        throw new ReplyzError(
          "missing_api_key",
          "No API key: this call needs one.",
          "Pass apiKey to new Replyz({ apiKey }) or set REPLYZ_API_KEY. Sign up first with signUp() to get a key.",
        );
      headers.authorization = `Bearer ${this.apiKey}`;
    }
    if (r.body !== undefined) headers["content-type"] = "application/json";
    if (r.idempotencyKey) headers["idempotency-key"] = r.idempotencyKey;
    // Long polls: the HTTP timeout must outlast the server's hold, else the client gives up first.
    const timeoutMs = (r.options.timeoutMs ?? 30_000) + (r.holdSeconds ?? 0) * 1000;
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = r.options.signal ? AbortSignal.any([r.options.signal, timeout]) : timeout;
    try {
      return await this.doFetch(`${this.base}${r.path}${queryString(r.query)}`, {
        method: r.method,
        headers,
        ...(r.body !== undefined ? { body: JSON.stringify(r.body) } : {}),
        signal,
      });
    } catch (err) {
      const e = err as Error;
      if (r.options.signal?.aborted) throw e; // the caller aborted: rethrow their reason unchanged
      throw new ReplyzError(
        "network_error",
        `Could not reach ${this.base} (${e.name === "TimeoutError" ? "timed out" : e.message}).`,
        "Check the network and retry.",
      );
    }
  }

  private async problem(res: Response): Promise<never> {
    const text = await res.text();
    let p: Record<string, unknown> | null = null;
    try {
      p = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {
      // not JSON (a proxy page): handled below
    }
    const ra = Number(res.headers.get("retry-after"));
    throw new ReplyzError(
      typeof p?.code === "string" ? p.code : "http_error",
      typeof p?.message === "string" ? p.message : `HTTP ${res.status}.`,
      typeof p?.fix === "string" ? p.fix : "Retry in a few seconds.",
      res.status,
      Number.isFinite(ra) && ra > 0 ? Math.ceil(ra) : null,
      p,
    );
  }

  async request<T>(r: TransportRequest): Promise<T> {
    const res = await this.send(r, "application/json");
    if (!res.ok) return this.problem(res);
    const text = await res.text();
    return (text ? JSON.parse(text) : null) as T;
  }

  async download(r: TransportRequest) {
    const res = await this.send(r, "application/octet-stream");
    if (!res.ok) return this.problem(res);
    const cd = res.headers.get("content-disposition") ?? "";
    const star = /filename\*=UTF-8''([^;]+)/i.exec(cd);
    const plain = /filename="([^"]*)"/i.exec(cd);
    let filename: string | null = null;
    try {
      filename = star?.[1] ? decodeURIComponent(star[1]) : (plain?.[1] ?? null);
    } catch {
      filename = plain?.[1] ?? null;
    }
    return {
      data: new Uint8Array(await res.arrayBuffer()),
      filename,
      declaredType: res.headers.get("x-replyz-content-type"),
      risky: res.headers.get("x-replyz-risky") === "true",
    };
  }
}
