import { describe, expect, it } from "vitest";
import { readLatest } from "@/lib/latest-reading";

/** A promise resolved or rejected when the test says. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function recorder() {
  const seen: string[] = [];
  return {
    seen,
    on: {
      result: (v: string) => seen.push(`result ${v}`),
      error: () => seen.push("error"),
      settled: () => seen.push("settled"),
    },
  };
}

describe("the latest reading of a panel", () => {
  it("shows the reading started last, even when an older one answers after it", async () => {
    const latest = { current: 0 };
    const { seen, on } = recorder();
    const before = deferred<string>();
    const after = deferred<string>();
    const first = readLatest(latest, () => before.promise, on);
    const second = readLatest(latest, () => after.promise, on);
    after.resolve("after the action");
    await second;
    before.resolve("before the action");
    await first;
    expect(seen).toEqual(["result after the action", "settled"]);
  });

  it("drops an older reading's failure, and shows the latest one's", async () => {
    const latest = { current: 0 };
    const { seen, on } = recorder();
    const before = deferred<string>();
    const after = deferred<string>();
    const first = readLatest(latest, () => before.promise, on);
    const second = readLatest(latest, () => after.promise, on);
    before.reject(new Error("older"));
    await first;
    expect(seen).toEqual([]);
    after.reject(new Error("latest"));
    await second;
    expect(seen).toEqual(["error", "settled"]);
  });

  it("shows a single reading as it answers", async () => {
    const latest = { current: 0 };
    const { seen, on } = recorder();
    await readLatest(latest, async () => "only", on);
    expect(seen).toEqual(["result only", "settled"]);
  });
});
