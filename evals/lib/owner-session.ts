// A session of the project's owner, minted without touching the owner's password, so that the
// measurement reads and writes under row-level security like the application does. The database
// requires the second factor (R2): the session is raised to `aal2` with a code computed from the
// owner's enrolled factor, read from the local database.
import { z } from "zod";
import { supabaseUrl } from "../../src/lib/supabase-config.ts";
import { anonClient, type Db, ownerSql, serviceClient } from "../../tests/db/helpers.ts";
import { totp } from "../../tests/totp.ts";

/** An input the measurement cannot work with: its message is printed as is. */
export class MeasureInputError extends Error {}

/** The measurement only talks to a local stack: it mints a session, so it must never reach a hosted one. */
export function assertLocalStack(url: string = supabaseUrl): void {
  const host = new URL(url).hostname;
  if (!["127.0.0.1", "localhost", "[::1]", "::1"].includes(host))
    throw new MeasureInputError("refused: the Supabase URL is not a local stack");
}

export async function ownerSession(projectId: string): Promise<Db> {
  assertLocalStack();
  // The service role is used for these three calls only; all data access goes through the session.
  const service = serviceClient();
  const project = await service
    .from("project")
    .select("owner_id")
    .eq("id", projectId)
    .maybeSingle();
  if (project.error) throw new Error("project lookup failed", { cause: project.error.code });
  if (!project.data) throw new MeasureInputError("project not found");
  const owner = await service.auth.admin.getUserById(project.data.owner_id);
  const email = owner.data.user?.email;
  if (!email) throw new MeasureInputError("the project owner has no e-mail to mint a session for");
  const link = await service.auth.admin.generateLink({ type: "magiclink", email });
  const hash = link.data.properties?.hashed_token;
  if (!hash) throw new MeasureInputError("could not mint an owner session (no link generated)");
  const db = anonClient();
  const session = await db.auth.verifyOtp({ token_hash: hash, type: "magiclink" });
  if (!session.data.session)
    throw new MeasureInputError("could not mint an owner session (not verified)");
  const ownerId = z.uuid().parse(project.data.owner_id);
  const [factorId, secret] = ownerSql(
    `select id || ' ' || secret from auth.mfa_factors where user_id = '${ownerId}'
     and factor_type = 'totp' and status = 'verified' order by created_at limit 1`,
  ).split(" ");
  if (!factorId || !secret)
    throw new MeasureInputError(
      "the project owner has no second factor: sign in once to enrol one",
    );
  const verified = await db.auth.mfa.challengeAndVerify({ factorId, code: totp(secret) });
  if (verified.error)
    throw new MeasureInputError("could not mint an owner session (second factor refused)");
  return db;
}
