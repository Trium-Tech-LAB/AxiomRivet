import { describe, expect, it } from "vitest";
import { newUser, serviceClient } from "./helpers";

describe("storage isolation", () => {
  it("no account writes into the bucket, and a second user cannot read the first user's files", async () => {
    const alice = (await newUser()).db;
    const bob = (await newUser()).db;
    const project = await alice.from("project").insert({ name: "Projet" }).select().single();
    if (project.error) throw project.error;
    const path = `${project.data.id}/cctp.pdf`;
    const body = new Blob(["%PDF-1.4 test"], { type: "application/pdf" });

    // The bytes are stored by the server, with the service role: no account uploads, the project's
    // owner included.
    const stored = await serviceClient().storage.from("documents").upload(path, body);
    expect(stored.error).toBeNull();
    const byOwner = await alice.storage
      .from("documents")
      .upload(`${project.data.id}/by-hand.pdf`, body);
    expect(byOwner.error).not.toBeNull();
    const ownerOverwrite = await alice.storage
      .from("documents")
      .upload(path, body, { upsert: true });
    expect(ownerOverwrite.error).not.toBeNull();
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
    // Neither refused upload left a file behind.
    const listed = await serviceClient().storage.from("documents").list(project.data.id);
    expect(listed.data?.map((o) => o.name)).toEqual(["cctp.pdf"]);
  });
});
