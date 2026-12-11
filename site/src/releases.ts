// The update channel: which version of AxiomRivet is the latest. A server reads it to show its
// administrator an "Update" button; nothing here is trusted by the server beyond that hint. The
// server verifies the signature of the release's git tag against the keys it was installed with
// before it runs anything (docs/DEPLOY.md, "Upgrade"), so a forged answer from this site can only
// announce a version that the server then refuses.

const GITHUB_LATEST = "https://api.github.com/repos/Trium-Tech-LAB/AxiomRivet/releases/latest";
/** How long an answer is reused, at Cloudflare's edge and by the servers that ask. */
export const RELEASE_TTL_SECONDS = 900;

export type Release = {
  schema: 1;
  version: string;
  tag: string;
  published_at: string;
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
  const url = typeof r.html_url === "string" ? r.html_url : "";
  if (!match?.[1] || !published || !url.startsWith("https://github.com/")) return null;
  return {
    schema: 1,
    version: match[1],
    tag,
    published_at: published,
    notes_url: url,
    repository: "https://github.com/Trium-Tech-LAB/AxiomRivet.git",
  };
}

/** Asks GitHub for the latest release; the caller caches the answer. */
export async function fetchLatestRelease(fetcher: typeof fetch = fetch): Promise<Release | null> {
  const response = await fetcher(GITHUB_LATEST, {
    headers: {
      accept: "application/vnd.github+json",
      "user-agent": "axiomrivet-site",
      "x-github-api-version": "2022-11-28",
    },
  });
  if (!response.ok) return null;
  return toRelease(await response.json());
}
