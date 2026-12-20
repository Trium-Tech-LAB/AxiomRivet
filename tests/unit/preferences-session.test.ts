import { describe, expect, it } from "vitest";
import { hasSession } from "@/lib/preferences.server";

/** A client whose session is the one given, and which fails if a table is read. */
const client = (session: object | null) => ({
  auth: { getSession: async () => ({ data: { session }, error: null }) },
  from: () => {
    throw new Error("a table was read");
  },
});

describe("preferences before sign-in", () => {
  it("reads no table without a session, so that the sign-in page asks the database nothing", async () => {
    // The health check fetches /login every 10 s: each anonymous read of person_preference was
    // a "permission denied" in the database's log.
    expect(await hasSession(client(null))).toBe(false);
  });

  it("reads the person's row once a session exists", async () => {
    expect(await hasSession(client({ access_token: "t" }))).toBe(true);
  });
});
