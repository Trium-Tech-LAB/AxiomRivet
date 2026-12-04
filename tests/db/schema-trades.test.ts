import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/database.types";
import { done, ok } from "./checks-setup";
import { type Db, digest, newUser, ownerSql, serviceClient } from "./helpers";

// R6 tests 3 to 7 of the expert design (tests 1 and 2: schema-trades-migration.test.ts).

type PieceKind = Database["public"]["Enums"]["piece_kind"];

const PERMISSION_DENIED = "42501";
const CHECK_VIOLATION = "23514";
const FOREIGN_KEY_VIOLATION = "23503";
const UNIQUE_VIOLATION = "23505";

const day = (offset: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

async function newProject(db: Db) {
  return ok(await db.from("project").insert({ name: "Trades" }).select().single()).id;
}

async function importPiece(db: Db, projectId: string, kind: PieceKind = "cctp", text?: string) {
  return ok(
    await db.rpc("import_specification", {
      p_project_id: projectId,
      p_file_name: `${kind}.pdf`,
      p_sha256: digest(),
      p_storage_path: `${projectId}/${kind}`,
      // A drawing is listed, not read (R8).
      p_fragments:
        kind === "drawing"
          ? []
          : [{ ordinal: 0, section_path: [], page: 1, text: text ?? `Pièce fabriquée ${kind}.` }],
      p_piece_kind: kind,
    }),
  );
}

const inForce = async (db: Db, projectId: string, x: string, t?: string) =>
  ok(
    await db.rpc("baseline_in_force", {
      p_project_id: projectId,
      p_effective_on: x,
      ...(t && { p_recorded_at: t }),
    }),
  );

/** As the database owner with the user's claims: what a caller could send past the API. */
const asUser = (userId: string, query: string) =>
  ownerSql(
    `select set_config('request.jwt.claims', '{"sub":"${userId}","role":"authenticated","aal":"aal2"}', true); ${query}`,
  )
    .split("\n")
    .at(-1);

const sqlError = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return String((error as { stderr?: string }).stderr ?? error);
  }
  return "";
};

describe("R6 schema: work packages, pieces, baseline on two time axes", () => {
  let alice: { db: Db; userId: string };
  let projectId: string;

  beforeAll(async () => {
    alice = await newUser();
    projectId = await newProject(alice.db);
  });

  it("imports a project with only a DPGF and a drawing, both in force from today", async () => {
    const p = await newProject(alice.db);
    const dpgf = await importPiece(alice.db, p, "dpgf");
    const drawing = await importPiece(alice.db, p, "drawing");
    const rows = await inForce(alice.db, p, day(0));
    expect(rows.map((r) => [r.document_id, r.piece_kind, r.effective_on]).sort()).toEqual(
      [
        [dpgf, "dpgf", day(0)],
        [drawing, "drawing", day(0)],
      ].sort(),
    );
    expect(await inForce(alice.db, p, day(-1))).toEqual([]);
    const entries = ok(await alice.db.from("baseline_entry").select("*").eq("project_id", p));
    expect(entries.every((e) => e.origin === "human" && e.recorded_by === alice.userId)).toBe(true);
  });

  it("reads an effective date earlier than its recording date on both axes", async () => {
    const p = await newProject(alice.db);
    const doc = await importPiece(alice.db, p);
    ok(
      await alice.db.rpc("record_baseline_entry", {
        p_document_id: doc,
        p_in_baseline: true,
        p_effective_on: day(-30),
        p_reason: "Signed earlier",
      }),
    );
    const yesterday = new Date(Date.now() - 86_400_000).toISOString();
    expect((await inForce(alice.db, p, day(-29))).map((r) => r.document_id)).toEqual([doc]);
    expect(await inForce(alice.db, p, day(-31))).toEqual([]);
    expect(await inForce(alice.db, p, day(-29), yesterday)).toEqual([]);
  });

  it("keeps the old belief at the old recording date and refuses a forked chain", async () => {
    const p = await newProject(alice.db);
    const doc = await importPiece(alice.db, p);
    const [first] = ok(await alice.db.from("baseline_entry").select("*").eq("document_id", doc));
    if (!first) throw new Error("no entry at import");
    const correction = ok(
      await alice.db.rpc("record_baseline_entry", {
        p_document_id: doc,
        p_in_baseline: true,
        p_effective_on: day(-10),
      }),
    );
    expect((await inForce(alice.db, p, day(0), first.recorded_at))[0]?.effective_on).toBe(day(0));
    expect((await inForce(alice.db, p, day(0)))[0]?.effective_on).toBe(day(-10));

    // A second row superseding the same entry, or a second root, is refused.
    const insert = (supersedes: string) =>
      `insert into public.baseline_entry (project_id, document_id, in_baseline, effective_on,
        supersedes_id) values ('${p}', '${doc}', true, '${day(-5)}', ${supersedes})`;
    expect(sqlError(() => asUser(alice.userId, insert(`'${first.id}'`)))).toMatch(/unique/);
    expect(sqlError(() => asUser(alice.userId, insert("null")))).toMatch(/unique/);

    // A withdrawal takes it out at every effective date from now on, not in the past.
    ok(
      await alice.db.rpc("record_baseline_entry", {
        p_document_id: doc,
        p_in_baseline: false,
        p_effective_on: null as unknown as string,
      }),
    );
    expect(await inForce(alice.db, p, day(0))).toEqual([]);
    const corrected = ok(await alice.db.from("baseline_entry").select("*").eq("id", correction));
    expect((await inForce(alice.db, p, day(0), corrected[0]?.recorded_at)).length).toBe(1);
  });

  it("stamps a digest of each decision, a growing T along a chain, and no self-supersede", async () => {
    const p = await newProject(alice.db);
    const doc = await importPiece(alice.db, p);
    ok(
      await alice.db.rpc("record_baseline_entry", {
        p_document_id: doc,
        p_in_baseline: true,
        p_effective_on: day(-3),
      }),
    );
    const rows = ok(
      await alice.db.from("baseline_entry").select("*").eq("document_id", doc).order("seq"),
    );
    const [first, second] = rows;
    if (!first || !second) throw new Error("expected two entries");
    expect(second.recorded_at > first.recorded_at).toBe(true);
    for (const row of rows) {
      expect(row.content_digest).toMatch(/^[0-9a-f]{64}$/);
      expect(
        ownerSql(
          `select public.baseline_entry_digest(b) = b.content_digest from public.baseline_entry b where id = '${row.id}'`,
        ),
      ).toBe("t");
      const [event] = ok(
        await alice.db
          .from("audit_event")
          .select("snapshot_digest")
          .eq("table_name", "baseline_entry")
          .eq("row_id", row.id),
      );
      expect(event?.snapshot_digest).toBe(row.content_digest);
    }
    const self = "00000000-0000-4000-8000-000000000001";
    expect(
      sqlError(() =>
        asUser(
          alice.userId,
          `insert into public.baseline_entry (id, project_id, document_id, in_baseline, effective_on, supersedes_id)
          values ('${self}', '${p}', '${doc}', true, '${day(0)}', '${self}')`,
        ),
      ),
    ).toMatch(/baseline_entry_not_self/);
  });

  describe("insert-only tables", () => {
    let p: string;
    let doc: string;
    let wp: string;
    const svc = serviceClient();

    beforeAll(async () => {
      p = await newProject(alice.db);
      doc = await importPiece(
        alice.db,
        p,
        "cctp",
        "L'ordre de priorité des pièces est le suivant.",
      );
      wp = ok(
        await alice.db.rpc("create_work_package", {
          p_project_id: p,
          p_code: "CVC",
          p_name: "Chauffage ventilation",
          p_trade: "hvac",
        }),
      );
      done(
        await alice.db.rpc("link_document_work_package", {
          p_document_id: doc,
          p_work_package_id: wp,
        }),
      );
      const fragment = ok(
        await alice.db.from("fragment").select("id").eq("document_id", doc).single(),
      );
      ok(
        await alice.db.rpc("record_precedence_order", {
          p_project_id: p,
          p_ranks: [{ piece_kind: "ccap" }, { piece_kind: "cctp", document_id: doc }],
          p_citation_fragment_id: fragment.id,
          p_citation_passage: "ordre de priorité",
        }),
      );
    });

    const tables = [
      "baseline_entry",
      "precedence_order",
      "precedence_rank",
      "document_work_package",
    ] as const;

    it.each(tables)("refuses update, delete and truncate on %s", async (table) => {
      const before = ok(await svc.from(table).select("*").eq("project_id", p));
      expect(before.length).toBeGreaterThan(0);
      const update = await svc
        .from(table)
        .update({ project_id: p } as never)
        .eq("project_id", p);
      expect(update.error?.message).toMatch(/insert-only/);
      const del = await svc.from(table).delete().eq("project_id", p);
      expect(del.error?.message).toMatch(/insert-only/);
      expect(sqlError(() => ownerSql(`truncate public.${table} cascade`))).toMatch(
        /cannot be truncated/,
      );
      expect(ok(await svc.from(table).select("*").eq("project_id", p))).toEqual(before);
    });

    it("lets a work package's name change, never its code, trade or existence", async () => {
      done(await alice.db.rpc("rename_work_package", { p_work_package_id: wp, p_name: "CVC" }));
      expect((await svc.from("work_package").update({ code: "X" }).eq("id", wp)).error?.code).toBe(
        PERMISSION_DENIED,
      );
      expect(
        (await svc.from("work_package").update({ trade: "piping" }).eq("id", wp)).error?.code,
      ).toBe(PERMISSION_DENIED);
      expect((await svc.from("work_package").delete().eq("id", wp)).error?.code).toBe(
        PERMISSION_DENIED,
      );
      const row = ok(await alice.db.from("work_package").select("*").eq("id", wp).single());
      expect([row.code, row.name, row.trade]).toEqual(["CVC", "CVC", "hvac"]);
    });

    it("refuses a citation that is not in its fragment, and a piece of another kind", async () => {
      const fragment = ok(
        await alice.db.from("fragment").select("id").eq("document_id", doc).single(),
      );
      const bad = await alice.db.rpc("record_precedence_order", {
        p_project_id: p,
        p_ranks: [{ piece_kind: "cctp" }],
        p_citation_fragment_id: fragment.id,
        p_citation_passage: "absent du fragment",
      });
      expect(bad.error?.code).toBe(CHECK_VIOLATION);
      const wrongKind = await alice.db.rpc("record_precedence_order", {
        p_project_id: p,
        p_ranks: [{ piece_kind: "dpgf", document_id: doc }],
      });
      expect(wrongKind.error?.code).toBe(FOREIGN_KEY_VIOLATION);
    });
  });

  describe("project boundaries and readers", () => {
    let p: string;
    let doc: string;
    let wp: string;
    let otherWp: string;

    beforeAll(async () => {
      p = await newProject(alice.db);
      doc = await importPiece(alice.db, p);
      wp = ok(
        await alice.db.rpc("create_work_package", {
          p_project_id: p,
          p_code: "DES",
          p_name: "Désenfumage",
          p_trade: "smoke_control",
        }),
      );
      done(
        await alice.db.rpc("link_document_work_package", {
          p_document_id: doc,
          p_work_package_id: wp,
        }),
      );
      ok(
        await alice.db.rpc("record_precedence_order", {
          p_project_id: p,
          p_ranks: [{ piece_kind: "cctp" }],
        }),
      );
      const other = await newProject(alice.db);
      otherWp = ok(
        await alice.db.rpc("create_work_package", {
          p_project_id: other,
          p_code: "DES",
          p_name: "Autre projet",
          p_trade: "smoke_control",
        }),
      );
    });

    it("refuses a work package or a document of another project", async () => {
      const link = await alice.db.rpc("link_document_work_package", {
        p_document_id: doc,
        p_work_package_id: otherWp,
      });
      expect(link.error?.code).toBe(FOREIGN_KEY_VIOLATION);
      const comment = ok(
        await alice.db
          .from("comment")
          .insert({
            project_id: p,
            document_id: doc,
            ordinal: 0,
            anchor: { kind: "cell", sheet: "Visa", cell: "A1" },
            original_text: "Remarque fabriquée.",
          })
          .select()
          .single(),
      );
      const cross = await alice.db.rpc("set_work_package", {
        p_table: "comment",
        p_row_id: comment.id,
        p_work_package_id: otherWp,
      });
      expect(cross.error?.code).toBe(FOREIGN_KEY_VIOLATION);
      const svc = serviceClient();
      const forged = await svc.from("document_work_package").insert({
        project_id: p,
        document_id: doc,
        work_package_id: otherWp,
        created_by: alice.userId,
      });
      expect(forged.error?.code).toBe(FOREIGN_KEY_VIOLATION);
      done(
        await alice.db.rpc("set_work_package", {
          p_table: "comment",
          p_row_id: comment.id,
          p_work_package_id: wp,
        }),
      );
      const events = ok(
        await alice.db
          .from("audit_event")
          .select("action")
          .eq("table_name", "comment")
          .eq("row_id", comment.id),
      );
      expect(events.map((e) => e.action)).toEqual(["update"]);
    });

    it("lets only the work package of a requirement change", async () => {
      const requirement = ownerSql(
        `insert into public.requirement (project_id, fragment_id, created_by)
        select project_id, id, '${alice.userId}' from public.fragment where document_id = '${doc}'
        returning id`,
      ).split("\n")[0] as string;
      done(
        await alice.db.rpc("set_work_package", {
          p_table: "requirement",
          p_row_id: requirement,
          p_work_package_id: wp,
        }),
      );
      expect(
        sqlError(() =>
          ownerSql(`update public.requirement set created_at = now() where id = '${requirement}'`),
        ),
      ).toMatch(/insert-only except work_package_id/);
      const bad = await alice.db.rpc("set_work_package", {
        p_table: "assessment",
        p_row_id: requirement,
        p_work_package_id: wp,
      });
      expect(bad.error?.code).toBe("22023");
      // Removing the package would make the requirement common to every party again (R11).
      const removed = await alice.db.rpc("set_work_package", {
        p_table: "requirement",
        p_row_id: requirement,
        p_work_package_id: null as unknown as string,
      });
      expect(removed.error?.code).toBe("22023");
    });

    it("shows a non-member no row of the new tables and nothing in force", async () => {
      const bob = await newUser();
      for (const table of [
        "work_package",
        "document_work_package",
        "baseline_entry",
        "precedence_order",
        "precedence_rank",
      ] as const) {
        expect(
          ok(await alice.db.from(table).select("*").eq("project_id", p)).length,
        ).toBeGreaterThan(0);
        expect(ok(await bob.db.from(table).select("*").eq("project_id", p))).toEqual([]);
      }
      expect(await inForce(bob.db, p, day(0))).toEqual([]);
      const write = await bob.db.rpc("create_work_package", {
        p_project_id: p,
        p_code: "X",
        p_name: "Intrus",
        p_trade: "other",
      });
      expect(write.error?.code).toBe(PERMISSION_DENIED);
      const entry = await bob.db.rpc("record_baseline_entry", {
        p_document_id: doc,
        p_in_baseline: true,
        p_effective_on: day(0),
      });
      expect(entry.error?.code).toBe(PERMISSION_DENIED);
    });

    it("overwrites a recording date, author and origin supplied by the caller", () => {
      const stored = asUser(
        alice.userId,
        `with i as (insert into public.baseline_entry (project_id, document_id, in_baseline,
          effective_on, supersedes_id, origin, recorded_by, recorded_at)
        values ('${p}', '${doc}', true, '${day(-3)}',
          (select id from public.baseline_entry where document_id = '${doc}' order by seq desc limit 1),
          'migration', null, '2000-01-01T00:00:00Z')
        returning origin, recorded_by, recorded_at::date) select * from i`,
      );
      expect(stored).toBe(`human|${alice.userId}|${day(0)}`);
    });

    it("refuses a piece kind other than with its label, and a change of kind", async () => {
      const svc = serviceClient();
      const other = await alice.db.rpc("import_specification", {
        p_project_id: p,
        p_file_name: "x.pdf",
        p_sha256: digest(),
        p_storage_path: `${p}/x`,
        p_fragments: [{ ordinal: 0, section_path: [], page: 1, text: "Pièce fabriquée." }],
        p_piece_kind: "other",
      });
      expect(other.error?.code).toBe(CHECK_VIOLATION);
      const changed = await svc.from("document").update({ piece_kind: "ccap" }).eq("id", doc);
      expect(changed.error?.code).toBe(PERMISSION_DENIED);
    });
  });

  it("stores a digest of each order of precedence over its ranks", async () => {
    const orders = ok(await alice.db.from("precedence_order").select("id, content_digest"));
    expect(orders.length).toBeGreaterThan(0);
    for (const o of orders) {
      const [event] = ok(
        await alice.db
          .from("audit_event")
          .select("snapshot_digest")
          .eq("table_name", "precedence_order")
          .eq("row_id", o.id),
      );
      expect(event?.snapshot_digest).toBe(o.content_digest);
    }
  });

  it("refuses a duplicate work package code in a project", async () => {
    const make = () =>
      alice.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: "ELEC",
        p_name: "Courants forts",
        p_trade: "electrical_power",
      });
    ok(await make());
    expect((await make()).error?.code).toBe(UNIQUE_VIOLATION);
  });
});
