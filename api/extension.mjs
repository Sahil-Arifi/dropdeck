const id = "nbjmggkglanmfdkbadebglpcpodcclkp";
const url = "https://chromewebstore.google.com/detail/" + id + "?hl=en";

// Unpublished items also return HTTP 200. Only show an install button when
// Google's public page identifies this exact extension and its publisher title.
async function available() {
  try {
    const response = await fetch(url, { credentials: "omit", signal: AbortSignal.timeout(4500) });
    if (!response.ok || !response.headers.get("content-type")?.includes("text/html")) return false;
    const html = await response.text();
    const meta = html.match(/<meta property="og:url" content="([^"]+)"/i)?.[1];
    if (!meta || !/<title>Dropdeck\b[^<]*Chrome Web Store<\/title>/i.test(html)) return false;
    const page = new URL(meta);
    return page.origin === "https://chromewebstore.google.com" &&
      /^\/detail\/[\w-]+\/[a-p]{32}$/.test(page.pathname) && page.pathname.endsWith("/" + id);
  } catch {
    return false;
  }
}

export default async function extension(req, res) {
  if (req.method !== "GET") return res.status(405).end();
  const ready = await available();
  res.setHeader("Cache-Control", "public, max-age=300, s-maxage=" + (ready ? 21600 : 1800));
  res.json({ available: ready });
}
