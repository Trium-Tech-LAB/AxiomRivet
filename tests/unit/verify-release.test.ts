import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * deploy/verify-release.sh, the check the update agent runs before it changes anything: a release
 * tag signed by a key of the operator's allowed-signers file, after the running commit, on a clean
 * checkout. Keys, commits and tags are made here; nothing is fetched.
 */
const SCRIPT = join(process.cwd(), "deploy/verify-release.sh");
let dir: string;
let repo: string;
let signers: string;

// The machine's own git settings (a signing program, signed commits) never apply here.
const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_SYSTEM: "/dev/null",
  GIT_AUTHOR_NAME: "Fabricated",
  GIT_AUTHOR_EMAIL: "release@example.test",
  GIT_COMMITTER_NAME: "Fabricated",
  GIT_COMMITTER_EMAIL: "release@example.test",
};
const git = (...args: string[]) =>
  execFileSync("git", ["-C", repo, ...args], { env: GIT_ENV, encoding: "utf8" }).trim();
const signedTag = (name: string, key: string, at = "HEAD") =>
  git(
    "-c",
    "gpg.format=ssh",
    "-c",
    "gpg.ssh.program=ssh-keygen",
    "-c",
    `user.signingkey=${key}`,
    "tag",
    "-s",
    "-m",
    name,
    name,
    at,
  );
const verify = (tag: string, file = signers, ref = `refs/tags/${tag}`, env = GIT_ENV) =>
  spawnSync(SCRIPT, [repo, file, tag, ref], { env, encoding: "utf8" });

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "verify-release-"));
  repo = join(dir, "repo");
  for (const key of ["release", "stranger"])
    execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", join(dir, key)]);
  signers = join(dir, "signers");
  const pub = execFileSync("cat", [join(dir, "release.pub")], { encoding: "utf8" }).trim();
  writeFileSync(signers, `# fabricated\naxiomrivet-release namespaces="git" ${pub}\n`);
  writeFileSync(join(dir, "comments-only"), "# no key yet\n\n");
  execFileSync("git", ["init", "-q", repo], { env: GIT_ENV });
  git("commit", "-q", "--allow-empty", "-m", "one");
  signedTag("v1.0.0", join(dir, "release"));
  git("commit", "-q", "--allow-empty", "-m", "two");
  signedTag("v1.1.0", join(dir, "release"));
  signedTag("v1.1.1", join(dir, "stranger"));
  git("tag", "-a", "-m", "unsigned", "v1.1.2");
  git("tag", "v1.1.3");
  git("commit", "-q", "--allow-empty", "-m", "three");
  signedTag("v2.0.0", join(dir, "release"));
  // A release key's signature on a tag that is not a release, which an origin could serve under a
  // release's name.
  signedTag("experiment-1", join(dir, "release"));
  git("update-ref", "refs/tags/v2.1.0", git("rev-parse", "refs/tags/experiment-1"));
  git("checkout", "-q", "v1.0.0");
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("verify-release.sh", () => {
  it("prints the commit of a newer tag signed by a release signer", () => {
    const run = verify("v1.1.0");
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
    expect(run.stdout.trim()).toBe(git("rev-parse", "v1.1.0^{commit}"));
  });

  it("refuses a tag signed by another key, unsigned or lightweight", () => {
    for (const [tag, reason] of [
      ["v1.1.1", "not from a release signer"],
      ["v1.1.2", "carries no SSH signature"],
      ["v1.1.3", "not an annotated tag"],
    ] as const) {
      const run = verify(tag);
      expect(run.status, tag).toBe(3);
      expect(run.stderr, tag).toContain(reason);
    }
  });

  it("refuses a release key's tag served under another name", () => {
    const run = verify("v2.1.0");
    expect(run.status).toBe(3);
    expect(run.stderr).toContain("not named v2.1.0");
  });

  it("refuses an OpenPGP signature, even from a key root's keyring holds", () => {
    const gnupg = join(dir, "gnupg");
    execFileSync("mkdir", ["-m", "700", gnupg]);
    const env = { ...GIT_ENV, GNUPGHOME: gnupg };
    execFileSync(
      "gpg",
      [
        "--batch",
        "--pinentry-mode",
        "loopback",
        "--passphrase",
        "",
        "--quick-gen-key",
        "Fabricated <pgp@example.test>",
        "ed25519",
        "sign",
        "never",
      ],
      { env, stdio: "ignore" },
    );
    execFileSync(
      "git",
      [
        "-C",
        repo,
        "-c",
        "gpg.format=openpgp",
        "-c",
        "gpg.program=gpg",
        "-c",
        "user.signingkey=pgp@example.test",
        "tag",
        "-s",
        "-m",
        "v2.2.0",
        "v2.2.0",
        "v2.0.0^{commit}",
      ],
      { env },
    );
    const run = verify("v2.2.0", signers, "refs/tags/v2.2.0", env);
    expect(run.status).toBe(3);
    expect(run.stderr).toContain("no SSH signature");
  });

  it("refuses without a key, whatever the file's comments", () => {
    expect(verify("v1.1.0", join(dir, "comments-only")).stderr).toContain("no release signers");
    expect(verify("v1.1.0", join(dir, "missing")).stderr).toContain("no release signers");
  });

  it("refuses anything but a release name, the running version and a downgrade", () => {
    expect(verify("main").stderr).toContain("not a release tag");
    expect(verify("v1.0.0").stderr).toContain("already at");
    git("checkout", "-q", "v2.0.0");
    try {
      const run = verify("v1.1.0");
      expect(run.status).toBe(3);
      expect(run.stderr).toContain("does not come after");
    } finally {
      git("checkout", "-q", "v1.0.0");
    }
  });

  it("refuses a checkout with local changes", () => {
    writeFileSync(join(repo, "tracked"), "x");
    git("add", "tracked");
    try {
      expect(verify("v1.1.0").stderr).toContain("local changes");
    } finally {
      git("reset", "-q", "--hard");
    }
  });
});
