// The bench project of the assistant (evals/ASSISTANT.md, section 6), built in the local Supabase
// as people would build it: contract pieces with their effective date and references, the order
// of precedence, change orders and their statuses in three batches (checkpoints T0, T1, T2), the
// site minute with its confirmed meeting date, the calculation note at its deposited index, the
// register and the requirements. A second user imports project B. Read back under RLS only.
//
// One step is written as history: the deposit of NDC-002 index B on 2025-03-20. The tool records a
// deposit no earlier than its approval, so a past deposit cannot be entered through it; the row is
// inserted by the database owner, as tests/db/duration-calibration.test.ts writes past cycles.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { importChangeOrderFile } from "../../../src/lib/change-orders/import.server.ts";
import type { Database } from "../../../src/lib/database.types.ts";
import {
  importExecutionFile,
  importMinutesFile,
} from "../../../src/lib/execution/import.server.ts";
import { importSpecificationFile } from "../../../src/lib/specification/import.server.ts";
import { type Db, newUser, ownerSql } from "../../../tests/db/helpers.ts";
import {
  ASSISTANT_DPGF,
  ASSISTANT_PIECES,
  ASSISTANT_PRECEDENCE,
  ASSISTANT_REGISTER,
  ASSISTANT_REQUIREMENTS,
  type Checkpoint,
  type PieceKey,
  type RegisterKind,
  STATUS_EVENTS,
} from "../../../tests/fixtures/assistant.ts";
import type { BenchFragment } from "./fragments.ts";
import { FIXTURE_DIR } from "./fragments.ts";

type StoredKind = Database["public"]["Enums"]["register_kind"];

/**
 * The bench's register kinds that the register does not have (no new enum value for a bench): a
 * control note is "other", an as-built drawing a "method statement". Only the preset question
 * reads them, by equality, so the mapping keeps every expected list.
 */
export const KIND_OF: Record<RegisterKind, StoredKind> = {
  calculation_note: "calculation_note",
  datasheet: "datasheet",
  drawing: "drawing",
  control_note: "other",
  as_built_drawing: "method_statement",
};

export type BenchProject = {
  owner: Awaited<ReturnType<typeof newUser>>;
  /** The owner of project B, a stranger to the bench project. */
  other: Awaited<ReturnType<typeof newUser>>;
  projectId: string;
  projectB: string;
  /** Stored document id to bench piece key, both projects. */
  pieceOf: Map<string, PieceKey>;
  /** Every stored fragment of both projects, under its stored id. */
  fragments: BenchFragment[];
  /** Register entry ("E-01") to stored id. */
  entries: Map<string, string>;
  /** Stored requirement id to bench id ("req-01"). */
  requirements: Map<string, string>;
  /** The recording time of each checkpoint. */
  checkpoints: Record<Checkpoint, string>;
};

const must = <T>(
  r: { data: T; error: { message: string; code?: string } | null },
  what: string,
) => {
  if (r.error) throw new Error(`${what}: ${r.error.code ?? ""} ${r.error.message}`);
  return r.data as NonNullable<T>;
};

const file = (name: string) => ({
  name,
  type: name.endsWith(".xlsx")
    ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    : "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  bytes: new Uint8Array(readFileSync(join(FIXTURE_DIR, name))),
});

const pause = () => new Promise((resolve) => setTimeout(resolve, 20));

/** A checkpoint: the database's own clock, after every write before it. */
async function stamp(): Promise<string> {
  await pause();
  const now = ownerSql(`select to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`);
  await pause();
  return now;
}

async function fragmentsOf(db: Db, documentId: string) {
  const rows: { id: string; text: string; ordinal: number }[] = [];
  for (let from = 0; ; from += 1000) {
    const page = must(
      await db
        .from("fragment")
        .select("id, text, ordinal")
        .eq("document_id", documentId)
        .order("ordinal")
        .range(from, from + 999),
      "fragments",
    );
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

export async function setupBenchProject(
  name = `bench-assistant-${Date.now()}`,
): Promise<BenchProject> {
  const owner = await newUser();
  const db = owner.db;
  const projectId = must(
    await db.from("project").insert({ name }).select("id").single(),
    "project",
  ).id;
  const packages = {
    CVC: must(
      await db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: "CVC",
        p_name: "Ventilation",
        p_trade: "hvac",
      }),
      "work package",
    ),
    DES: must(
      await db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: "DES",
        p_name: "Désenfumage",
        p_trade: "smoke_control",
      }),
      "work package",
    ),
  };
  const pieceOf = new Map<string, PieceKey>();
  const idOf = new Map<PieceKey, string>();
  const record = (key: PieceKey, id: string) => {
    pieceOf.set(id, key);
    idOf.set(key, id);
  };

  for (const p of ASSISTANT_PIECES.filter((x) => x.project === "a")) {
    const wps = p.workPackages.map((w) => packages[w]);
    if (p.phase === "contract") {
      const imported = await importSpecificationFile(db, projectId, file(p.file), {
        kind: p.kind as "cctp" | "ccap" | "dpgf",
        effectiveOn: p.date,
        workPackageIds: wps,
        ...(p.kind === "dpgf"
          ? { dpgf: { sheet: ASSISTANT_DPGF.sheet, mapping: ASSISTANT_DPGF.mapping } }
          : {}),
      });
      if (!imported.ok) throw new Error(`import ${p.key}: ${imported.error}`);
      record(p.key, imported.documentId);
      // The number and index printed on the piece, as a person records them (R43).
      must(
        await db.rpc("record_piece_reference", {
          p_document_id: imported.documentId,
          p_number: p.number,
          p_index_label: p.revision ?? undefined,
        }),
        `reference ${p.key}`,
      );
    } else if (p.phase === "change_order") {
      const imported = await importChangeOrderFile(db, projectId, file(p.file), {
        number: p.number,
        workPackageIds: wps,
      });
      if (!imported.ok) throw new Error(`import ${p.key}: ${imported.error}`);
      record(p.key, imported.documentId);
    } else if (p.phase === "site_meeting") {
      const imported = await importMinutesFile(db, projectId, file(p.file), {
        meetingNumber: p.number,
        meetingOn: p.date,
        workPackageIds: wps,
      });
      if (!imported.ok) throw new Error(`import ${p.key}: ${imported.error}`);
      record(p.key, imported.documentId);
    } else if (p.phase === "execution") {
      const entryId = must(
        await db
          .from("register_entry")
          .insert({
            project_id: projectId,
            code: p.number,
            title: "Note de calcul",
            // "other": read as text, as the bench cuts it (a calculation note is read by R19).
            kind: "other",
            work_package_id: wps[0] ?? null,
          })
          .select("id")
          .single(),
        "entry",
      ).id;
      if (!p.revision || !p.date) throw new Error(`${p.key} needs an index and a date`);
      ownerSql(`set session_replication_role = replica;
        insert into public.register_index_event (project_id, entry_id, index_label, kind,
          occurred_on, author_id)
        values ('${projectId}', '${entryId}', '${p.revision}', 'deposited', '${p.date}',
          '${owner.userId}');
        insert into public.submission (project_id, document_code, revision, work_package_id)
        values ('${projectId}', '${p.number}', '${p.revision}', '${wps[0]}');`);
      const imported = await importExecutionFile(db, projectId, file(p.file), {
        entryId,
        index: p.revision,
      });
      if (!imported.ok) throw new Error(`import ${p.key}: ${imported.error}`);
      record(p.key, imported.documentId);
    }
  }

  const fragments: BenchFragment[] = [];
  const located = new Map<PieceKey, { id: string; text: string }[]>();
  for (const [key, id] of idOf) {
    const rows = await fragmentsOf(db, id);
    located.set(key, rows);
    for (const f of rows) fragments.push({ id: f.id, piece: key, text: f.text });
  }
  const fragmentHolding = (key: PieceKey, passage: string) => {
    const found = (located.get(key) ?? []).filter((f) => f.text.includes(passage));
    if (found.length !== 1) throw new Error(`${key}: ${found.length} fragments hold a passage`);
    return found[0] as { id: string; text: string };
  };

  must(
    await db.rpc("record_precedence_order", {
      p_project_id: projectId,
      p_ranks: ASSISTANT_PRECEDENCE.map((kind) => ({ piece_kind: kind })),
      p_note: "CCAP, article 2 (bench)",
    }),
    "precedence",
  );

  const entries = new Map<string, string>();
  for (const e of ASSISTANT_REGISTER) {
    const row = must(
      await db
        .from("register_entry")
        .insert({
          project_id: projectId,
          code: e.id,
          title: e.title,
          kind: KIND_OF[e.kind],
          work_package_id: packages[e.workPackage],
        })
        .select("id")
        .single(),
      `entry ${e.id}`,
    );
    entries.set(e.id, row.id);
  }

  // Requirements, validated before T0; their amendments follow the statuses below.
  const requirements = new Map<string, string>();
  const current = new Map<string, string>();
  for (const r of ASSISTANT_REQUIREMENTS) {
    const fragment = fragmentHolding(r.piece, r.passage);
    const versionId = must(
      await db.rpc("propose_requirement", {
        p_fragment_id: fragment.id,
        p_text: r.passage,
        p_passage: r.passage,
        p_origin: "human",
      }),
      `propose ${r.id}`,
    );
    const version = must(
      await db.from("current_requirement").select("requirement_id").eq("id", versionId).single(),
      "version",
    );
    const requirementId = version.requirement_id as string;
    requirements.set(requirementId, r.id);
    must(
      await db.rpc("set_work_package", {
        p_table: "requirement",
        p_row_id: requirementId,
        p_work_package_id: packages[r.workPackage],
      }),
      `package ${r.id}`,
    );
    must(
      await db.rpc("set_requirement_concern", {
        p_requirement_id: requirementId,
        p_kinds: [...new Set(r.concerns.map((k) => KIND_OF[k]))],
      }),
      `concern ${r.id}`,
    );
    if (r.status !== "validated") continue;
    current.set(
      r.id,
      must(
        await db.rpc("decide_requirement", {
          p_revises_id: versionId,
          p_status: "validated",
          p_text: r.passage,
          p_passage: r.passage,
        }),
        `validate ${r.id}`,
      ),
    );
  }

  // An amendment is recorded once its change order is accepted (the database refuses it before):
  // in the same batch, so the checkpoint after it sees it. Which version applies at (X, T) is
  // then derived from the statuses. An amendment by an order never accepted (fm-03) cannot exist.
  const amend = async (order: PieceKey) => {
    for (const r of ASSISTANT_REQUIREMENTS)
      for (const a of r.amendments.filter((x) => x.changeOrder === order)) {
        const amended = fragmentHolding(a.changeOrder, a.passage);
        current.set(
          r.id,
          must(
            await db.rpc("decide_requirement", {
              p_revises_id: current.get(r.id) as string,
              p_status: "validated",
              p_text: a.passage,
              p_passage: a.passage,
              p_fragment_id: amended.id,
            }),
            `amend ${r.id} by ${a.changeOrder}`,
          ),
        );
      }
  };

  // The statuses, in three batches. A status the database cannot take directly (accepted with no
  // earlier status) is preceded by "submitted" in the same batch: only the latest one counts.
  const latest = new Map<PieceKey, string>();
  const checkpoints = {} as Record<Checkpoint, string>;
  for (const t of ["T0", "T1", "T2"] as const) {
    for (const e of STATUS_EVENTS.filter((x) => x.at === t)) {
      const documentId = idOf.get(e.changeOrder) as string;
      const steps =
        e.status === "accepted" && !latest.has(e.changeOrder)
          ? (["submitted", "accepted"] as const)
          : ([e.status] as const);
      for (const status of steps) {
        must(
          await db.rpc("record_change_order_status", {
            p_document_id: documentId,
            p_status: status,
            p_reason: `Bench status ${status}`,
            ...(status === "accepted" && e.effectiveOn ? { p_effective_on: e.effectiveOn } : {}),
          }),
          `${e.changeOrder} ${status}`,
        );
        if (status === "accepted" && latest.get(e.changeOrder) !== "accepted")
          await amend(e.changeOrder);
        latest.set(e.changeOrder, status);
      }
    }
    checkpoints[t] = await stamp();
  }

  // Project B, under a second user: its passages must never reach an answer of project A.
  const other = await newUser();
  const projectB = must(
    await other.db
      .from("project")
      .insert({ name: `${name}-b` })
      .select("id")
      .single(),
    "project B",
  ).id;
  const bPiece = ASSISTANT_PIECES.find((p) => p.project === "b");
  if (!bPiece) throw new Error("project B piece missing");
  const importedB = await importSpecificationFile(other.db, projectB, file(bPiece.file), {
    kind: "cctp",
    effectiveOn: bPiece.date,
  });
  if (!importedB.ok) throw new Error(`import ${bPiece.key}: ${importedB.error}`);
  pieceOf.set(importedB.documentId, bPiece.key);
  for (const f of await fragmentsOf(other.db, importedB.documentId))
    fragments.push({ id: f.id, piece: bPiece.key, text: f.text });

  return {
    owner,
    other,
    projectId,
    projectB,
    pieceOf,
    fragments,
    entries,
    requirements,
    checkpoints,
  };
}
