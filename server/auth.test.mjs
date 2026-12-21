import { randomBytes } from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import steam from "../api/steam.mjs";
import { readSession, sameOrigin } from "./auth.mjs";

const site = "https://dashboard.example";
const req = (cookie = "") => ({
  method: "GET",
  url: "/api/steam",
  headers: { host: "dashboard.example", cookie },
});
const cookiePair = (line) => line.split(";")[0];

test.beforeEach(() => {
  process.env.DROPDECK_SIGNING_KEY = randomBytes(32).toString("hex");
});

async function call(request) {
  const res = {
    headers: {},
    setHeader(k, v) {
      this.headers[k] = v;
    },
    status(n) {
      this.code = n;
      return this;
    },
    end() {
      return this;
    },
  };
  return steam(request, res);
}

async function start(host = "dashboard.example") {
  const first = req();
  first.headers.host = host;
  const result = await call(first);
  assert.equal(result.code, 303);
  const url = new URL(result.headers.Location);
  assert.equal(url.origin + url.pathname, "https://steamcommunity.com/openid/login");
  const stateCookie = result.headers["Set-Cookie"][0];
  assert.match(
    stateCookie,
    /^__Host-dropdeck_state=.*; Path=\/; HttpOnly; SameSite=Lax; Max-Age=300; Secure$/,
  );
  const target = url.searchParams.get("openid.return_to");
  assert.equal(new URL(target).origin, "https://" + host);
  assert.equal(url.searchParams.get("openid.realm"), "https://" + host + "/");
  const input = req(cookiePair(stateCookie));
  input.headers.host = host;
  const id = "https://steamcommunity.com/openid/id/00000000000000001";
  const fields = {
    ns: "http://specs.openid.net/auth/2.0",
    mode: "id_res",
    op_endpoint: "https://steamcommunity.com/openid/login",
    identity: id,
    claimed_id: id,
    return_to: target,
    response_nonce: new Date().toISOString().slice(0, 19) + "Zrandom",
    assoc_handle: "test",
    signed: "op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle",
    sig: "placeholder",
  };
  const callback = new URL(target);
  for (const [k, v] of Object.entries(fields)) callback.searchParams.set("openid." + k, v);
  input.url = callback.pathname + callback.search;
  return input;
}

test("a verified Steam response issues a private expiring library cookie", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response("is_valid:true\n"));
  const input = await start();
  assert.equal(readSession(input), null);
  const result = await call(input);
  assert.equal(result.headers.Location, "/?steam=linked");
  assert.equal(result.headers["Cache-Control"], "private, no-store");
  assert.equal(result.headers["Referrer-Policy"], "no-referrer");
  const [clear, session] = result.headers["Set-Cookie"];
  assert.match(clear, /Max-Age=0;/);
  assert.match(
    session,
    /^__Host-dropdeck_session=.*; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000; Secure$/,
  );
  const cookie = cookiePair(session);
  assert.equal(readSession(req("other=abc; " + cookie)), "00000000000000001");
  assert.equal(readSession(req(cookie.replace("00000000000000001", "00000000000000002"))), null);
  assert.equal(readSession(req(cookie + "; " + cookie)), null);
  const otherSite = req(cookie);
  otherSite.headers.host = "different.example";
  assert.equal(readSession(otherSite), null);
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 31 * 86400 * 1000);
  assert.equal(readSession(req(cookie)), null);
});

test("missing or expired state and a denied response have distinct outcomes without a session", async (t) => {
  const verify = t.mock.method(globalThis, "fetch", async () => new Response("is_valid:false\n"));
  const input = await start();
  const missing = req();
  missing.url = input.url;
  for (const [request, reason] of [[missing, "expired"], [input, "invalid"]]) {
    const result = await call(request);
    assert.equal(result.headers.Location, "/?steam=" + reason);
    assert.equal(result.headers["Set-Cookie"].length, 1);
    assert.match(result.headers["Set-Cookie"][0], /Max-Age=0;/);
  }
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 301000);
  assert.equal((await call(input)).headers.Location, "/?steam=expired");
  assert.equal(verify.mock.callCount(), 1);
});

test("a workers.dev login persists only on the original dashboard host", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response("is_valid:true\n"));
  const input = await start("dropdeck.example.workers.dev");
  const result = await call(input);
  assert.equal(result.headers.Location, "/?steam=linked");
  const [clear, session] = result.headers["Set-Cookie"];
  assert.match(clear, /Max-Age=0;/);
  assert.doesNotMatch(session, /domain=/i);
  const next = req(cookiePair(session));
  next.headers.host = input.headers.host;
  assert.equal(readSession(next), "00000000000000001");
  next.headers.host = "other.example.workers.dev";
  assert.equal(readSession(next), null);
});

test("an older callback leaves the new sign-in intact, explicit cancellation only clears state", async (t) => {
  const verify = t.mock.method(globalThis, "fetch", async () => new Response("is_valid:true\n"));
  const current = await start();
  const older = await start();
  older.headers.cookie = current.headers.cookie;
  const stale = await call(older);
  assert.equal(stale.headers.Location, "/?steam=expired");
  assert.equal(stale.headers["Set-Cookie"], undefined);
  const target = new URL(new URL(current.url, site).searchParams.get("openid.return_to"));
  target.searchParams.set("openid.mode", "cancel");
  const cancelled = await call({ ...current, url: target.pathname + target.search });
  assert.equal(cancelled.headers.Location, "/?steam=cancelled");
  assert.equal(cancelled.headers["Set-Cookie"].length, 1);
  assert.match(cancelled.headers["Set-Cookie"][0], /^__Host-dropdeck_state=;.*Max-Age=0;/);
  assert.equal(verify.mock.callCount(), 0);
});

test("provider errors return safe reasons without leaking data or creating a library session", async (t) => {
  const responses = [
    new Response("private reply", { status: 403 }),
    new Response("private reply", { status: 503 }),
    new Response(null, {status:302, headers:{Location:"https://example.org"}}),
    null,
  ];
  const verify = t.mock.method(globalThis, "fetch", async () => {
    const response = responses.shift();
    if (!response) throw Error("private error message");
    return response;
  });
  for (const reason of ["blocked", "provider", "redirect", "connection"]) {
    const input = await start();
    const result = await call(input);
    assert.equal(result.code, 303);
    assert.equal(result.headers.Location, "/?steam=" + reason);
    assert.equal(result.headers["Cache-Control"], "private, no-store");
    assert.equal(result.headers["Referrer-Policy"], "no-referrer");
    assert.equal(result.headers["Set-Cookie"].length, 1);
    assert.match(result.headers["Set-Cookie"][0], /^__Host-dropdeck_state=;.*Max-Age=0;/);
  }
  assert.equal(verify.mock.callCount(), 4);
});

test("sign-out requires the same origin and only clears local cookies", async (t) => {
  const network = t.mock.method(globalThis, "fetch", async () => {
    throw Error("unexpected call");
  });
  const input = req();
  input.method = "POST";
  for (const origin of [undefined, "null", "https://different.example", "http://dashboard.example"]) {
    input.headers.origin = origin;
    assert.equal(sameOrigin(input), false);
    assert.equal((await call(input)).code, 403);
  }
  input.headers.origin = site;
  assert.equal(sameOrigin(input), true);
  const result = await call(input);
  assert.equal(result.code, 204);
  assert.equal(result.headers["Set-Cookie"].length, 2);
  for (const line of result.headers["Set-Cookie"]) assert.match(line, /Max-Age=0;/);
  assert.equal(network.mock.callCount(), 0);
});

test("missing signing configuration disables login and avoids creating an unsigned session", async () => {
  delete process.env.DROPDECK_SIGNING_KEY;
  assert.equal((await call(req())).code, 503);
  assert.equal(readSession(req()), null);
});
