// The few Node APIs test/admin.test.ts uses to run the site's migrations in SQLite. The site's
// type check keeps Node's own types out, so that no Worker source can lean on a Node API.
declare module "node:fs" {
  export function readFileSync(path: URL, encoding: "utf8"): string;
  export function readdirSync(path: URL): string[];
}

declare module "node:sqlite" {
  type Value = null | number | bigint | string;
  export class StatementSync {
    all(...params: Value[]): unknown[];
    get(...params: Value[]): unknown;
    run(...params: Value[]): { changes: number | bigint };
  }
  export class DatabaseSync {
    constructor(path: string);
    exec(sql: string): void;
    prepare(sql: string): StatementSync;
  }
}

interface ImportMeta {
  readonly url: string;
}
