// The update channel: which version of AxiomRivet is the latest. A server reads it to show its
// administrator an "Update" button; nothing here is trusted by the server beyond that hint. The
// server verifies the signature of the release's git tag against the keys it was installed with
// before it runs anything (docs/DEPLOY.md, "Upgrade"), so a forged answer from this site can only
// announce a version that the server then refuses.

const GITHUB_LATEST = "https://api.github.com/repos/Trium-Tech-LAB/AxiomRivet/releases/latest";
/** The release page, which redirects to the latest release's tag; not under the API's rate limit,
 * which Cloudflare's shared addresses often exhaust. Drafts and pre-releases are never "latest". */
const RELEASES = "https://github.com/Trium-Tech-LAB/AxiomRivet/releases";
const GITHUB_LATEST_PAGE = `${RELEASES}/latest`;
/** How long one GitHub call may take before the next source is tried. */
const TIMEOUT_MS = 5000;
/** How long an answer is reused, at Cloudflare's edge and by the servers that ask. */
export const RELEASE_TTL_SECONDS = 900;

export type Release = {
  schema: 1;
  version: string;
  tag: string;
  /** Null when only the release page answered. */
  published_at: string | null;
  notes_url: string;
  repository: string;
};

const TAG = /^v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;

/** The manifest of a GitHub release, or null when it is not a published version tag. */
export function toRelease(input: unknown): Release | null {
  if (typeof input !== "object" || input === null) return null;
  const r = input as Record<string, unknown>;
  if (r.draft === true || r.prerelease === true) return null;
  const tag = typeof r.tag_name === "string" ? r.tag_name : "";
  const match = TAG.exec(tag);
  const published = typeof r.published_at === "string" ? r.published_at : "";
  if (!match?.[1] || !published) return null;
  return {
    schema: 1,
    version: match[1],
    tag,
    published_at: published,
    notes_url: `${RELEASES}/tag/${encodeURIComponent(tag)}`,
    repository: "https://github.com/Trium-Tech-LAB/AxiomRivet.git",
  };
}

/** The release the latest-release page redirects to, from its Location header. */
export function fromRedirect(location: string | null): Release | null {
  const match =
    /^https:\/\/github\.com\/Trium-Tech-LAB\/AxiomRivet\/releases\/tag\/([^/?#]+)$/.exec(
      location ?? "",
    );
  if (!match?.[1]) return null;
  const tag = decodeURIComponent(match[1]);
  const version = TAG.exec(tag)?.[1];
  if (!version) return null;
  return {
    schema: 1,
    version,
    tag,
    published_at: null,
    notes_url: `${RELEASES}/tag/${encodeURIComponent(tag)}`,
    repository: "https://github.com/Trium-Tech-LAB/AxiomRivet.git",
  };
}

/** Asks GitHub for the latest release, API first then the release page; the caller caches it. */
export async function fetchLatestRelease(fetcher: typeof fetch = fetch): Promise<Release | null> {
  const headers = { "user-agent": "axiomrivet-site" };
  const api = await fetcher(GITHUB_LATEST, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: {
      ...headers,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
    },
  }).catch(() => null);
  if (api?.ok) {
    const release = toRelease(await api.json().catch(() => null));
    if (release) return release;
  }
  const page = await fetcher(GITHUB_LATEST_PAGE, {
    headers,
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => null);
  if (page === null || page.status < 300 || page.status >= 400) return null;
  return fromRedirect(page.headers.get("location"));
}
