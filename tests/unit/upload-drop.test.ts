import { describe, expect, it } from "vitest";
import { dropShape, MAX_DROP_FILES } from "@/lib/upload/upload";

// R125: the import screen's manifest is checked for its shape alone before the caller is known;
// its entries are parsed only once the caller is signed in (openDropFn's handler).
describe("the shape of a drop's manifest", () => {
  it("refuses anything but an object with a list of files", () => {
    for (const data of [null, undefined, "x", 3, [], { files: "x" }, { projectId: "p" }])
      expect(() => dropShape(data)).toThrow();
  });

  it("refuses a list over the screen's limit without reading its entries", () => {
    let read = 0;
    const entry = new Proxy(
      {},
      {
        get: () => {
          read++;
          return undefined;
        },
      },
    );
    const files = Array.from({ length: MAX_DROP_FILES + 1 }, () => entry);
    expect(() => dropShape({ projectId: "p", files })).toThrow();
    expect(read).toBe(0);
  });

  it("reads no entry of a list within the limit", () => {
    let read = 0;
    const entry = new Proxy(
      {},
      {
        get: () => {
          read++;
          return undefined;
        },
      },
    );
    const shaped = dropShape({ projectId: "p", files: [entry, entry] });
    expect(shaped.files).toHaveLength(2);
    expect(read).toBe(0);
  });
});
