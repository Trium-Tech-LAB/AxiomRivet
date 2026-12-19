import { describe, expect, it } from "vitest";
import { challengeAndVerify } from "@/lib/challenge.server";

/** An auth client whose challengeAndVerify answers the errors given, one per call, then success. */
function client(errors: ({ status: number; message: string } | null)[]) {
  const calls: { factorId: string; code: string }[] = [];
  return {
    calls,
    auth: {
      mfa: {
        challengeAndVerify: async (input: { factorId: string; code: string }) => {
          calls.push(input);
          const error = errors.shift() ?? null;
          return { data: error ? null : {}, error };
        },
      },
    },
  };
}

describe("challengeAndVerify", () => {
  it("tries once more after a server error of Auth, then succeeds", async () => {
    // Auth refuses a challenge whose time another factor was challenged at (a unique key on
    // mfa_factors.last_challenged_at) with a 500; the next challenge has another time.
    const db = client([{ status: 500, message: "Unexpected failure" }]);
    expect(await challengeAndVerify(db, "f", "123456")).toBeNull();
    expect(db.calls).toHaveLength(2);
  });

  it("does not try again after a refused code", async () => {
    const db = client([{ status: 422, message: "Invalid TOTP code entered" }]);
    expect((await challengeAndVerify(db, "f", "000000"))?.status).toBe(422);
    expect(db.calls).toHaveLength(1);
  });

  it("gives the second server error back", async () => {
    const db = client([
      { status: 500, message: "Unexpected failure" },
      { status: 500, message: "Unexpected failure" },
    ]);
    expect((await challengeAndVerify(db, "f", "123456"))?.status).toBe(500);
    expect(db.calls).toHaveLength(2);
  });
});
