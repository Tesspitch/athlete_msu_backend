export function isAllowedOrigin(request, env) {
  const origin = request.headers.get("Origin");
  if (!origin) return false;
  if (isLocalPreview(request, env)) {
    return origin === new URL(request.url).origin;
  }
  if (origin === new URL(request.url).origin) return true;
  const allowedList = (env.APP_ORIGIN ?? "")
    .split(",")
    .map((item) => item.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  return allowedList.includes(origin);
}

export function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  if (!origin || !isAllowedOrigin(request, env)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Vary": "Origin",
  };
}

export function withCors(response, request, env) {
  const extra = corsHeaders(request, env);
  if (!Object.keys(extra).length) return response;
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(extra)) {
    headers.set(k, v);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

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
  if (!origin) return false;
  if (isLocalPreview(request, env)) {
    const site = request.headers.get("Sec-Fetch-Site");
    if (site && site !== "same-origin") return false;
    return origin === new URL(request.url).origin;
  }
  const isLocalOrigin = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(origin);
  return isAllowedOrigin(request, env) && (origin.startsWith("https://") || isLocalOrigin);
}

export function HTTPSRequired(request, env) {
  return (
    new URL(request.url).protocol !== "https:" && !isLocalPreview(request, env)
  );
}
