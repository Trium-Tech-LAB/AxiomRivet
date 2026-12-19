import { describe, expect, it } from "vitest";
import { inRenderSlot, RENDER_SLOTS } from "@/lib/ocr/zone";

describe("render slots", () => {
  it("runs at most RENDER_SLOTS renderings at once and lets the others wait their turn", async () => {
    const count = RENDER_SLOTS + 3;
    let running = 0;
    let most = 0;
    const releases: (() => void)[] = [];
    const runs = Array.from({ length: count }, (_, i) =>
      inRenderSlot(async () => {
        running++;
        most = Math.max(most, running);
        await new Promise<void>((resolve) => releases.push(resolve));
        running--;
        return i;
      }),
    );
    for (let released = 0; released < count; released++) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      expect(running).toBeLessThanOrEqual(RENDER_SLOTS);
      releases.shift()?.();
    }
    expect(await Promise.all(runs)).toEqual(Array.from({ length: count }, (_, i) => i));
    expect(most).toBe(RENDER_SLOTS);
  });

  it("frees the slot of a rendering that fails", async () => {
    const failures = Array.from({ length: RENDER_SLOTS }, () =>
      inRenderSlot(() => Promise.reject(new Error("stopped"))),
    );
    for (const failure of failures) await expect(failure).rejects.toThrow("stopped");
    await expect(inRenderSlot(async () => "next")).resolves.toBe("next");
  });
});
