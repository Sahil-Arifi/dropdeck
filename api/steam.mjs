import { randomBytes } from "node:crypto";
import { authCookie, authReady, readCookie, requestOrigin, sameOrigin } from "../server/auth.mjs";
import { finishSteam, startSteam, SteamError } from "../server/steam.mjs";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  const origin = requestOrigin(req);
  if (!origin) return res.status(400).end();
  const clearState = authCookie(origin, "state");
  if (req.method === "POST") {
    if (!sameOrigin(req)) return res.status(403).end();
    res.setHeader("Set-Cookie", [clearState, authCookie(origin, "session")]);
    return res.status(204).end();
  }
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).end();
  }

  const redirect = (location, cookies) => {
    if (cookies) res.setHeader("Set-Cookie", cookies);
    res.setHeader("Location", location);
    return res.status(303).end();
  };
  const url = new URL(req.url, origin);
  if (!authReady()) return url.search
    ? redirect("/?steam=unavailable", [clearState])
    : res.status(503).end("Steam sign-in is not configured.");
  if (!url.search) {
    const state = randomBytes(32).toString("base64url");
    return redirect(startSteam(origin, state), [authCookie(origin, "state", state, 300)]);
  }

  const state = readCookie(req, "state");
  if (!state) return redirect("/?steam=expired", [clearState]);
  // A callback from an older tab must not clear a more recent login attempt.
  if (url.searchParams.getAll("state").length !== 1 || url.searchParams.get("state") !== state)
    return redirect("/?steam=expired");

  try {
    const id = await finishSteam(url.href, origin, state);
    const session = authCookie(origin, "session", id, 30 * 86400);
    return redirect("/?steam=linked", [clearState, session]);
  } catch (error) {
    // Never put OpenID assertions, raw provider replies or exception messages in URLs.
    const reason = error instanceof SteamError ? error.reason : "unavailable";
    return redirect("/?steam=" + reason, [clearState]);
  }
}
