// The application's simple interface, drawn in HTML for the landing page: the screens play a task
// when they come into view (public/site.js adds `play`), then stay on their last state. Every label
// is the one the application shows (src/content.ts `app`); the project and its remark are invented.
//
// Timing lives in public/styles.css: an element with `show` appears, `hide` disappears, `pick`
// becomes the selected choice, `mark` is highlighted and `press` is pressed, each at `at-N`, N half
// seconds after the scene starts. The resting style of every element is its last state, so a
// browser without script, or a person who asks for less motion, sees the finished screen at once.
import type { Content } from "./content.ts";
import { escapeHtml as e, LOGO } from "./layout.ts";

const ICON = {
  plus: `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4.5v11M4.5 10h11" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none"/></svg>`,
  chevron: `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m6 8 4 4 4-4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>`,
  arrow: `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4.5 10h10m-4-4 4 4-4 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>`,
  left: `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m12 6-4 4 4 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>`,
  right: `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m8 6 4 4-4 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>`,
  minus: `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 10h10" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" fill="none"/></svg>`,
  back: `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M15.5 10h-10m4-4-4 4 4 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>`,
  help: `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7.6 7.6a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" fill="none"/><circle cx="10" cy="14.6" r="1" fill="currentColor"/></svg>`,
  bug: `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7 7.5h6v4a3 3 0 0 1-6 0zM8 7.5V6.6a2 2 0 0 1 4 0v.9M4 9.5h3m6 0h3M4.5 14.5l2.7-1.3m8.3 1.3-2.7-1.3M5 5.5l2 2m8-2-2 2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" fill="none"/></svg>`,
  user: `<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7.2" stroke="currentColor" stroke-width="1.5" fill="none"/><circle cx="10" cy="8.4" r="2.4" stroke="currentColor" stroke-width="1.5" fill="none"/><path d="M5.6 15.3a5.2 5.2 0 0 1 8.8 0" stroke="currentColor" stroke-width="1.5" fill="none"/></svg>`,
  check: `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 10.5 3.2 3.2L15 6.8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>`,
  file: `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6 3h5.5L15 6.5V16a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zm5 0v4h4" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" fill="none"/></svg>`,
};

/** A window of the application around a screen, with the dots of a desktop window. */
function frame(inner: string, chip: string): string {
  const title = chip ? `<span class="w-chip">${e(chip)}</span>` : "";
  return `<div class="w-bar" aria-hidden="true"><span class="w-dots"><i></i><i></i><i></i></span>${title}</div>${inner}`;
}

/** The research preview banner above every screen, then the simple interface's top bar: logo,
 * project, the three entries and "Add documents". */
function topBar(a: Content["app"]): string {
  return `<p class="app-preview"><b>${e(a.preview)}</b> <span>${e(a.previewDetail)}</span></p>
<div class="app-top">
  <span class="app-brand">${LOGO}<span>Axiom<b>Rivet</b></span></span>
  <span class="app-project"><span>${e(a.project)}</span>${ICON.chevron}</span>
  <span class="app-tabs"><span class="app-tab is-current">${e(a.today)}</span><span class="app-tab">${e(a.documents)}</span><span class="app-tab">${e(a.assistant)}</span></span>
  <span class="app-actions"><span class="app-add">${ICON.plus}<span>${e(a.add)}</span></span><span class="app-round app-help">${ICON.help}</span><span class="app-round app-bug">${ICON.bug}</span><span class="app-round">${ICON.user}</span></span>
</div>`;
}

/** Radio choices of one assessment axis, under its question: the first is picked at `at`. */
function axis(legend: string, help: string, options: string[], at: number): string {
  return `<div class="app-axis"><p class="app-legend">${e(legend)}</p><p class="app-question">${e(help)}</p><div class="app-choices">${options
    .map(
      (option, i) =>
        `<span class="app-choice${i === 0 ? ` is-picked pick at-${at}` : ""}"><span class="app-radio"></span>${e(option)}</span>`,
    )
    .join("")}</div></div>`;
}

/** The hero: from "To do" to a client remark sorted beside the contract, then validated. */
export function heroScene(c: Content): string {
  const a = c.app;
  const [l0 = "", l1 = "", l2 = "", l3 = ""] = a.pageLines;
  const today = `<div class="app-screen app-today hide at-7">
  <p class="app-kicker">${e(a.project)}</p>
  <p class="app-h1">${e(a.count)}</p>
  <div class="app-card show at-1"><div><p class="app-card-title">${e(a.drafting)}</p><p class="app-card-text">${e(a.draftingDetail)} · <span class="app-late">${e(a.late)}</span></p></div><span class="app-btn primary">${e(a.seeList)} ${ICON.arrow}</span></div>
  <div class="app-card ring at-5 show at-2"><div><p class="app-card-title">${e(a.sort)}</p><p class="app-card-text">${e(a.sortDetail)}</p></div><span class="app-btn press at-6">${e(a.start)} ${ICON.arrow}</span></div>
</div>`;
  const page = `<div class="app-doc show at-8" aria-hidden="true">
  <div class="app-doc-bar"><span class="app-doc-name">${ICON.file}<span>${e(a.document)}</span></span><span class="app-doc-tools"><span class="app-mini">${ICON.left}</span><span class="app-page-num">2</span><span>/ 6</span><span class="app-mini">${ICON.right}</span><span class="app-mini">${ICON.minus}</span><span>${e(a.zoom)}</span><span class="app-mini">${ICON.plus}</span></span></div>
  <div class="app-doc-find"><span class="app-find">${e(a.find)}</span></div>
  <div class="app-page">
    <p class="pg-h">${e(l0)}</p><i class="pg-l w90"></i><i class="pg-l w70"></i>
    <p class="pg-h2">${e(l1)}</p><i class="pg-l w95"></i><i class="pg-l w80"></i><i class="pg-l w60"></i>
    <p class="pg-h2">${e(l2)}</p><i class="pg-l w85"></i>
    <p class="pg-mark mark at-15">${e(a.passage)}</p><i class="pg-l w90"></i><i class="pg-l w75"></i>
    <p class="pg-h2">${e(l3)}</p><i class="pg-l w95"></i><i class="pg-l w65"></i>
  </div>
</div>`;
  const proposal = `<div class="app-panel show at-10">
  <p class="app-meta">${e(a.proposed)}</p>
  <p class="app-indicative">${e(a.indicative)}</p>
  ${axis(a.merit, a.meritHelp, a.meritOptions, 12)}
  ${axis(a.contract, a.contractHelp, a.contractOptions, 13)}
  <div class="show at-14"><p class="app-legend">${e(a.reply)}</p><p class="app-field">${e(a.replyText)}</p></div>
  <div class="show at-15"><p class="app-legend">${e(a.citations)}</p><p class="app-where">${e(a.passageWhere)}</p><blockquote class="app-quote">${e(a.passage)}</blockquote></div>
  <p class="app-hint">${e(a.validateHint)}</p>
  <div class="app-row"><span class="app-btn primary ring at-17 press at-18">${e(a.validate)}</span><span class="app-btn">${e(a.reject)}</span></div>
</div>
<p class="app-row"><span class="app-btn outline">${e(a.report)}</span></p>`;
  const sort = `<div class="app-screen app-sort show at-7">
  <p class="app-back">${ICON.back}<span>${e(a.today)}</span></p>
  <p class="app-kicker">${e(a.remarkKind)}</p>
  <p class="app-h2">${e(a.remark)}</p>
  <p class="app-position"><span class="swap"><span class="hide at-19">${e(a.position)}</span><span class="show at-19">${e(a.nextPosition)}</span></span><span class="app-mini">${ICON.left}</span><span class="app-mini">${ICON.right}</span></p>
  <div class="app-split">
    ${page}
    <div class="app-side">
      <div class="app-panel app-remark show at-8"><p class="app-meta">${e(a.source)}</p><blockquote class="app-quote">${e(a.remark)}</blockquote></div>
      ${proposal}
    </div>
  </div>
  <p class="app-toast show at-19">${ICON.check}<span>${e(a.recorded)}</span></p>
</div>`;
  return `<figure class="window hero-window">
${frame(
  `<div class="scene" data-scene role="img" aria-label="${e(c.hero.sceneLabel)}"><div class="scene-inner" aria-hidden="true">${topBar(a)}<div class="app-body"><div class="stack">${today}${sort}</div></div></div></div>`,
  "",
)}
</figure>`;
}

type Roles = Content["roles"];
export const ROLE_KEYS = ["lead", "contributor", "approver", "office"] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];

function leadScene(s: Roles["lead"]["scene"]): string {
  return `<div class="mini">
  <p class="app-h3">${e(s.heading)}</p>
  <p class="app-field typed"><span class="type at-1">${e(s.email)}</span></p>
  <p class="app-legend">${e(s.roleLabel)}</p>
  <div class="app-choices">${s.roles
    .map(
      (role, i) =>
        `<span class="app-choice${i === 3 ? " is-picked pick at-5" : ""}"><span class="app-radio"></span>${e(role)}</span>`,
    )
    .join("")}</div>
  <div class="app-row"><span class="app-tag show at-6">${e(s.package)}</span><span class="app-btn primary press at-7">${e(s.invite)}</span></div>
  <div class="app-member show at-8"><span class="app-avatar">BE</span><span>${e(s.member)}</span><span class="app-badge">${e(s.sent)}</span></div>
</div>`;
}

function contributorScene(s: Roles["contributor"]["scene"]): string {
  const row = (label: string, value: string, at: number) =>
    `<div class="app-value"><span class="app-value-label">${e(label)}</span><span class="app-value-num">${e(value)}</span><span class="swap"><span class="app-btn small hide at-${at}">${e(s.confirm)}</span><span class="app-ok show at-${at}">${ICON.check}${e(s.confirmed)}</span></span></div>`;
  return `<div class="mini">
  <p class="app-h3">${e(s.heading)}</p>
  <p class="app-meta">${e(s.read)}</p>
  ${row(s.flow, s.flowValue, 3)}
  ${row(s.section, s.sectionValue, 5)}
  <div class="app-result show at-7">
    <p class="app-meta">${e(s.computed)}</p>
    <p class="app-result-num">${e(s.result)}</p>
    <p class="app-result-limit">${e(s.limit)}</p>
    <p class="app-row"><span class="app-gap">${e(s.gap)}</span><span class="app-indicative">${e(s.indicative)}</span></p>
  </div>
</div>`;
}

function approverScene(s: Roles["approver"]["scene"]): string {
  return `<div class="mini">
  <p class="app-h3">${e(s.heading)}</p>
  <div class="app-card"><div><p class="app-card-title">${e(s.item)}</p><p class="app-card-text">${e(s.by)}</p></div></div>
  <div class="swap">
    <div class="app-row hide at-5"><span class="app-btn primary ring at-3 press at-4">${e(s.approve)}</span><span class="app-btn">${e(s.returnIt)}</span></div>
    <p class="app-done show at-5">${ICON.check}<span>${e(s.done)}</span></p>
  </div>
</div>`;
}

function officeScene(s: Roles["office"]["scene"]): string {
  return `<div class="mini">
  <p class="app-h3">${e(s.heading)}</p>
  <p class="app-row"><span class="app-btn primary press at-2">${ICON.plus}${e(s.deposit)}</span></p>
  <div class="swap">
    <div class="show at-3"><p class="app-working"><span class="hide at-7">${e(s.reading)}</span></p></div>
    <div class="show at-7"><p class="app-found">${e(s.found)}</p></div>
  </div>
  <ul class="app-list">${s.items.map((item, i) => `<li class="show at-${8 + i}">${e(item)}</li>`).join("")}</ul>
  <p class="app-indicative show at-11">${e(s.indicative)}</p>
</div>`;
}

/** One role's small window, its scene playing when it comes into view. */
export function roleScene(roles: Roles, key: RoleKey): string {
  const role = roles[key];
  const scene =
    key === "lead"
      ? leadScene(roles.lead.scene)
      : key === "contributor"
        ? contributorScene(roles.contributor.scene)
        : key === "approver"
          ? approverScene(roles.approver.scene)
          : officeScene(roles.office.scene);
  return `<figure class="window role-window">
${frame(
  `<div class="scene" data-scene role="img" aria-label="${e(role.scene.label)}"><div class="scene-inner" aria-hidden="true">${scene}</div></div>`,
  role.name,
)}
</figure>`;
}
