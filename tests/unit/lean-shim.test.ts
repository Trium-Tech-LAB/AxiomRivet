// What the sandbox shows of the `lean` found on PATH: the toolchain of an image, a link to it, or
// elan's wrapper and its home, wherever each lives; never the whole root.
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { type EngineRequest, runEngine } from "@/lib/checks/engine.server";
import { checkWithLean, leanInputFor, leanPrefix, leanShimView } from "@/lib/checks/lean.server";

/** An in-memory file system: each path is a file, or a link to the target given. */
function fakeFs(entries: Record<string, string | null>) {
  const kind = (path: string) => {
    if (path in entries) return entries[path] === null ? "file" : "link";
    return Object.keys(entries).some((p) => p.startsWith(`${path}/`)) || path === "/"
      ? "dir"
      : undefined;
  };
  return {
    lstat: (path: string) => {
      const k = kind(path);
      return k ? { isSymbolicLink: () => k === "link" } : undefined;
    },
    readlink: (path: string) => {
      const target = entries[path];
      if (!target) throw new Error(`not a link: ${path}`);
      return target;
    },
    exists: (path: string) => kind(path) !== undefined,
    readdir: (path: string) => [
      ...new Set(
        Object.keys(entries)
          .filter((p) => p.startsWith(`${path}/`))
          .map((p) => p.slice(path.length + 1).split("/")[0] ?? ""),
      ),
    ],
  };
}

describe("what the sandbox shows of the lean on PATH", () => {
  it("binds the toolchain of a real lean binary, as in the image", () => {
    const fs = fakeFs({ "/opt/lean/bin/lean": null, "/opt/lean/lib/lean/Init.olean": null });
    expect(leanShimView("/opt/lean/bin/lean", {}, fs)).toEqual({
      readable: ["/opt/lean"],
      links: [],
    });
  });

  it("recreates a link to the binary, and every link on its way, at its own path", () => {
    const fs = fakeFs({
      "/opt/lean/bin/lean": null,
      "/home/u/bin/lean": "/opt/lean/bin/lean",
      "/home/u/tools": "bin-real",
      "/home/u/bin-real/lean": "../../../opt/lean/bin/lean",
    });
    expect(leanShimView("/home/u/bin/lean", {}, fs)).toEqual({
      readable: ["/opt/lean"],
      links: [["/home/u/bin/lean", "/opt/lean/bin/lean"]],
    });
    expect(leanShimView("/home/u/tools/lean", {}, fs)).toEqual({
      readable: ["/opt/lean"],
      links: [
        ["/home/u/tools", "bin-real"],
        ["/home/u/bin-real/lean", "../../../opt/lean/bin/lean"],
      ],
    });
    // A link under a system path is already there, as on the host.
    const system = fakeFs({
      "/opt/lean/bin/lean": null,
      "/usr/local/bin/lean": "/opt/lean/bin/lean",
    });
    expect(leanShimView("/usr/local/bin/lean", {}, system)).toEqual({
      readable: ["/opt/lean"],
      links: [],
    });
  });

  it("binds elan's home, from HOME or ELAN_HOME, wherever elan itself is", () => {
    const standard = fakeFs({
      "/home/u/.elan/bin/elan": null,
      "/home/u/.elan/bin/lean": null,
      "/home/u/.elan/toolchains/v4/bin/lean": null,
    });
    expect(leanShimView("/home/u/.elan/bin/lean", { HOME: "/home/u" }, standard)).toEqual({
      readable: ["/home/u/.elan"],
      links: [],
    });
    const packaged = fakeFs({
      "/usr/local/bin/elan": null,
      "/usr/local/bin/lean": "elan",
      "/home/u/.elan/toolchains/v4/bin/lean": null,
    });
    expect(leanShimView("/usr/local/bin/lean", { HOME: "/home/u" }, packaged)).toEqual({
      readable: ["/home/u/.elan"],
      links: [],
    });
    const elsewhere = fakeFs({
      "/home/u/apps/elan/bin/elan": null,
      "/home/u/bin/lean": "/home/u/apps/elan/bin/elan",
      "/data/elan/toolchains/v4/bin/lean": null,
      "/data/elan/toolchains/local": "/opt/lean",
      "/opt/lean/bin/lean": null,
      "/home/u/elan": "/data/elan",
    });
    expect(
      leanShimView("/home/u/bin/lean", { HOME: "/home/u", ELAN_HOME: "/home/u/elan" }, elsewhere),
    ).toEqual({
      readable: ["/home/u/apps/elan/bin", "/data/elan", "/opt/lean"],
      links: [
        ["/home/u/bin/lean", "/home/u/apps/elan/bin/elan"],
        ["/home/u/elan", "/data/elan"],
      ],
    });
  });

  it("recreates a link on the way from a linked toolchain to its real directory", () => {
    const chained = fakeFs({
      "/home/u/.elan/bin/elan": null,
      "/home/u/.elan/bin/lean": null,
      "/home/u/.elan/toolchains/local": "/home/u/sdk/current",
      "/home/u/sdk/current": "/opt/lean",
      "/opt/lean/bin/lean": null,
    });
    expect(leanShimView("/home/u/.elan/bin/lean", { HOME: "/home/u" }, chained)).toEqual({
      readable: ["/home/u/.elan", "/opt/lean"],
      links: [["/home/u/sdk/current", "/opt/lean"]],
    });
  });

  it("refuses to bind the root or a directory right under it", () => {
    expect(leanShimView("/lean", {}, fakeFs({ "/lean": null }))).toBeNull();
    expect(leanShimView("/x/lean", {}, fakeFs({ "/x/lean": null }))).toBeNull();
    expect(leanShimView("/opt/bin/lean", {}, fakeFs({ "/opt/bin/lean": null }))).toBeNull();
    expect(
      leanShimView("/home/u/lean", {}, fakeFs({ "/home/u/lean": "/x/lean", "/x/lean": null })),
    ).toBeNull();
    // elan without a home to find its toolchains in.
    const elan = fakeFs({ "/opt/elan/bin/elan": null, "/opt/elan/bin/lean": null });
    expect(leanShimView("/opt/elan/bin/lean", {}, elan)).toBeNull();
    expect(leanShimView("/opt/elan/bin/lean", { HOME: "" }, elan)).toBeNull();
    expect(leanShimView("/opt/elan/bin/lean", { ELAN_HOME: "/elan" }, elan)).toBeNull();
  });
});

describe("the lean on PATH, run in the sandbox", () => {
  const dirs: string[] = [];
  afterAll(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });
  /** A directory of the server's account that the sandbox shows only through what it binds. */
  const scratch = () => {
    const dir = mkdtempSync(join(homedir(), ".axiomrivet-lean-shim-"));
    dirs.push(dir);
    return dir;
  };
  const toolchain = async () => {
    const prefix = await leanPrefix(process.env.PATH ?? "", resolve("lean"));
    if (!prefix) throw new Error("no Lean toolchain on PATH");
    return realpathSync(prefix);
  };

  it("finds the toolchain through its own bin, a link to its lean, and a link to its bin", async () => {
    const prefix = await toolchain();
    expect(await leanPrefix(join(prefix, "bin"))).toBe(prefix);
    const dir = scratch();
    mkdirSync(join(dir, "bin"));
    symlinkSync(join(prefix, "bin", "lean"), join(dir, "bin", "lean"));
    symlinkSync(join(prefix, "bin"), join(dir, "tools"));
    expect(await leanPrefix(join(dir, "bin"))).toBe(prefix);
    expect(await leanPrefix(join(dir, "tools"))).toBe(prefix);
    // And a whole check goes through the linked lean.
    const request: EngineRequest = {
      rule: "duct_air_velocity_max",
      inputs: { flow: { value: "2000", unit: "m3/h" }, area: { value: "0.20", unit: "m2" } },
      requirement: { comparator: "le", threshold: { value: "3", unit: "m/s" } },
    };
    const input = leanInputFor(request, await runEngine(request));
    if (!input) throw new Error("engine decided nothing");
    const result = await checkWithLean(input, { path: join(dir, "bin") });
    expect([result.status, result.reason]).toEqual(["proved", null]);
  }, 120_000);

  // elan installs itself under its home; a packaged elan lives elsewhere, its toolchains in
  // ~/.elan. Both are reproduced from the elan of this machine, when it has one.
  const elan = (process.env.PATH ?? "")
    .split(":")
    .map((dir) => join(dir, "elan"))
    .find((file) => {
      try {
        return realpathSync(file) !== "";
      } catch {
        return false;
      }
    });
  it.runIf(elan !== undefined)(
    "finds elan's toolchain through a link to elan, wherever elan is",
    async () => {
      const real = realpathSync(elan ?? "");
      const home = process.env.ELAN_HOME ?? join(process.env.HOME ?? "", ".elan");
      const expected = await toolchain();
      const linked = scratch();
      mkdirSync(join(linked, "bin"));
      symlinkSync(real, join(linked, "bin", "lean"));
      expect(await leanPrefix(join(linked, "bin"), resolve("lean"))).toBe(expected);
      // A copy of elan outside its home: its toolchains are still found in the home.
      const copy = scratch();
      mkdirSync(join(copy, "elan", "bin"), { recursive: true });
      copyFileSync(real, join(copy, "elan", "bin", "elan"));
      mkdirSync(join(copy, "bin"));
      symlinkSync("../elan/bin/elan", join(copy, "bin", "lean"));
      expect(realpathSync(dirname(home))).not.toBe(realpathSync(copy));
      expect(await leanPrefix(join(copy, "bin"), resolve("lean"))).toBe(expected);
    },
    120_000,
  );
});
