export function apiJson(body, status = 200, extra = {}) {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "same-origin",
      ...extra,
    },
  });
}

export function isLocalPreview(request, env) {
  const url = new URL(request.url);
  return (
    env.LOCAL_ADMIN_PREVIEW === "1" &&
    url.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  );
}

export function permitsWrite(request, env) {
  const origin = request.headers.get("Origin");
  const site = request.headers.get("Sec-Fetch-Site");
  if (!origin || (site && site !== "same-origin")) return false;
  if (isLocalPreview(request, env))
    return origin === new URL(request.url).origin;
  return (
    origin === env.APP_ORIGIN &&
    origin.startsWith("https://") &&
    origin === new URL(request.url).origin
  );
}

export function HTTPSRequired(request, env) {
  return (
    new URL(request.url).protocol !== "https:" && !isLocalPreview(request, env)
  );
}
