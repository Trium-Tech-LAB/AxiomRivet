import { describe, expect, it } from "vitest";
import { metered } from "@/lib/baseline-review/run.server";
import type { ModelClient } from "@/lib/llm";

// R79/R81: the calls of a review batch are counted one by one, under a renewed lease.
describe("the review's metered model", () => {
  const stub = (fail: number) => {
    let n = 0;
    return {
      model: "stub",
      async proposeRequirement() {
        n++;
        if (n === fail) throw new Error("provider down");
        return { is_requirement: false, usage: { inputTokens: 10, outputTokens: 2 } };
      },
    } as unknown as ModelClient;
  };

  it("counts every call and its tokens, also when the batch ends on an error", async () => {
    let renewed = 0;
    const { model, meter } = metered(stub(3), async () => {
      renewed++;
    });
    const call = () => model.proposeRequirement("p" as never, {} as never);
    await call();
    await call();
    await expect(call()).rejects.toThrow("provider down");
    expect(meter).toEqual({ calls: 3, inputTokens: 20, outputTokens: 4 });
    expect(renewed).toBe(3);
    expect(model.model).toBe("stub");
  });

  it("makes no call once the lease is lost", async () => {
    const { model, meter } = metered(stub(0), async () => {
      throw new Error("the lease of this review is not held");
    });
    await expect(model.proposeRequirement("p" as never, {} as never)).rejects.toThrow("lease");
    expect(meter.calls).toBe(0);
  });
});
