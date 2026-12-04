import { z } from "zod";
import { QDRANT_TIMEOUT_MS, qdrantUrl } from "./config";

/** Qdrant could not answer: the search falls back to full text. */
export class QdrantUnavailableError extends Error {}

export interface Point {
  /** The fragment id. */
  id: string;
  vector: number[];
  payload: { project_id: string };
}
export interface Hit {
  id: string;
  score: number;
}

/**
 * The few calls of the Qdrant REST API the index needs. A point holds a fragment id, its vector
 * and its project id: no text, nothing Postgres does not hold.
 */
export class Qdrant {
  constructor(
    readonly url = qdrantUrl(),
    private readonly apiKey = process.env.QDRANT_API_KEY,
  ) {}

  private async call<T>(
    method: string,
    path: string,
    body: unknown,
    schema: z.ZodType<T>,
  ): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.url}${path}`, {
        method,
        headers: {
          "content-type": "application/json",
          ...(this.apiKey ? { "api-key": this.apiKey } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(QDRANT_TIMEOUT_MS * (method === "GET" ? 1 : 10)),
      });
    } catch (error) {
      throw new QdrantUnavailableError(`Qdrant unreachable: ${(error as Error).message}`);
    }
    const json = (await response.json().catch(() => ({}))) as { result?: T; status?: unknown };
    if (!response.ok)
      throw new QdrantUnavailableError(
        `Qdrant ${method} ${path} answered ${response.status}: ${JSON.stringify(json.status)}`,
      );
    // An answer of another shape is Qdrant failing, never an error that stops an assessment run.
    const parsed = schema.safeParse(json.result);
    if (!parsed.success)
      throw new QdrantUnavailableError(`Qdrant ${method} ${path} answered an unexpected shape`);
    return parsed.data;
  }

  /** The running server's version. */
  async version(): Promise<string> {
    let response: Response;
    try {
      response = await fetch(`${this.url}/`, {
        headers: this.apiKey ? { "api-key": this.apiKey } : {},
        signal: AbortSignal.timeout(QDRANT_TIMEOUT_MS),
      });
    } catch (error) {
      throw new QdrantUnavailableError(`Qdrant unreachable: ${(error as Error).message}`);
    }
    const json = (await response.json()) as { version?: string };
    return json.version ?? "unknown";
  }

  async exists(collection: string): Promise<boolean> {
    const result = await this.call("GET", `/collections/${collection}/exists`, undefined, Exists);
    return result.exists;
  }

  async create(collection: string, dimension: number): Promise<void> {
    await this.call(
      "PUT",
      `/collections/${collection}`,
      { vectors: { size: dimension, distance: "Cosine" } },
      z.unknown(),
    );
    await this.call(
      "PUT",
      `/collections/${collection}/index?wait=true`,
      { field_name: "project_id", field_schema: "keyword" },
      z.unknown(),
    );
  }

  async drop(collection: string): Promise<void> {
    await this.call("DELETE", `/collections/${collection}`, undefined, z.unknown());
  }

  async upsert(collection: string, points: Point[]): Promise<void> {
    if (points.length === 0) return;
    await this.call("PUT", `/collections/${collection}/points?wait=true`, { points }, z.unknown());
  }

  /** Points of one project. */
  async count(collection: string, projectId: string): Promise<number> {
    const result = await this.call(
      "POST",
      `/collections/${collection}/points/count`,
      { filter: projectFilter(projectId), exact: true },
      Count,
    );
    return result.count;
  }

  /**
   * The nearest points of one project, by exact search: the per-project collections are small, and
   * an exact search gives the same hits after a rebuild, which an approximate graph does not
   * promise. Qdrant orders equal scores by storage order, which a rebuild changes, and its limit
   * can cut a tie anywhere: the search widens until every point scoring like the last one kept is
   * fetched, then orders equal scores by id.
   */
  async search(
    collection: string,
    projectId: string,
    vector: number[],
    limit: number,
  ): Promise<Hit[]> {
    for (let fetch = limit * OVER_FETCH; ; fetch *= OVER_FETCH) {
      const result = await this.call(
        "POST",
        `/collections/${collection}/points/query`,
        {
          query: vector,
          filter: projectFilter(projectId),
          limit: fetch,
          params: { exact: true },
          with_payload: false,
        },
        z.object({
          points: z.array(z.object({ id: z.uuid(), score: z.number() })).max(fetch),
        }),
      );
      const points = result.points.sort(
        (a, b) => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      );
      const boundary = points[limit - 1]?.score;
      const last = points.at(-1)?.score;
      // Complete when the project has no more points, or when the fetch ends below the boundary.
      if (points.length < fetch || boundary === undefined || last === undefined || last < boundary)
        return points.slice(0, limit);
    }
  }
}

/** Hits fetched per hit kept, so that equal scores at the limit are ordered by id, not storage. */
const OVER_FETCH = 4;
const Exists = z.object({ exists: z.boolean() });
const Count = z.object({ count: z.number().int().nonnegative() });

const projectFilter = (projectId: string) => ({
  must: [{ key: "project_id", match: { value: projectId } }],
});
