// Keep the browser origin on Pages, including Steam's OpenID return URL.
// Only production may dispatch requests containing account data.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname !== "dropdeckapp.pages.dev") {
      if (url.pathname !== "/" || url.search) return new Response(null, {status:404});
      return env.DASHBOARD.fetch("https://dropdeckapp.pages.dev/");
    }
    if (url.pathname === "/setup" || url.pathname === "/setup/")
      return Response.redirect(url.origin + "/#auto-claim", 302);
    return env.DASHBOARD.fetch(request);
  }
};
