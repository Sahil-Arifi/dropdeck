// Steam's published OpenID 2.0 endpoint. The dashboard only receives an identity.
const provider = "https://steamcommunity.com/openid/login";
const ns = "http://specs.openid.net/auth/2.0";
const signedFields = ["op_endpoint", "claimed_id", "identity", "return_to", "response_nonce", "assoc_handle"];

export class SteamError extends Error {
  constructor(reason) {
    super("Steam could not verify this sign-in. Please try again.");
    this.reason = reason;
  }
}

function check(condition, reason = "invalid") {
  if (!condition) throw new SteamError(reason);
}

function callback(origin, state) {
  const site = new URL(origin);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(site.hostname);
  check(site.protocol === "https:" || (local && site.protocol === "http:"));
  check(site.href === site.origin + "/");
  check(typeof state === "string" && state.length > 0 && state.length <= 512);
  const url = new URL("/api/steam", site);
  url.searchParams.set("state", state);
  return url;
}

export function startSteam(origin, state) {
  const target = callback(origin, state);
  const url = new URL(provider);
  url.search = new URLSearchParams({
    "openid.ns": ns,
    "openid.mode": "checkid_setup",
    "openid.realm": target.origin + "/",
    "openid.return_to": target.href,
    "openid.identity": ns + "/identifier_select",
    "openid.claimed_id": ns + "/identifier_select",
  }).toString();
  return url.href;
}

// Supply the dashboard origin and the short-lived state from its HttpOnly cookie.
// Clear the cookie on success and failure. Steam verifies the one-use assertion.
export async function finishSteam(requestUrlString, expectedOrigin, expectedState) {
  const target = callback(expectedOrigin, expectedState);
  const url = new URL(requestUrlString);
  check(url.origin === target.origin && url.pathname === target.pathname);
  check(!url.username && !url.password && !url.hash);
  // A literal + in a Base64 nonce or signature must survive the form-encoded
  // verification POST. No supported Steam assertion field uses spaces.
  const params = new URLSearchParams(url.search.replaceAll("+", "%2B"));
  check(params.getAll("state").length === 1 && params.get("state") === expectedState);

  const body = new URLSearchParams();
  for (const [key, value] of params) {
    if (!key.startsWith("openid.")) continue;
    check(!body.has(key) && /^openid\.[a-z_]+$/.test(key) && value && !/[\r\n\0]/.test(value));
    body.set(key, value);
  }
  const get = (key) => body.get("openid." + key);
  if (get("mode") === "cancel") throw new SteamError("cancelled");
  check(get("ns") === ns && get("mode") === "id_res" && get("op_endpoint") === provider);
  check(get("return_to") === target.href && get("identity") === get("claimed_id"));
  const match = /^https?:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/.exec(get("claimed_id") || "");
  check(match && get("sig") && get("signed"));
  const signed = get("signed").split(",");
  check(signedFields.every((key) => signed.includes(key)) && signed.every((key) => get(key)));
  const nonce = get("response_nonce");
  check(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ[!-~]{0,235}$/.test(nonce));
  check(Math.abs(Date.now() - Date.parse(nonce.slice(0, 20))) <= 5 * 60 * 1000, "expired");

  // OpenID Authentication 2.0 §11.4.2, direct verification without an association.
  body.set("openid.mode", "check_authentication");
  const response = await fetch(provider, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8", Accept: "text/plain" },
    body: body.toString(),
    redirect: "manual",
    credentials: "omit",
    signal: AbortSignal.timeout(8000),
  }).catch((error) => {
    throw new SteamError(error?.name === "TimeoutError" ? "timeout" : "connection");
  });
  if (!response.ok) {
    // No redirects, no forwarding, and no provider payloads in errors.
    const reasons = { 400:"malformed", 403:"blocked", 405:"method", 429:"limited" };
    throw new SteamError(reasons[response.status] ||
      (response.status >= 300 && response.status < 400 ? "redirect" :
       response.status >= 500 ? "provider" : "unavailable"));
  }
  const lines = (await response.text()).split(/\r?\n/);
  const verdicts = lines.filter((line) => line.startsWith("is_valid:"));
  check(verdicts.length === 1 && verdicts[0] === "is_valid:true");
  check(lines.every((line) => !line.startsWith("ns:") || line === "ns:" + ns));
  return match[1];
}
