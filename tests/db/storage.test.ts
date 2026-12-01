import { describe, expect, it } from "vitest";
import { newUser } from "./helpers";

describe("storage isolation", () => {
  it("a second user can neither read nor write files of the first user's project", async () => {
    const alice = (await newUser()).db;
    const bob = (await newUser()).db;
    const project = await alice.from("project").insert({ name: "Projet" }).select().single();
    if (project.error) throw project.error;
    const path = `${project.data.id}/cctp.pdf`;
    const body = new Blob(["%PDF-1.4 test"], { type: "application/pdf" });

    const upload = await alice.storage.from("documents").upload(path, body);
    expect(upload.error).toBeNull();
    const own = await alice.storage.from("documents").download(path);
    expect(own.error).toBeNull();

    const read = await bob.storage.from("documents").download(path);
    expect(read.error).not.toBeNull();
    const write = await bob.storage.from("documents").upload(`${project.data.id}/intrus.pdf`, body);
    expect(write.error).not.toBeNull();
    const overwrite = await bob.storage.from("documents").upload(path, body, { upsert: true });
    expect(overwrite.error).not.toBeNull();
    const removed = await bob.storage.from("documents").remove([path]);
    expect(removed.data ?? []).toEqual([]);
    expect((await alice.storage.from("documents").download(path)).error).toBeNull();
  });
});
