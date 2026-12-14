// The TypeScript SDK against a fake fetch: nothing leaves the machine. Run: npm test
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Replyz, ReplyzError, solveChallenge, zeroBits } from "../src/index";

type Seen = { url: string; method: string; headers: Record<string, string>; body: unknown };

function fakeFetch(reply: (s: Seen) => Response | Promise<Response>) {
  const seen: Seen[] = [];
  const f = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const s: Seen = {
      url: String(input),
      method: init.method ?? "GET",
      headers: init.headers as Record<string, string>,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    };
    seen.push(s);
    return reply(s);
  }) as typeof fetch;
  return { f, seen };
}
const json = (v: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json", ...headers } });
const KEY = `rz_live_${"a".repeat(32)}`;

describe("requests", () => {
  it("sends the key, the JSON body and the Idempotency-Key; encodes path ids", async () => {
    const { f, seen } = fakeFetch(() => json({ id: "ibx_1" }, 201));
    const rz = new Replyz({ apiKey: KEY, fetch: f });
    await rz.createInbox({ display_name: "Atlas" }, { idempotencyKey: "k-1" });
    expect(seen[0]).toMatchObject({
      url: "https://api.replyz.io/v1/inboxes",
      method: "POST",
      body: { display_name: "Atlas" },
    });
    expect(seen[0]?.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(seen[0]?.headers["idempotency-key"]).toBe("k-1");
    expect(seen[0]?.headers["user-agent"]).toMatch(/^replyz-sdk-js\//);
    await rz.getInbox("a/b");
    expect(seen[1]?.url).toBe("https://api.replyz.io/v1/inboxes/a%2Fb");
  });

  it("query: arrays comma-joined, booleans as words, undefined skipped", async () => {
    const { f, seen } = fakeFetch(() => json({ status: "timeout", messages: [] }));
    const rz = new Replyz({ apiKey: KEY, fetch: f, baseUrl: "http://localhost:8787/" });
    await rz.waitForMessages("ibx_1", { extract: ["otp", "link"], exclude_returned: true, timeout: 0 });
    const u = new URL(seen[0]?.url ?? "");
    expect(u.origin + u.pathname).toBe("http://localhost:8787/v1/inboxes/ibx_1/wait");
    expect(u.searchParams.get("extract")).toBe("otp,link");
    expect(u.searchParams.get("exclude_returned")).toBe("true");
    expect(u.searchParams.has("since")).toBe(false);
  });

  it("health and signup send no key; other calls without a key fail locally with missing_api_key", async () => {
    const { f, seen } = fakeFetch(() => json({ status: "ok" }));
    const rz = new Replyz({ fetch: f, apiKey: "" });
    await rz.getHealth();
    expect(seen[0]?.headers.authorization).toBeUndefined();
    await expect(rz.getAccount()).rejects.toMatchObject({ code: "missing_api_key" });
    expect(seen).toHaveLength(1);
  });
});

describe("errors", () => {
  it("a problem becomes ReplyzError with code, fix, status, Retry-After and the raw problem", async () => {
    const { f } = fakeFetch(() =>
      json(
        { code: "too_many_waits", message: "Too many.", fix: "Wait 1 s.", status: 429, reason: "x" },
        429,
        {
          "retry-after": "1",
        },
      ),
    );
    const err = (await new Replyz({ apiKey: KEY, fetch: f }).listEvents().catch((e) => e)) as ReplyzError;
    expect(err).toBeInstanceOf(ReplyzError);
    expect([err.code, err.message, err.fix, err.status, err.retryAfter]).toEqual([
      "too_many_waits",
      "Too many.",
      "Wait 1 s.",
      429,
      1,
    ]);
    expect(err.problem?.reason).toBe("x");
  });

  it("a non-JSON error page: http_error with the status", async () => {
    const { f } = fakeFetch(() => new Response("<html>bad gateway</html>", { status: 502 }));
    await expect(new Replyz({ apiKey: KEY, fetch: f }).getAccount()).rejects.toMatchObject({
      code: "http_error",
      status: 502,
    });
  });

  it("a network failure: network_error; the caller's own abort is rethrown unchanged", async () => {
    const down = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    await expect(new Replyz({ apiKey: KEY, fetch: down }).getAccount()).rejects.toMatchObject({
      code: "network_error",
    });
    const ac = new AbortController();
    const hang = ((_: unknown, init: RequestInit) =>
      new Promise((_r, reject) =>
        init.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
      )) as typeof fetch;
    const p = new Replyz({ apiKey: KEY, fetch: hang }).getAccount({ signal: ac.signal });
    ac.abort(new Error("stop"));
    await expect(p).rejects.toThrow("stop");
  });
});

describe("downloads", () => {
  it("returns bytes, the UTF-8 file name, the declared type and the risky flag", async () => {
    const { f, seen } = fakeFetch(
      () =>
        new Response(new Uint8Array([1, 2, 3]), {
          headers: {
            "content-type": "application/octet-stream",
            "content-disposition": `attachment; filename="r_sum_.pdf"; filename*=UTF-8''r%C3%A9sum%C3%A9.pdf`,
            "x-replyz-content-type": "application/pdf",
            "x-replyz-risky": "false",
          },
        }),
    );
    const a = await new Replyz({ apiKey: KEY, fetch: f }).getAttachment("msg_1", "att_1");
    expect([...a.data]).toEqual([1, 2, 3]);
    expect(a).toMatchObject({ filename: "résumé.pdf", declaredType: "application/pdf", risky: false });
    expect(seen[0]?.headers.accept).toBe("application/octet-stream");
  });
});

describe("signup with proof of work", () => {
  it("zeroBits counts leading zero bits", () => {
    expect(zeroBits(new Uint8Array([0, 0x0f]))).toBe(12);
    expect(zeroBits(new Uint8Array([0x80]))).toBe(0);
    expect(zeroBits(new Uint8Array([0, 0]))).toBe(16);
  });

  it("solveChallenge finds a nonce that the server's rule accepts", async () => {
    const nonce = await solveChallenge("v1.test", 10);
    const d = createHash("sha256").update(`v1.test:${nonce}`).digest();
    expect(zeroBits(d)).toBeGreaterThanOrEqual(10);
    expect(nonce).toMatch(/^[0-9a-z]{1,32}$/);
  });

  it("Replyz.signUp: challenge, solved nonce, signup, and a client that uses the new key", async () => {
    const newKey = `rz_live_${"b".repeat(32)}`;
    const { f, seen } = fakeFetch((s) => {
      if (s.url.endsWith("/v1/signup/challenge"))
        return json({ challenge: "v1.c", difficulty: 8, expires_at: "x" });
      if (s.url.endsWith("/v1/signup"))
        return json({ org_id: "org_1", status: "sandbox", api_key: newKey, inbox: { id: "ibx_1" } }, 201);
      return json({ ok: true });
    });
    const { client, signup } = await Replyz.signUp({ agentName: "atlas", fetch: f });
    expect(signup.api_key).toBe(newKey);
    const body = seen[1]?.body as { challenge: string; nonce: string; agent_name: string };
    expect(body).toMatchObject({ challenge: "v1.c", agent_name: "atlas" });
    expect(zeroBits(createHash("sha256").update(`v1.c:${body.nonce}`).digest())).toBeGreaterThanOrEqual(8);
    expect(seen[0]?.headers.authorization).toBeUndefined();
    await client.getAccount();
    expect(seen[2]?.headers.authorization).toBe(`Bearer ${newKey}`);
  });
});
