// The presentation video and its poster, kept in an R2 bucket rather than in git (the repository
// holds no binary that is not a listed test fixture). Byte ranges are served, so a browser can
// seek in the video without downloading all of it.

const TYPES: Record<string, string> = {
  mp4: "video/mp4",
  jpg: "image/jpeg",
  webm: "video/webm",
  png: "image/png",
  webp: "image/webp",
  woff2: "font/woff2",
  vtt: "text/vtt; charset=utf-8",
};

/** The object key of a /media/ path, or null for anything that is not a plain file name. */
export function mediaKey(pathname: string): string | null {
  const match = /^\/media\/([a-z0-9][a-z0-9-]*\.(mp4|jpg|png|webp|woff2|webm|vtt))$/.exec(pathname);
  return match?.[1] ?? null;
}

export async function serveMedia(
  bucket: R2Bucket,
  key: string,
  request: Request,
): Promise<Response> {
  const object = await bucket.get(key, { range: request.headers, onlyIf: request.headers });
  if (object === null) return new Response("Not found", { status: 404 });
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("etag", object.httpEtag);
  headers.set("accept-ranges", "bytes");
  // Fonts never change under one name; the rest may be replaced by the maintainer.
  headers.set(
    "cache-control",
    key.endsWith(".woff2") ? "public, max-age=31536000, immutable" : "public, max-age=86400",
  );
  const extension = key.split(".").pop() ?? "";
  headers.set("content-type", TYPES[extension] ?? "application/octet-stream");
  // A conditional request that matched: the object has no body.
  if (!("body" in object)) return new Response(null, { status: 304, headers });
  const range = object.range as { offset?: number; length?: number; suffix?: number } | undefined;
  if (range && request.headers.has("range")) {
    const offset = range.offset ?? object.size - (range.suffix ?? 0);
    const length = range.length ?? object.size - offset;
    headers.set("content-range", `bytes ${offset}-${offset + length - 1}/${object.size}`);
    headers.set("content-length", String(length));
    return new Response(request.method === "HEAD" ? null : object.body, { status: 206, headers });
  }
  headers.set("content-length", String(object.size));
  return new Response(request.method === "HEAD" ? null : object.body, { headers });
}
