const route = "/api/admin/preview-media";
const maxBytes = 4 * 1024 * 1024;
const imageKey = /^event-details\/[a-f0-9-]{36}\.(?:jpg|png|webp)$/;
const imageTypes = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

function imageExtension(data) {
  if (data[0] === 255 && data[1] === 216 && data[2] === 255) return "jpg";
  if (
    [137, 80, 78, 71, 13, 10, 26, 10].every(
      (byte, index) => data[index] === byte,
    )
  )
    return "png";
  const header = new TextDecoder().decode(data.subarray(0, 12));
  if (header.startsWith("RIFF") && header.endsWith("WEBP")) return "webp";
  return null;
}

export default {
  async fetch(request, env) {
    if (env.LOCAL_ADMIN_PREVIEW !== "1" || !env.EVENT_MEDIA)
      return new Response(null, { status: 404 });
    const { pathname } = new URL(request.url);

    if (request.method === "POST" && pathname === route) {
      // Public deployments must replace this preview gate with the Admin authorization middleware.
      const fetchSite = request.headers.get("Sec-Fetch-Site");
      if (fetchSite && fetchSite !== "same-origin")
        return new Response(null, { status: 403 });
      const size = Number(request.headers.get("Content-Length"));
      if (!Number.isInteger(size) || size < 1 || size > maxBytes)
        return new Response(null, { status: 413 });

      const data = new Uint8Array(await request.arrayBuffer());
      if (data.byteLength !== size) return new Response(null, { status: 400 });
      const extension = imageExtension(data);
      if (
        !extension ||
        request.headers.get("Content-Type") !== imageTypes[extension]
      ) {
        return new Response(null, { status: 415 });
      }

      const key = `event-details/${crypto.randomUUID()}.${extension}`;
      await env.EVENT_MEDIA.put(key, data, {
        httpMetadata: { contentType: imageTypes[extension] },
      });
      return Response.json({ key, url: `${route}/${key}` }, { status: 201 });
    }

    if (request.method === "GET" && pathname.startsWith(route + "/")) {
      const key = pathname.slice(route.length + 1);
      if (!imageKey.test(key)) return new Response(null, { status: 404 });

      const object = await env.EVENT_MEDIA.get(key);
      if (!object) return new Response(null, { status: 404 });
      const headers = new Headers({
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
      });
      object.writeHttpMetadata(headers);
      return new Response(object.body, { headers });
    }

    return new Response(null, { status: 404 });
  },
};
