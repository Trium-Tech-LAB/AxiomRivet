/**
 * Challenges a TOTP factor and verifies a code, as supabase-js's challengeAndVerify, trying once
 * more after a server error of Auth. Auth keeps a unique key on mfa_factors.last_challenged_at:
 * two factors challenged at the same instant, by any two accounts, fail the second with a 500
 * ("duplicate key value violates unique constraint mfa_factors_last_challenged_at_key", seen in
 * the CI's Auth logs). The code was not checked then, and the next challenge has another time.
 * A refused code (4xx) is given back as it is.
 */
export async function challengeAndVerify<E extends { status?: number }>(
  client: {
    auth: {
      mfa: {
        challengeAndVerify(input: { factorId: string; code: string }): PromiseLike<{
          error: E | null;
        }>;
      };
    };
  },
  factorId: string,
  code: string,
): Promise<E | null> {
  const first = await client.auth.mfa.challengeAndVerify({ factorId, code });
  if (!first.error || (first.error.status ?? 0) < 500) return first.error;
  return (await client.auth.mfa.challengeAndVerify({ factorId, code })).error;
}
