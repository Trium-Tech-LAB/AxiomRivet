import { execFileSync } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Review F11: deploy/install.sh writes the deployment's keys without putting a secret on a command
// line, where any account of the server reads it in the process list. Its functions run here in
// bash, as install.sh runs them, and are checked against Node's own HMAC.

const install = readFileSync("deploy/install.sh", "utf8");
const block = install.slice(install.indexOf("# BEGIN jwt"), install.indexOf("# END jwt"));
const bash = (script: string, input?: string, env: Record<string, string> = {}) =>
  execFileSync("bash", ["-c", `${block}\n${script}`], {
    encoding: "utf8",
    input,
    env: { PATH: process.env.PATH ?? "", ...env },
  });
const b64url = (b: Buffer) => b.toString("base64url");

describe("install.sh's secrets (review F11)", () => {
  it("signs each key with HS256 exactly as Node does, for the secret it generates and others", () => {
    const secrets = [
      randomBytes(32).toString("hex"),
      "short",
      "x".repeat(64),
      "a-key-longer-than-the-block-".repeat(4),
    ];
    for (const secret of secrets) {
      const token = bash('jwt "$SECRET" anon', undefined, { SECRET: secret });
      const [header, payload, signature] = token.split(".");
      expect(JSON.parse(Buffer.from(payload ?? "", "base64url").toString())).toMatchObject({
        role: "anon",
        iss: "supabase",
      });
      expect(signature).toBe(
        b64url(createHmac("sha256", secret).update(`${header}.${payload}`).digest()),
      );
    }
  });

  it("signs with the key's UTF-8 bytes under a UTF-8 locale, a non-ASCII key included", () => {
    for (const secret of ["clé-ü-€-秘密", "é".repeat(40)]) {
      const token = bash('jwt "$SECRET" anon', undefined, { SECRET: secret, LC_ALL: "C.UTF-8" });
      const [header, payload, signature] = token.split(".");
      expect(signature).toBe(
        b64url(createHmac("sha256", secret).update(`${header}.${payload}`).digest()),
      );
    }
  });

  it("fills app.env's keys in, and nothing else of the template", () => {
    const template = readFileSync("deploy/app.env.example", "utf8");
    const filled = bash('fill_app_env "$A" "$S" "$Q"', template, {
      A: "anon.key.value",
      S: "service&key|value",
      Q: "q".repeat(64),
    });
    expect(filled).toBe(
      template
        .replace("@ANON_KEY@", "anon.key.value")
        .replace("@SERVICE_ROLE_KEY@", "service&key|value")
        .replace("@QDRANT_API_KEY@", "q".repeat(64)),
    );
  });

  it("hands no key to a command's arguments", () => {
    expect(install).not.toMatch(/-hmac/);
    expect(install).not.toMatch(/sed[^\n]*@(ANON|SERVICE_ROLE|QDRANT_API)_KEY@/);
  });
});
