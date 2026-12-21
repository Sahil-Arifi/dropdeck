import assert from "node:assert/strict";
import test from "node:test";
import { finishSteam, startSteam } from "./steam.mjs";

const site = "https://dashboard.example";
const state = "test-state-for-local-only-verification";
const target = site + "/api/steam?state=" + state;
const provider = "https://steamcommunity.com/openid/login";
const ns = "http://specs.openid.net/auth/2.0";
const id = "00000000000000001";
const identity = "https://steamcommunity.com/openid/id/" + id;
const signed = "signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle";
const nonceAt = (time) => new Date(time).toISOString().slice(0, 19) + "Zrandom";

function assertion(changes = {}) {
  const url = new URL(target);
  const fields = {
    ns,
    mode: "id_res",
    op_endpoint: provider,
    identity,
    claimed_id: identity,
    return_to: target,
    response_nonce: nonceAt(Date.now()),
    assoc_handle: "mock-handle",
    signed,
    sig: "fake+/=",
    ...changes,
  };
  for (const [field, value] of Object.entries(fields)) url.searchParams.set("openid." + field, value);
  return url.href;
}

test("starts only a Steam-hosted identity request", () => {
  const url = new URL(startSteam(site, state));
  assert.equal(url.origin + url.pathname, provider);
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    "openid.ns": ns,
    "openid.mode": "checkid_setup",
    "openid.realm": site + "/",
    "openid.return_to": target,
    "openid.identity": ns + "/identifier_select",
    "openid.claimed_id": ns + "/identifier_select",
  });
  assert.doesNotThrow(() => startSteam("http://localhost:3000", state));
  assert.throws(() => startSteam("http://dashboard.example", state));
  assert.throws(() => startSteam(site + "/unexpected", state));
  assert.throws(() => startSteam(site, ""));
});

test("requires a direct Steam verdict and preserves the SteamID as a string", async (t) => {
  const input = assertion() + "&local=only";
  const verify = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, provider);
    assert.equal(options.method, "POST");
    assert.equal(options.redirect, "manual");
    assert.equal(options.credentials, "omit");
    assert.equal(options.headers["Content-Type"], "application/x-www-form-urlencoded;charset=UTF-8");
    assert.equal(options.headers.Accept, "text/plain");
    assert.equal(typeof options.body, "string");
    const expected = new URL(input).searchParams;
    expected.delete("state");
    expected.delete("local");
    expected.set("openid.mode", "check_authentication");
    assert.equal(options.body.toString(), expected.toString());
    return new Response("ns:" + ns + "\r\nis_valid:true\r\n");
  });
  assert.equal(await finishSteam(input, site, state), id);
  assert.equal(verify.mock.callCount(), 1);
});

test("Steam's Base64 plus signs survive the callback and form verification exactly once", async (t) => {
  const nonce = nonceAt(Date.now()) + "+/abc=";
  const encoded = assertion({ response_nonce: nonce });
  const verify = t.mock.method(globalThis, "fetch", async (_, options) => {
    const fields = new URLSearchParams(options.body);
    assert.equal(fields.get("openid.response_nonce"), nonce);
    assert.equal(fields.get("openid.sig"), "fake+/=");
    assert.equal(fields.get("openid.mode"), "check_authentication");
    assert.equal(fields.get("openid.return_to"), target);
    return new Response("is_valid:true\n");
  });
  for (const input of [encoded, encoded.replaceAll("%2B", "+")])
    assert.equal(await finishSteam(input, site, state), id);
  assert.equal(verify.mock.callCount(), 2);
});

test("rejects malformed or misdirected callbacks before verification", async (t) => {
  const network = t.mock.method(globalThis, "fetch", () => {
    throw Error("unexpected verification");
  });
  for (const input of [
    assertion().replace(site, "https://different.example"),
    assertion().replace("/api/steam", "/other"),
    assertion() + "&state=" + state,
    assertion() + "&openid.mode=id_res",
    assertion({ return_to: target + "changed" }),
    assertion({ ns: "wrong" }),
    assertion({ op_endpoint: "https://different.example/openid/login" }),
    assertion({ mode: "cancel" }),
    assertion({ identity: identity.slice(0, -1) + "0" }),
    assertion({ identity: "bad", claimed_id: "bad" }),
    assertion({ sig: "" }),
    assertion({ response_nonce: nonceAt(Date.now() - 3600000) }),
    assertion({ response_nonce: nonceAt(Date.now() + 3600000) }),
    assertion({ response_nonce: "missing" }),
    ...signed
      .split(",")
      .slice(1)
      .map((key) =>
        assertion({
          signed: signed
            .split(",")
            .filter((field) => field !== key)
            .join(","),
        }),
      ),
  ])
    await assert.rejects(finishSteam(input, site, state), /Steam could not verify/);
  await assert.rejects(finishSteam(assertion(), site, undefined));
  await assert.rejects(finishSteam(assertion(), site, "different"));
  assert.equal(network.mock.callCount(), 0);
});

test("fails closed for invalid signatures, ambiguous responses and network errors", async (t) => {
  const replies = [
    new Response("is_valid:false\n"),
    new Response("is_valid:true\nis_valid:false\n"),
    new Response("ns:wrong\nis_valid:true\n"),
    new Response("not_is_valid:true\n"),
    new Response("is_valid:true\n", { status: 503 }),
    null,
  ];
  const verify = t.mock.method(globalThis, "fetch", async () => {
    const response = replies.shift();
    if (!response) throw new Error("offline");
    return response;
  });
  for (let i = 0; i < 6; i++) await assert.rejects(finishSteam(assertion(), site, state));
  assert.equal(verify.mock.callCount(), 6);
});
