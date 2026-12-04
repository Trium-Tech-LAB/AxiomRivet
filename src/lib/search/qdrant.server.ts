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

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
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
    return json.result as T;
  }

  /** The running server's version. */
  async version(): Promise<string> {
    let response: Response;
    try {
      response = await fetch(`${this.url}/`, { signal: AbortSignal.timeout(QDRANT_TIMEOUT_MS) });
    } catch (error) {
      throw new QdrantUnavailableError(`Qdrant unreachable: ${(error as Error).message}`);
    }
    const json = (await response.json()) as { version?: string };
    return json.version ?? "unknown";
  }

  async exists(collection: string): Promise<boolean> {
    const result = await this.call<{ exists: boolean }>("GET", `/collections/${collection}/exists`);
    return result.exists;
  }

  async create(collection: string, dimension: number): Promise<void> {
    await this.call("PUT", `/collections/${collection}`, {
      vectors: { size: dimension, distance: "Cosine" },
    });
    await this.call("PUT", `/collections/${collection}/index?wait=true`, {
      field_name: "project_id",
      field_schema: "keyword",
    });
  }

  async drop(collection: string): Promise<void> {
    await this.call("DELETE", `/collections/${collection}`);
  }

  async upsert(collection: string, points: Point[]): Promise<void> {
    if (points.length === 0) return;
    await this.call("PUT", `/collections/${collection}/points?wait=true`, { points });
  }

  /** Points of one project. */
  async count(collection: string, projectId: string): Promise<number> {
    const result = await this.call<{ count: number }>(
      "POST",
      `/collections/${collection}/points/count`,
      { filter: projectFilter(projectId), exact: true },
    );
    return result.count;
  }

  /**
   * The nearest points of one project, by exact search: the per-project collections are small, and
   * an exact search gives the same hits after a rebuild, which an approximate graph does not
   * promise.
   */
  async search(
    collection: string,
    projectId: string,
    vector: number[],
    limit: number,
  ): Promise<Hit[]> {
    const result = await this.call<{ points: { id: string; score: number }[] }>(
      "POST",
      `/collections/${collection}/points/query`,
      {
        query: vector,
        filter: projectFilter(projectId),
        limit,
        params: { exact: true },
        with_payload: false,
      },
    );
    return result.points.map((p) => ({ id: String(p.id), score: p.score }));
  }
}

const projectFilter = (projectId: string) => ({
  must: [{ key: "project_id", match: { value: projectId } }],
});
