import { describe, expect, it } from "vitest";
import {
  DEFAULT_CEILING_BYTES,
  expandedLimit,
  HEAP_PER_EXPANDED_BYTE,
  MemoryGate,
  memoryForOffice,
} from "@/lib/office-memory";

const MB = 1024 * 1024;
const GB = 1024 * MB;

describe("memory for Office files", () => {
  it("takes half the container's memory when the heap limit is above it", () => {
    expect(memoryForOffice({ heapLimit: 8 * GB, constrained: 4 * GB, total: 32 * GB })).toBe(
      2 * GB,
    );
  });

  it("takes the heap limit when it is the lower", () => {
    expect(memoryForOffice({ heapLimit: 1 * GB, constrained: 4 * GB, total: 32 * GB })).toBe(
      1 * GB,
    );
  });

  it("takes half the machine's memory when no container limit is known", () => {
    expect(memoryForOffice({ heapLimit: 16 * GB, constrained: 0, total: 8 * GB })).toBe(4 * GB);
    // A limit above the machine's memory means no limit.
    expect(memoryForOffice({ heapLimit: 16 * GB, constrained: 2 ** 62, total: 8 * GB })).toBe(
      4 * GB,
    );
  });
});

describe("cap on the expanded size of an Office file", () => {
  // The reference deployment: a 4 GB container, with Node's heap limit above it.
  const server = { heapLimit: 4 * GB, constrained: 4 * GB, total: 16 * GB };
  const safe = Math.floor((2 * GB) / HEAP_PER_EXPANDED_BYTE);

  it("follows the memory by default, far above the former 20 MB", () => {
    expect(expandedLimit(server, undefined)).toEqual({ bytes: safe, warning: null });
    expect(safe).toBe(128 * MB);
  });

  it("never goes above the former 200 MB total by default, however large the memory", () => {
    const large = { heapLimit: 32 * GB, constrained: 0, total: 128 * GB };
    expect(expandedLimit(large, undefined).bytes).toBe(DEFAULT_CEILING_BYTES);
  });

  it("is lowered by the operator's setting", () => {
    expect(expandedLimit(server, "50")).toEqual({ bytes: 50 * MB, warning: null });
  });

  it("is raised by the setting only as far as the memory allows, with a warning", () => {
    const large = { heapLimit: 32 * GB, constrained: 0, total: 128 * GB };
    expect(expandedLimit(large, "500")).toEqual({ bytes: 500 * MB, warning: null });
    const capped = expandedLimit(server, "500");
    expect(capped.bytes).toBe(safe);
    expect(capped.warning).toMatch(/capped at 128 MB/);
  });

  it.each(["abc", "0", "-5", "12.5"])("ignores the setting %s, with a warning", (setting) => {
    const limit = expandedLimit(server, setting);
    expect(limit.bytes).toBe(safe);
    expect(limit.warning).toMatch(/not a whole number/);
  });

  it("takes an empty setting as no setting", () => {
    expect(expandedLimit(server, "  ")).toEqual({ bytes: safe, warning: null });
  });
});

describe("memory gate", () => {
  const deferred = () => {
    let resolve = () => {};
    const promise = new Promise<void>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  };

  it("makes a file wait while the files held would pass the budget with it", async () => {
    const gate = new MemoryGate(() => 100);
    const first = deferred();
    const order: string[] = [];
    const a = gate.run(70, async () => {
      order.push("a starts");
      await first.promise;
      order.push("a ends");
    });
    const b = gate.run(70, async () => {
      order.push("b starts");
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(order).toEqual(["a starts"]);
    expect(gate.inUse).toBe(70);
    first.resolve();
    await Promise.all([a, b]);
    expect(order).toEqual(["a starts", "a ends", "b starts"]);
    expect(gate.inUse).toBe(0);
  });

  it("lets files that fit together run at once", async () => {
    const gate = new MemoryGate(() => 100);
    const hold = deferred();
    const a = gate.run(40, () => hold.promise);
    let bRan = false;
    await gate.run(40, async () => {
      bRan = true;
    });
    expect(bRan).toBe(true);
    hold.resolve();
    await a;
  });

  it("admits waiting files in their order: a small file never passes a large one", async () => {
    const gate = new MemoryGate(() => 100);
    const first = deferred();
    const order: string[] = [];
    const a = gate.run(60, async () => {
      await first.promise;
      order.push("a");
    });
    const large = gate.run(90, async () => {
      order.push("large");
    });
    // Would fit beside a, but waits behind the large file.
    const small = gate.run(10, async () => {
      order.push("small");
    });
    await Promise.resolve();
    expect(order).toEqual([]);
    first.resolve();
    await Promise.all([a, large, small]);
    expect(order).toEqual(["a", "large", "small"]);
    expect(gate.inUse).toBe(0);
  });

  it("admits a file alone even over the budget, and frees its share when it fails", async () => {
    const gate = new MemoryGate(() => 100);
    await expect(
      gate.run(150, async () => {
        throw new Error("unreadable");
      }),
    ).rejects.toThrow("unreadable");
    expect(gate.inUse).toBe(0);
  });
});
