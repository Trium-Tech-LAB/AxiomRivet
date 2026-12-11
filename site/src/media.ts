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

/** One byte range of an object of `size` bytes, from a Range header; "unsatisfiable" when it
 * cannot be served, null when the header is absent or not a single byte range (the whole file). */
export function parseRange(
  header: string | null,
  size: number,
): { offset: number; length: number } | "unsatisfiable" | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec((header ?? "").trim());
  if (!match || (match[1] === "" && match[2] === "")) return null;
  let start: number;
  let end: number;
  if (match[1] === "") {
    // A suffix: the last N bytes, all of them when N exceeds the size.
    const suffix = Number(match[2]);
    if (suffix === 0) return "unsatisfiable";
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
  }
  if (start >= size || end < start) return "unsatisfiable";
  return { offset: start, length: end - start + 1 };
}

export async function serveMedia(
  bucket: R2Bucket,
  key: string,
  request: Request,
): Promise<Response> {
  const head = await bucket.head(key);
  if (head === null) {
    return new Response("Not found", {
      status: 404,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }
  const headers = new Headers();
  head.writeHttpMetadata(headers);
  headers.set("etag", head.httpEtag);
  headers.set("accept-ranges", "bytes");
  // Fonts never change under one name; the rest may be replaced by the maintainer.
  headers.set(
    "cache-control",
    key.endsWith(".woff2") ? "public, max-age=31536000, immutable" : "public, max-age=86400",
  );
  const extension = key.split(".").pop() ?? "";
  headers.set("content-type", TYPES[extension] ?? "application/octet-stream");
  const ifNoneMatch = request.headers.get("if-none-match");
  if (ifNoneMatch && ifNoneMatch.split(",").some((tag) => tag.trim() === head.httpEtag)) {
    return new Response(null, { status: 304, headers });
  }
  const range = parseRange(request.headers.get("range"), head.size);
  if (range === "unsatisfiable") {
    headers.set("content-range", `bytes */${head.size}`);
    return new Response(null, { status: 416, headers });
  }
  const isHead = request.method === "HEAD";
  if (range !== null) {
    headers.set(
      "content-range",
      `bytes ${range.offset}-${range.offset + range.length - 1}/${head.size}`,
    );
    headers.set("content-length", String(range.length));
    const part = isHead ? null : await bucket.get(key, { range });
    return new Response(part?.body ?? null, { status: 206, headers });
  }
  headers.set("content-length", String(head.size));
  const whole = isHead ? null : await bucket.get(key);
  return new Response(whole?.body ?? null, { headers });
}
