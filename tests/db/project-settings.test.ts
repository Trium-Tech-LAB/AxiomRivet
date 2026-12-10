import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { findSavedMapping } from "@/lib/comments/mapping.server";
import type { SheetPreview } from "@/lib/comments/xlsx";
import { PROJECT_SETTINGS, type ProjectSetting } from "@/lib/project-settings";
import { readTemplates } from "@/lib/reply-sheet/export.server";
import { piece } from "./access-setup";
import { type Db, newUser, ownerSql } from "./helpers";
import { must, registerTeam } from "./register-setup";

// R105: settings taken from an earlier project. Each chosen setting reads the same in the new
// project and an unchosen one is absent; a duration read in the contract is not taken; a person
// who does not administer the source is refused; no document, requirement, party or account row
// of the source appears in the new project. Fabricated settings.

const PERMISSION_DENIED = "42501";
const STARTED = "AR232";
const code = (r: { error: { code?: string } | null }) => r.error?.code;

let t: Awaited<ReturnType<typeof registerTeam>>;
let me: string;

/** The settings in force of a project, as each reader reads them (latest row, per key). */
const inForce = (projectId: string) =>
  JSON.parse(
    ownerSql(`select json_build_object(
      'review_codes', (select coalesce(json_agg(json_build_object('code', c.code, 'meaning', c.meaning)
          order by c.code), '[]') from (select distinct on (m.code) m.code, m.meaning
          from public.review_code_meaning m where m.project_id = '${projectId}'
            and m.reviewer_id is null order by m.code, m.seq desc) c),
      'review_sheet_mapping', (select json_build_object('sheet', m.sheet, 'columns', m.columns,
          'code_cell', m.code_cell) from public.review_sheet_mapping m
          where m.project_id = '${projectId}' and m.reviewer_id is null order by m.seq desc limit 1),
      'reply_sheet_template', (select json_build_object('columns', r.columns, 'unvalidated',
          r.unvalidated, 'author_name', r.author_name) from public.reply_sheet_template r
          where r.project_id = '${projectId}' order by r.seq desc limit 1),
      'tag_pattern', (select json_build_object('prefixes', p.prefixes, 'separators', p.separators,
          'digits_min', p.digits_min, 'digits_max', p.digits_max, 'suffix_letters',
          p.suffix_letters) from public.tag_pattern p where p.project_id = '${projectId}'
          order by p.seq desc limit 1),
      'durations', (select coalesce(json_object_agg(d.duration, json_build_object('days', d.days,
          'source', d.source)), '{}') from (select distinct on (v.duration) v.duration, v.days,
          v.source from public.project_duration_value v where v.project_id = '${projectId}'
          order by v.duration, v.seq desc) d),
      'remark_due_rule', (select json_build_object('basis', r.basis, 'delay_days', r.delay_days)
          from public.remark_due_rule r where r.project_id = '${projectId}'
          order by r.seq desc limit 1),
      'steering_windows', (select json_build_object('due_soon_days', s.due_soon_days,
          'out_of_scope_days', s.out_of_scope_days) from public.steering_setting s
          where s.project_id = '${projectId}' order by s.seq desc limit 1),
      'calibration', (select json_build_object('window_k', c.window_k, 'minimum_m', c.minimum_m)
          from public.calibration_setting c where c.project_id = '${projectId}'
          order by c.seq desc limit 1))`),
  ) as Record<ProjectSetting, unknown>;

const newProject = async (db: Db, name = "Next job") =>
  (await must(db.from("project").insert({ name }).select("id").single())).id;

const take = (db: Db, target: string, settings: ProjectSetting[], source = t.projectId) =>
  db.rpc("copy_project_settings", { p_target: target, p_source: source, p_settings: settings });

beforeAll(async () => {
  t = await registerTeam();
  me = ownerSql(`select owner_id from public.project where id = '${t.projectId}'`);
  // A contract piece whose passage a duration cites.
  await piece(t.owner.db, t.projectId, "ccap", [], "Le visa est rendu sous 21 jours.");
  const fragment = ownerSql(`select f.id from public.fragment f
    where f.project_id = '${t.projectId}' and f.text like '%sous 21 jours%'`);
  const P = t.projectId;
  const reviewer = randomUUID();
  ownerSql(`set session_replication_role = replica;
    insert into public.reviewer (id, project_id, author_id)
      values ('${reviewer}', '${P}', '${me}');
    insert into public.review_code_meaning (project_id, code, meaning, created_by, reviewer_id) values
      ('${P}', 'VSO', 'accepted', '${me}', null),
      ('${P}', 'VAO', 'refused', '${me}', null),
      ('${P}', 'VAO', 'resubmit', '${me}', null),
      ('${P}', 'REF', 'refused', '${me}', null),
      ('${P}', 'X1', 'accepted', '${me}', '${reviewer}');
    insert into public.review_sheet_mapping (project_id, sheet, columns, code_cell, created_by, reviewer_id) values
      ('${P}', 'Old', '{"comment": {"column": "A", "header": "Remarque"}}', null, '${me}', null),
      ('${P}', 'Visa', '{"comment": {"column": "C", "header": "Observation"}, "itemMark": {"column": "A", "header": "N°"}}', 'B2', '${me}', null),
      ('${P}', 'Other', '{"comment": {"column": "D", "header": "Avis"}}', null, '${me}',
       '${reviewer}');
    insert into public.reply_sheet_template (project_id, columns, unvalidated, author_name, created_by) values
      ('${P}', '{"reply": {"column": "D", "header": "Réponse entreprise"}}', 'empty', null, '${me}'),
      ('${P}', '{"reply": {"column": "E", "header": "Réponse"}, "author": {"column": "F", "header": "Auteur"}}',
       'marked', 'Entreprise fictive', '${me}'),
      ('${P}', '{"reply": {"column": "D", "header": "Réponse entreprise"}}', 'empty', null, '${me}');
    insert into public.tag_pattern (project_id, prefixes, separators, digits_min, digits_max, suffix_letters, created_by) values
      ('${P}', '{CTA,VMC}', '{-,""}', 2, 3, 1, '${me}');
    insert into public.project_duration_value (project_id, duration, days, source, decided_by) values
      ('${P}', 'client_review', 9, 'entered', '${me}'),
      ('${P}', 'resubmission_margin', 4, 'entered', '${me}');
    insert into public.project_duration_value (project_id, duration, days, source, citation_fragment_id, citation_passage, decided_by) values
      ('${P}', 'resubmission_margin', 21, 'contract', '${fragment}', 'sous 21 jours', '${me}');
    insert into public.project_duration_value (project_id, duration, days, source, decided_by) values
      ('${P}', 'client_review', 12, 'entered', '${me}');
    insert into public.remark_due_rule (project_id, basis, delay_days, decided_by) values
      ('${P}', 'delay', 15, '${me}');
    insert into public.steering_setting (project_id, due_soon_days, out_of_scope_days, decided_by) values
      ('${P}', 10, 45, '${me}');
    insert into public.calibration_setting (project_id, window_k, minimum_m, decided_by) values
      ('${P}', 12, 4, '${me}');
    insert into public.duration_override (project_id, duration, value, reason, decided_by) values
      ('${P}', 'reply_time', 6, 'Délai constaté sur ce chantier', '${me}');`);
});

describe("R105 taking settings from an earlier project", () => {
  it("writes each chosen setting as it reads in the source, and leaves the others absent", async () => {
    const target = await newProject(t.owner.db);
    const chosen = PROJECT_SETTINGS.filter((s) => s !== "calibration");
    const counts = await must(take(t.owner.db, target, chosen));
    expect(counts).toEqual({
      // X1 is a named reviewer's own code: left in the earlier project, and said so.
      review_codes: { taken: 3, left: 1 },
      // Every layout the import recognises, each once; a reviewer's own stays with it.
      review_sheet_mapping: { taken: 2, left: 1 },
      reply_sheet_template: { taken: 2, left: 0 },
      tag_pattern: { taken: 1, left: 0 },
      // The margin in force is the contract's.
      durations: { taken: 1, left: 1 },
      remark_due_rule: { taken: 1, left: 0 },
      steering_windows: { taken: 1, left: 0 },
    });
    const was = inForce(t.projectId);
    const now = inForce(target);
    for (const s of chosen.filter((s) => !["durations", "review_sheet_mapping"].includes(s)))
      expect(now[s]).toEqual(was[s]);
    expect(now.calibration).toBeNull();
    // A reviewer's own codes and mapping belong to that project's party: never taken.
    expect(now.review_codes).toEqual([
      { code: "REF", meaning: "refused" },
      { code: "VAO", meaning: "resubmit" },
      { code: "VSO", meaning: "accepted" },
    ]);
    // Every row is the caller's, and new.
    expect(
      ownerSql(`select count(*) from public.review_code_meaning
        where project_id = '${target}' and (created_by <> '${me}' or reviewer_id is not null)`),
    ).toBe("0");
  });

  it("recognises in the new project every review sheet and reply sheet layout of the earlier one", async () => {
    const target = await newProject(t.owner.db);
    await must(take(t.owner.db, target, ["review_sheet_mapping", "reply_sheet_template"]));
    const files: SheetPreview[] = [
      { name: "Old", headerRow: 1, columns: [{ letter: "A", header: "Remarque" }] },
      {
        name: "Visa",
        headerRow: 1,
        columns: [
          { letter: "A", header: "N°" },
          { letter: "C", header: "Observation" },
        ],
      },
      { name: "Other", headerRow: 1, columns: [{ letter: "D", header: "Avis" }] },
    ];
    for (const file of files.slice(0, 2)) {
      const there = await findSavedMapping(t.owner.db, t.projectId, [file]);
      expect(there).not.toBeNull();
      expect(await findSavedMapping(t.owner.db, target, [file])).toEqual(there);
    }
    // A named reviewer's layout stays with that reviewer, like its codes.
    expect(
      await findSavedMapping(t.owner.db, t.projectId, [files[2] as SheetPreview]),
    ).not.toBeNull();
    expect(await findSavedMapping(t.owner.db, target, [files[2] as SheetPreview])).toBeNull();
    const there = await readTemplates(t.owner.db, t.projectId);
    const here = await readTemplates(t.owner.db, target);
    expect(here[0]).toEqual(there[0]);
    expect(new Set(here.map((x) => JSON.stringify(x)))).toEqual(
      new Set(there.map((x) => JSON.stringify(x))),
    );
  });

  it("takes a duration a person entered, never one read in the contract", async () => {
    const target = await newProject(t.owner.db);
    await must(take(t.owner.db, target, ["durations"]));
    // client_review was entered (12 in force); resubmission_margin is the contract's 21 now, and
    // the 4 entered before it is not taken either.
    expect(inForce(target).durations).toEqual({ client_review: { days: 12, source: "entered" } });
    expect(
      ownerSql(`select count(*) from public.project_duration_value
        where project_id = '${target}' and citation_fragment_id is not null`),
    ).toBe("0");
  });

  it("takes no calibrated duration and no override over one", async () => {
    const target = await newProject(t.owner.db);
    await must(take(t.owner.db, target, ["durations", "remark_due_rule", "calibration"]));
    expect(
      ownerSql(`select count(*) from public.duration_override where project_id = '${target}'`),
    ).toBe("0");
    // As the new project's owner reads its durations: nothing calibrated, nothing overridden;
    // the review delay entered, and the reply time of the remark due rule taken (15 days).
    const resolved = await must(
      t.owner.db.rpc("resolved_durations", { p_project_id: target, p_today: "2026-12-09" }),
    );
    expect(resolved.length).toBeGreaterThan(0);
    for (const row of resolved) {
      expect(row.calibrated_value).toBeNull();
      expect(row.override_id).toBeNull();
    }
    expect(
      new Set(
        resolved
          .filter((r) => r.entered_days !== null)
          .map((r) => `${r.duration}:${r.entered_days}`),
      ),
    ).toEqual(new Set(["client_review:12", "reply_time:15"]));
  });

  it("refuses a person who does not administer the source, and a target not their own", async () => {
    // The checker is a member of the source, without the administrator role.
    const theirs = await newProject(t.checker.db);
    expect(code(await take(t.checker.db, theirs, ["tag_pattern"]))).toBe(PERMISSION_DENIED);
    expect(inForce(theirs).tag_pattern).toBeNull();
    const outsider = await newUser();
    const own = await newProject(outsider.db);
    expect(code(await take(outsider.db, own, ["tag_pattern"]))).toBe(PERMISSION_DENIED);
    // The source's administrator writing into someone else's project.
    expect(code(await take(t.owner.db, theirs, ["tag_pattern"]))).toBe(PERMISSION_DENIED);
    // The projects offered as a source: only those the caller administers.
    const offered = await must(t.checker.db.rpc("settings_source_projects"));
    expect(offered.map((p) => p.id)).not.toContain(t.projectId);
    expect(offered.map((p) => p.id)).toContain(theirs);
    expect((await must(t.owner.db.rpc("settings_source_projects"))).map((p) => p.id)).toContain(
      t.projectId,
    );
  });

  it("refuses a project that already holds a document, itself as source, and no setting", async () => {
    const started = await newProject(t.owner.db);
    await piece(t.owner.db, started, "cctp", [], "Un texte de pièce fictif.");
    expect(code(await take(t.owner.db, started, ["tag_pattern"]))).toBe(STARTED);
    // A project someone else already reads (a member named) is not being created either.
    const shared = await newProject(t.owner.db);
    const internal = (
      await must(
        t.owner.db
          .from("party")
          .select("id")
          .eq("project_id", shared)
          .eq("kind", "internal")
          .single(),
      )
    ).id;
    await must(
      t.owner.db.rpc("add_party_member", {
        p_party_id: internal,
        p_email: t.checker.email,
        p_work_package_ids: [],
      }),
    );
    expect(code(await take(t.owner.db, shared, ["tag_pattern"]))).toBe(STARTED);
    const target = await newProject(t.owner.db);
    expect(code(await take(t.owner.db, target, ["tag_pattern"], target))).toBe("22023");
    // Taken once: never over a setting the new project already holds.
    await must(take(t.owner.db, target, ["steering_windows"]));
    expect(code(await take(t.owner.db, target, ["tag_pattern"]))).toBe(STARTED);
    // Nor over a project-wide setting the copy does not offer (here a duration set by hand).
    const overridden = await newProject(t.owner.db);
    await must(
      t.owner.db.rpc("set_duration_override", {
        p_project_id: overridden,
        p_duration: "client_review",
        p_value: 20,
        p_reason: "Client review agreed at the kick-off",
      }),
    );
    expect(code(await take(t.owner.db, overridden, ["tag_pattern"]))).toBe(STARTED);
    // A role granted to someone else: no longer a project being created.
    const granted = await newProject(t.owner.db);
    await must(
      t.owner.db.rpc("grant_role", {
        p_project_id: granted,
        p_email: t.approver.email,
        p_role: "change_manager",
      }),
    );
    expect(code(await take(t.owner.db, granted, ["tag_pattern"]))).toBe(STARTED);
    expect(code(await take(t.owner.db, target, []))).toBe("22023");
  });

  it("copies no document, requirement, party, member or tender row of the source", async () => {
    const target = await newProject(t.owner.db);
    await must(take(t.owner.db, target, [...PROJECT_SETTINGS]));
    const count = (table: string) =>
      ownerSql(`select count(*) from public.${table} where project_id = '${target}'`);
    for (const table of ["document", "fragment", "requirement", "tender_piece", "reviewer"])
      expect(count(table)).toBe("0");
    // The new project's members and parties are its own: its owner, its own internal party.
    expect(
      ownerSql(`select string_agg(distinct user_id::text, ',') from public.project_member
        where project_id = '${target}'`),
    ).toBe(me);
    expect(
      ownerSql(`select count(*) from public.party y where y.project_id = '${target}'
        and exists (select 1 from public.party s where s.project_id = '${t.projectId}'
          and s.id = y.id)`),
    ).toBe("0");
    expect(
      ownerSql(`select count(*) from public.party_member where project_id = '${target}'
        and user_id <> '${me}'`),
    ).toBe("0");
  });
});
