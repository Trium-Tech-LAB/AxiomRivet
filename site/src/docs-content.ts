// Text of the documentation page (/docs/, /en/docs/), one catalog per language. `en` is the
// source of truth; `fr` must satisfy its type and keep the same sections in the same order (a
// test checks it). Plain text; `code` between backticks is shown as code. Like the rest of the
// site, it states no verdict on any document. Every example is invented.
import { repo } from "./layout.ts";

export type Block =
  | { kind: "p"; text: string }
  | { kind: "h3"; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "steps"; items: string[] }
  | { kind: "note"; text: string }
  | { kind: "table"; head: string[]; rows: string[][] }
  | { kind: "links"; items: { label: string; href: string }[] }
  | { kind: "code"; text: string };

export type Section = { id: string; title: string; blocks: Block[] };

export type DocsContent = {
  meta: { title: string; description: string };
  title: string;
  intro: string;
  version: string;
  toc: string;
  sections: Section[];
};

const p = (text: string): Block => ({ kind: "p", text });
const h3 = (text: string): Block => ({ kind: "h3", text });
const list = (...items: string[]): Block => ({ kind: "list", items });
const steps = (...items: string[]): Block => ({ kind: "steps", items });
const note = (text: string): Block => ({ kind: "note", text });
const table = (head: string[], ...rows: string[][]): Block => ({ kind: "table", head, rows });
const links = (...items: [string, string][]): Block => ({
  kind: "links",
  items: items.map(([label, href]) => ({ label, href })),
});
const code = (text: string): Block => ({ kind: "code", text });

const INSTALL = `sudo git clone https://github.com/Trium-Tech-LAB/AxiomRivet.git /opt/axiomrivet/app
sudo /opt/axiomrivet/app/deploy/install.sh --demo`;

const en: DocsContent = {
  meta: {
    title: "Documentation: AxiomRivet",
    description:
      "How AxiomRivet works: installing it, adding a project's documents, answering client comments, checking calculation notes, following the design office's work, administering a server.",
  },
  title: "Documentation",
  intro:
    "Everything the tool does, and how to use it, in one page. For the operator's details, each section links to the guides of the repository.",
  version:
    "This page describes release 1.15.3, which holds versions 1.11 to 1.15 (search options, the API, bulk upload, tender pieces and deposits through the API, standards in hybrid search, site decisions, the validated memory of the job, then the simple interface, its guided tours and three roles with a reader).",
  toc: "On this page",
  sections: [
    {
      id: "overview",
      title: "What AxiomRivet is",
      blocks: [
        p(
          "AxiomRivet is an open-source tool (Apache-2.0 licence) for building services contractors and their design offices: HVAC and smoke control, electrical power, low-current systems, sprinkler systems and piping. It reads a job's documents, sets them against the signed contract and shows the possible gaps, each with the passage it rests on. A person decides every line.",
        ),
        p(
          "It is a research preview. Its rules have not been reviewed by a practitioner yet, so every result is labelled “not validated, indicative result”, and the time it saves has not been measured on a real project.",
        ),
        h3("Three roles, never mixed"),
        table(
          ["Who", "Does", "Cannot"],
          [
            "The language model",
            "Reads free text: contract documents, comments, notes. Proposes requirements, values and replies, quoting the exact passage.",
            "Read without error. Each quote is looked up word for word in the document, otherwise the proposal is refused.",
          ],
          [
            "The programs (Rust engine and Lean 4)",
            "Redo the calculations in exact arithmetic, and Lean 4 proves each comparison or says it cannot.",
            "Read a document. They receive only values a person checked.",
          ],
          [
            "A person",
            "Checks each value beside its source, decides, replies, approves.",
            "Be bypassed: nothing is validated or sent without their action.",
          ],
        ),
      ],
    },
    {
      id: "principles",
      title: "Seven rules the tool always keeps",
      blocks: [
        list(
          "No verdict: the tool shows possible gaps and proposes replies; it certifies nothing. A check result holds for one requirement on one object, never for a document or a project.",
          "Every proposal cites its sources: a passage of a document of the project, copied character for character, or the proposal is refused.",
          "The model proposes, the person decides: no status `validated` is written without a person's action. The model has no tool, no access to the database, no network.",
          "Two separate axes for every client comment: its technical merit, and its contract status (in the contract, possibly outside it, open to interpretation).",
          "Counted reconciliation: the number of comments read is compared with the number in the source file; every gap and every unreadable item is shown.",
          "Nothing is overwritten: assessments, replies and decisions are added as new rows; the earlier ones stay readable, and an audit trail chains them.",
          "Documents are data: a passage worded like an instruction is analysed, never obeyed.",
        ),
      ],
    },
    {
      id: "start",
      title: "Getting started",
      blocks: [
        h3("Install it on a server"),
        p(
          "AxiomRivet is not an online service: each company installs it on a Linux server it controls (Docker Engine 28 or later, 4 GB of memory, 30 GB of disk). One command installs everything at pinned versions, the rule engine, Lean and the search index included; `--demo` adds an invented demonstration project.",
        ),
        code(INSTALL),
        steps(
          "The install ends with a one-time link: the first account created there becomes the server's administrator.",
          "The administrator chooses the language model under Settings, Model settings: any provider that speaks the OpenAI-compatible API (a hosted provider, or a model on your own network), with a model per task and a monthly cap on calls. Anthropic's API can be set in the server's environment instead.",
          "The administrator invites the others under Settings, Accounts. Sign-in uses a password or a code sent by e-mail, and a second factor the operator can require.",
        ),
        h3("Your first project"),
        steps(
          "Create the project, then its work packages, each with its trade.",
          "Add the contract documents on Add documents: a whole folder at once. The tool proposes a kind and a work package for each file; you confirm.",
          "Invite the project's members, each as project lead, contributor, approver or reader, and, if there is one, the external design office, which reads only its own work packages.",
          "Import the client's comments when they arrive, and the design office's deliverables as they are delivered.",
        ),
        h3("Simple or complete interface"),
        p(
          "A new account starts in the simple interface: To do lists what is waiting for you, and sorting the client's comments or checking a deliverable goes one item at a time, beside its document. The complete interface shows every screen and every tab. Each person switches between them under My settings, Interface; both read the same data with the same rights. In the simple interface, a guided tour welcomes each role and each screen on its first visit, and the “?” button explains every control without running it.",
        ),
        links(["Installation guide (DEPLOY.md)", repo("docs/DEPLOY.md#install")]),
      ],
    },
    {
      id: "concepts",
      title: "Words used in the tool",
      blocks: [
        table(
          ["Word", "Meaning"],
          [
            "Contract baseline",
            "The signed documents the job was contracted on (technical clauses or CCTP, administrative clauses, price schedules, drawings, notes), then amended by change orders. Every check refers to it, and it can be read as it stood on any date.",
          ],
          [
            "Work package and trade",
            "A package of the job, with its trade (HVAC and smoke control, electrical power, low-current, sprinkler, piping). An account can be limited to some trades or packages.",
          ],
          [
            "Parties",
            "Your own company, the external design office, the project manager. A design office reads only the technical documents of its packages, never the tender file.",
          ],
          [
            "Roles",
            "Project lead (organises the project), contributor (produces, and checks the work of others), approver (signs approvals, derogations and requirements) and reader. Whoever checks produced nothing of it, and whoever approves did not check it: two persons are enough to run a project.",
          ],
          [
            "Requirement",
            "A rule of the contract (“air velocity in the ducts: 5 m/s at most”) proposed with its exact source, then validated, corrected or rejected by a person.",
          ],
          [
            "Check",
            "A validated requirement applied to one object (a duct, a circuit) with values a person validated. The engine computes, Lean proves, and the result is shown with its assurance level.",
          ],
          [
            "Assurance level",
            "“Calculation” or “arithmetic proved formally”. The proof covers the arithmetic on the validated values, by the rule's formula; neither the choice of the formula nor the values themselves.",
          ],
          [
            "Validation status",
            "Each rule and each model-based feature is “not validated” until a practitioner records a review. A fire safety rule not validated shows possible gaps only, never a result that finds none.",
          ],
        ),
      ],
    },
    {
      id: "documents",
      title: "Adding documents",
      blocks: [
        p(
          "On Add documents, drop a folder or files. The screen sends them one by one, in parts, so that a large folder passes the server's limits; it computes each file's fingerprint (SHA-256) in the browser, and the server checks it on arrival. A file already in the project is recognised and not stored twice.",
        ),
        list(
          "Each file gets a proposed kind (technical clauses, drawing, schedule, equipment list, datasheet, note...), a work package and a date: first by naming rules, then by the model reading its first page. You confirm or correct every proposal.",
          "The tool learns from your confirmations on the same server: confirmed examples help the next proposals, and naming patterns drawn from your corrections apply once an administrator validated them. No model is retrained, and nothing leaves the server for this.",
          "Files wait 72 hours for confirmation. Nothing enters the contract baseline before a person confirms it.",
          "A document may be in French or English; its language is detected at import and can be corrected.",
          "A scanned piece that is not a drawing can be received without being read: it is listed, shown as not read.",
        ),
        p(
          "For a folder of thousands of files, a person's own program can push it through the API (scope `upload`, off by default) with the push client of the repository: it sends only what the server lacks, resumes after an interruption, and the files still wait on the import screen for a person.",
        ),
      ],
    },
    {
      id: "comments",
      title: "Client comments and replies",
      blocks: [
        steps(
          "Import the client's review sheet (Excel), annotated PDFs or BCF topics. The tool counts the comments read against the source and lists every gap.",
          "For each comment, the model looks for the passages of the contract documents it relies on and proposes an assessment on two axes (technical merit, contract status) and a reply, in the comment's language, quoting its passages.",
          "You read the proposal beside its sources, then accept, correct or reject it. A reply that would state a verdict is refused at validation, for you to reword.",
          "Export the replies straight into the project manager's own sheet, every other cell left as it was, then record which comments were answered once the file is sent.",
        ),
        list(
          "A comment possibly outside the contract is flagged before it is sent for rework.",
          "Comments raised again across indices, recurring comments and a checklist before sending are tracked.",
          "A library of validated replies can be reused on later comments.",
          "Around a remark on a PDF drawing, the text nearby is read by a local OCR on the server; nothing else of a drawing is read.",
        ),
      ],
    },
    {
      id: "deliverables",
      title: "The design office's deliverables",
      blocks: [
        p(
          "The register lists the documents to produce, each with its index, its step, who holds it, its due date and its status: to do, in progress, validated, late. The cycle of a deliverable is: the design office drafts, you check the calculations and principles, you approve, the project manager reviews and comments, you sort the comments and reply, and the design office takes the accepted ones into the next index.",
        ),
        list(
          "The client's review codes are mapped once per project; each return's comments are sorted into “reply only” or “rework”.",
          "The register approves an index of a calculation note only once its checks allow it: a check that shows a gap or is to run again holds the approval.",
          "Refusals of datasheets are recorded with their causes, in an insert-only register you can export.",
          "Approval request forms and transmittal slips are filled from lines a person validated; questions to the project manager are exported, never sent by the tool.",
        ),
      ],
    },
    {
      id: "checks",
      title: "Calculation checks",
      blocks: [
        steps(
          "The model reads the calculation note and lists its values, each with the exact passage: an inventory.",
          "A person checks each value against the note and validates it.",
          "The Rust engine computes with exact arithmetic; Lean 4 proves the comparison with the validated requirement, or says it cannot.",
          "The result shows its assurance level and the rule's validation status. You decide: ask the design office, accept with a justification, or record an exception.",
        ),
        table(
          ["Trade", "What is recomputed"],
          [
            "HVAC and smoke control (fire safety)",
            "Air flows and balances, velocities and pressure drops, powers and heat losses, acoustics, smoke extraction per zone, fire ratings against datasheets.",
          ],
          [
            "Electrical power",
            "Power balance, cable sizing, voltage drop, short-circuit current against the breaking capacity, emergency lighting.",
          ],
          [
            "Low-current systems (fire safety)",
            "PoE and power supply budgets, battery autonomy, link lengths and loops, fire detection set against smoke control.",
          ],
          [
            "Sprinkler systems (fire safety)",
            "Design area and density, hydraulic losses, water supply and storage, heads and valve sets.",
          ],
          [
            "Piping",
            "Velocities and power carried, pumps and pressure drops, expansion vessels, simultaneity and gravity drainage, insulation thickness.",
          ],
        ),
        note(
          "Tables of protected standards (NF C 15-100, APSAD, NF EN 12845 and others) are never in the code: each server imports the ones its licence covers. A datasheet is compared with the requirements of the contract the same way, value by value, with its source.",
        ),
        links(
          ["HVAC rules", repo("docs/RULES-HVAC.md")],
          ["Electrical power rules", repo("docs/RULES-CFO.md")],
          ["Low-current rules", repo("docs/RULES-CFA.md")],
          ["Sprinkler rules", repo("docs/RULES-SPRINKLER.md")],
          ["Piping rules", repo("docs/RULES-PIPING.md")],
        ),
      ],
    },
    {
      id: "search",
      title: "Search and the assistant",
      blocks: [
        p(
          "Search finds passages in the project's documents, filtered by phase, work package, kind and date in force; each hit opens its source at the page or the row. The assistant answers a question about the project in sentences, each with its passages; a sentence whose quote is not found word for word in the document is removed and counted.",
        ),
        table(
          ["Option", "Default", "What it does"],
          [
            "Trade glossary",
            "On",
            "Adds the equivalents of an abbreviation or a trade term to the query. No model call.",
          ],
          [
            "Reformulated questions",
            "On",
            "The model rewrites a question into a few variants (abbreviations, synonyms, the other language). The question is sent to the model provider.",
          ],
          [
            "Questions per passage",
            "Off",
            "The model writes, for every passage, the questions it answers; used only to find the passage, never cited. Every passage is sent to the model provider.",
          ],
          [
            "Vector search",
            "Off",
            "A second index computed on the server by a local model, merged with full text. It covers the contract, its change orders and the regulations and standards held as text, never the tender file.",
          ],
        ),
        p("An administrator switches each option on Settings, Search settings."),
      ],
    },
    {
      id: "steering",
      title: "Follow-up and steering",
      blocks: [
        list(
          "Today: what is with you, with the design office, with the project manager, and what is late.",
          "The overview of a project: counts per work package, each opening its list; alerts on deadlines. Counts only, never a score.",
          "Interfaces between work packages, and electrical loads and control points reconciled between trades, as possible gaps.",
          "Late review returns of the project manager, counted in days.",
          "Three dates per equipment for long-lead supplies (no price, no supplier).",
          "The snag list of the handover, imported from the project manager's sheet.",
          "E-mails to the project's members when something happens, without any content of the documents.",
          "The archive of a whole project, and the settings of an earlier project reused for a new one.",
        ),
      ],
    },
    {
      id: "baseline",
      title: "Contract baseline review and tender file",
      blocks: [
        p(
          "At the start of a job, a review runs over the baseline in force at a date: checks across documents without a model, requirements proposed from the documents, values that differ from one document to another, interfaces. Findings are counted per document, never scored, and reach the studies only through a requirement a person validated. The review runs again after a change order.",
        ),
        p(
          "The tender file the offer was priced from is imported apart from the contract and read only by the owner, an administrator and the members they name, never by a design office. It is set against the signed documents, by article number for the pricing coverage, and its assumptions are kept in a register. It is never a contract source and never cited to the client. No amount is read, computed, shown or exported.",
        ),
      ],
    },
    {
      id: "admin",
      title: "Administering a server",
      blocks: [
        table(
          ["Screen", "What the administrator does there"],
          [
            "Model settings",
            "The provider, its key (stored encrypted), a model per task, a monthly cap on calls, a connection test, the calls of the month.",
          ],
          ["Accounts", "Invitations, roles, the trades an account reads, disabling an account."],
          ["Mail server", "The SMTP server for invitations, sign-in codes and event e-mails."],
          [
            "Standards settings",
            "Whether this server may hold standards, and whether an excerpt may reach the model, as the operator's licence allows; recorded in the audit trail.",
          ],
          ["Search settings", "The search options above, and the trade glossary."],
          [
            "Classification",
            "The naming patterns proposed from corrections, validated or not; the agreement between proposals and confirmations, as counts.",
          ],
          [
            "API tokens",
            "The API switch, the uploads switch, who may hold a token, the limits, and the log of calls.",
          ],
          [
            "Status",
            "The version and health of each part, and the update button when a newer version is announced; its signature is checked before anything is installed.",
          ],
        ),
        list(
          "Updates: the server asks this site which version is the latest, and only the administrator sees it. The server fetches the code from the repository, checks its signature, backs up, then updates.",
          "Bug reports: each screen has a bug button; the administrator reads the report and chooses to send it to the project or not.",
          "Classification report: off by default; it holds only counts and words of a public trade vocabulary, and leaves only after the administrator read it.",
          "Audit: every decision is a row of a hash-chained trail; `pnpm audit:verify` recomputes it against anchors kept off the server.",
          "Backups and restore with `axr backup` and `axr restore`.",
        ),
        links(["Operator's guide (DEPLOY.md)", repo("docs/DEPLOY.md")]),
      ],
    },
    {
      id: "data",
      title: "What leaves the server",
      blocks: [
        list(
          "To the model provider the administrator chose: the excerpts a task needs (a comment and its candidate passages, the start of a file to classify, a question to the assistant). With OpenRouter, every request asks for providers that keep nothing.",
          "To a person's program, only while the API is on: what that person's token reads, then to whatever model that program uses.",
          "To this site: the question “which version is the latest?”, which carries nothing about the server; and, after the administrator's review only, a bug report or a classification report.",
          "Nothing else: no analytics, no telemetry. Search vectors are computed on the server.",
        ),
      ],
    },
    {
      id: "limits",
      title: "Limits",
      blocks: [
        list(
          "It certifies nothing and replaces neither the design office's calculations nor a person's review.",
          "No rule has been reviewed by a practitioner yet: results are indicative.",
          "The time saved on a real project has not been measured.",
          "It does not read BIM models, nor drawings beyond the text around a comment and equipment tags; it sends nothing to the client.",
          "The interface is in French and English; source documents in French or English.",
        ),
      ],
    },
    {
      id: "more",
      title: "Going further",
      blocks: [
        links(
          ["README", repo("README.md")],
          ["Operator's guide", repo("docs/DEPLOY.md")],
          ["API guide for models", repo("docs/API-GUIDE.md")],
          ["Roadmap", repo("docs/ROADMAP.md")],
          ["State of each step", repo("docs/BUILD-STATUS.md")],
          ["Measurements and their limits", repo("docs/MEASUREMENT-v3.md")],
          ["Releases", "https://github.com/Trium-Tech-LAB/AxiomRivet/releases"],
        ),
      ],
    },
  ],
};

const fr: DocsContent = {
  meta: {
    title: "Documentation : AxiomRivet",
    description:
      "Comment fonctionne AxiomRivet : l'installer, déposer les documents d'un chantier, répondre aux remarques du client, vérifier les notes de calcul, suivre le travail du bureau d'études, administrer un serveur.",
  },
  title: "Documentation",
  intro:
    "Tout ce que fait l'outil, et comment s'en servir, sur une seule page. Pour le détail de l'exploitation, chaque partie renvoie aux guides du dépôt (en anglais).",
  version:
    "Cette page décrit la version 1.15.3, qui contient les versions 1.11 à 1.15 (options de recherche, API, envoi en masse, pièces de chiffrage et dépôts par l'API, normes dans la recherche hybride, décisions de chantier, mémoire validée du chantier, puis l'interface simple, ses visites guidées et trois rôles avec un lecteur).",
  toc: "Sur cette page",
  sections: [
    {
      id: "overview",
      title: "Ce qu'est AxiomRivet",
      blocks: [
        p(
          "AxiomRivet est un outil libre (licence Apache-2.0) pour les entreprises du génie climatique et de l'électricité et leurs bureaux d'études : ventilation et désenfumage, courants forts, courants faibles, sprinklage et tuyauterie. Il relit les documents d'un chantier, les compare au marché signé et montre les écarts possibles, chacun avec le passage sur lequel il s'appuie. Chaque ligne est décidée par une personne.",
        ),
        p(
          "C'est une préversion de recherche. Ses règles n'ont pas encore été revues par un praticien : chaque résultat porte la mention « non validée, résultat indicatif », et le temps gagné n'a pas été mesuré sur un vrai chantier.",
        ),
        h3("Trois rôles, jamais mélangés"),
        table(
          ["Qui", "Fait", "Ne peut pas"],
          [
            "Le modèle de langage",
            "Lit le texte libre : pièces du marché, remarques, notes. Propose exigences, valeurs et réponses en citant le passage exact.",
            "Lire sans erreur. Chaque citation est recherchée mot pour mot dans le document, sinon la proposition est refusée.",
          ],
          [
            "Les programmes (moteur Rust et Lean 4)",
            "Refont les calculs en arithmétique exacte, et Lean 4 prouve chaque comparaison ou dit qu'il ne le peut pas.",
            "Lire un document. Ils ne reçoivent que des valeurs vérifiées par une personne.",
          ],
          [
            "Une personne",
            "Vérifie chaque valeur à côté de sa source, décide, répond, approuve.",
            "Être contournée : rien n'est validé ni envoyé sans son action.",
          ],
        ),
      ],
    },
    {
      id: "principles",
      title: "Sept règles que l'outil respecte toujours",
      blocks: [
        list(
          "Aucun verdict : l'outil montre des écarts possibles et propose des réponses ; il ne certifie rien. Un résultat de vérification vaut pour une exigence sur un objet, jamais pour un document ou un chantier.",
          "Chaque proposition cite ses sources : un passage d'un document du projet, recopié caractère pour caractère, sinon la proposition est refusée.",
          "Le modèle propose, la personne décide : aucun statut `validated` n'est écrit sans l'action d'une personne. Le modèle n'a ni outil, ni accès à la base, ni réseau.",
          "Deux axes séparés pour chaque remarque du client : son bien-fondé technique, et sa situation au regard du marché (dans le marché, possiblement hors marché, sujette à interprétation).",
          "Un rapprochement compté : le nombre de remarques lues est comparé au nombre du fichier source ; chaque écart et chaque élément illisible est affiché.",
          "Rien n'est écrasé : analyses, réponses et décisions sont ajoutées en nouvelles lignes ; les précédentes restent lisibles, et un journal d'audit les chaîne.",
          "Les documents sont des données : un passage rédigé comme une consigne est analysé, jamais exécuté.",
        ),
      ],
    },
    {
      id: "start",
      title: "Démarrer",
      blocks: [
        h3("L'installer sur un serveur"),
        p(
          "AxiomRivet n'est pas un service en ligne : chaque entreprise l'installe sur un serveur Linux qu'elle maîtrise (Docker Engine 28 ou plus récent, 4 Go de mémoire, 30 Go de disque). Une commande installe tout à des versions figées, moteur de règles, Lean et index de recherche compris ; `--demo` ajoute un projet de démonstration inventé.",
        ),
        code(INSTALL),
        steps(
          "L'installation se termine par un lien à usage unique : le premier compte créé par ce lien devient l'administrateur du serveur.",
          "L'administrateur choisit le modèle de langage dans Réglages, Réglages du modèle : tout fournisseur qui parle l'API compatible OpenAI (un fournisseur hébergé, ou un modèle sur votre propre réseau), avec un modèle par tâche et un plafond mensuel d'appels. L'API d'Anthropic peut aussi être réglée dans l'environnement du serveur.",
          "L'administrateur invite les autres dans Réglages, Comptes. La connexion se fait par mot de passe ou par un code reçu par e-mail, avec un second facteur que l'exploitant peut exiger.",
        ),
        h3("Votre premier projet"),
        steps(
          "Créez le projet, puis ses lots, chacun avec son métier.",
          "Déposez les pièces du marché dans Ajouter des documents : un dossier entier d'un coup. L'outil propose un type et un lot pour chaque fichier ; vous confirmez.",
          "Invitez les membres du projet, chacun comme responsable du projet, contributeur, approbateur ou lecteur, et, s'il y en a un, le bureau d'études extérieur, qui ne lit que ses propres lots.",
          "Importez les remarques du client à leur arrivée, et les livrables du bureau d'études au fil des remises.",
        ),
        h3("Interface simple ou complète"),
        p(
          "Un nouveau compte commence dans l'interface simple : À faire liste ce qui vous attend, et le tri des remarques du client ou la vérification d'un livrable se font un élément à la fois, à côté du document. L'interface complète montre tous les écrans et tous les onglets. Chacun passe de l'une à l'autre dans Mes réglages, Interface ; les deux lisent les mêmes données avec les mêmes droits. Dans l'interface simple, une visite guidée accueille chaque rôle et chaque écran à sa première ouverture, et le bouton « ? » explique chaque commande sans l'exécuter.",
        ),
        links(["Guide d'installation (DEPLOY.md, en anglais)", repo("docs/DEPLOY.md#install")]),
      ],
    },
    {
      id: "concepts",
      title: "Le vocabulaire de l'outil",
      blocks: [
        table(
          ["Mot", "Sens"],
          [
            "Base marché",
            "Les pièces signées sur lesquelles le chantier a été contracté (CCTP, CCAP, DPGF, plans, notes), puis modifiées par des fiches modificatives. Toute vérification s'y réfère, et on peut la relire telle qu'elle était à n'importe quelle date.",
          ],
          [
            "Lot et métier",
            "Un lot du chantier, avec son métier (ventilation et désenfumage, courants forts, courants faibles, sprinklage, tuyauterie). Un compte peut être limité à certains métiers ou lots.",
          ],
          [
            "Intervenants",
            "Votre entreprise, le bureau d'études extérieur, la maîtrise d'œuvre. Un bureau d'études ne lit que les pièces techniques de ses lots, jamais le dossier de chiffrage.",
          ],
          [
            "Rôles",
            "Responsable du projet (organise le projet), contributeur (produit, et vérifie le travail des autres), approbateur (signe approbations, dérogations et exigences) et lecteur. Qui vérifie n'a rien produit de ce qu'il vérifie, et qui approuve ne l'a pas vérifié : deux personnes suffisent pour mener un projet.",
          ],
          [
            "Exigence",
            "Une règle du marché (« vitesse d'air dans les gaines : 5 m/s au plus ») proposée avec sa source exacte, puis validée, corrigée ou rejetée par une personne.",
          ],
          [
            "Vérification",
            "Une exigence validée appliquée à un objet (une gaine, un circuit) avec des valeurs validées par une personne. Le moteur calcule, Lean prouve, et le résultat s'affiche avec son niveau d'assurance.",
          ],
          [
            "Niveau d'assurance",
            "« Calcul » ou « arithmétique prouvée formellement ». La preuve couvre l'arithmétique sur les valeurs validées, avec la formule de la règle ; ni le choix de la formule, ni les valeurs elles-mêmes.",
          ],
          [
            "Statut de validation",
            "Chaque règle et chaque fonction qui s'appuie sur le modèle est « non validée » tant qu'un praticien n'a pas enregistré sa revue. Une règle de sécurité incendie non validée ne montre que des écarts possibles, jamais un résultat qui n'en trouve aucun.",
          ],
        ),
      ],
    },
    {
      id: "documents",
      title: "Déposer des documents",
      blocks: [
        p(
          "Dans Ajouter des documents, déposez un dossier ou des fichiers. L'écran les envoie un par un, par morceaux, pour qu'un gros dossier passe sous les limites du serveur ; il calcule l'empreinte (SHA-256) de chaque fichier dans le navigateur, et le serveur la vérifie à l'arrivée. Un fichier déjà présent dans le projet est reconnu et n'est pas stocké deux fois.",
        ),
        list(
          "Chaque fichier reçoit un type proposé (clauses techniques, plan, planning, liste d'équipements, fiche technique, note...), un lot et une date : d'abord par des règles de nommage, puis par le modèle qui lit sa première page. Vous confirmez ou corrigez chaque proposition.",
          "L'outil apprend de vos confirmations sur le même serveur : les exemples confirmés aident les propositions suivantes, et les motifs de nommage tirés de vos corrections s'appliquent une fois validés par un administrateur. Aucun modèle n'est réentraîné, et rien ne quitte le serveur pour cela.",
          "Les fichiers attendent 72 heures leur confirmation. Rien n'entre dans la base marché avant qu'une personne l'ait confirmé.",
          "Un document peut être en français ou en anglais ; sa langue est détectée à l'import et peut être corrigée.",
          "Une pièce scannée qui n'est pas un plan peut être reçue sans être lue : elle est listée, marquée non lue.",
        ),
        p(
          "Pour un dossier de milliers de fichiers, le programme d'une personne peut l'envoyer par l'API (portée `upload`, désactivée par défaut) avec le client d'envoi du dépôt : il n'envoie que ce qui manque au serveur, reprend après une coupure, et les fichiers attendent toujours une personne sur l'écran d'import.",
        ),
      ],
    },
    {
      id: "comments",
      title: "Remarques du client et réponses",
      blocks: [
        steps(
          "Importez la fiche de visa du client (Excel), des PDF annotés ou des sujets BCF. L'outil compte les remarques lues face à la source et liste chaque écart.",
          "Pour chaque remarque, le modèle cherche les passages des pièces du marché sur lesquels elle s'appuie et propose une analyse sur deux axes (bien-fondé technique, situation au regard du marché) et une réponse, dans la langue de la remarque, qui cite ses passages.",
          "Vous lisez la proposition à côté de ses sources, puis l'acceptez, la corrigez ou la rejetez. Une réponse qui énoncerait un verdict est refusée à la validation, pour que vous la reformuliez.",
          "Exportez les réponses directement dans la fiche de la maîtrise d'œuvre, toutes les autres cellules laissées intactes, puis enregistrez les remarques répondues une fois le fichier envoyé.",
        ),
        list(
          "Une remarque possiblement hors marché est signalée avant d'être envoyée en reprise.",
          "Les remarques relevées à nouveau d'un indice à l'autre, les remarques récurrentes et une liste de contrôle avant envoi sont suivies.",
          "Une bibliothèque de réponses validées peut être réutilisée sur les remarques suivantes.",
          "Autour d'une remarque sur un plan PDF, le texte voisin est lu par une OCR locale sur le serveur ; rien d'autre d'un plan n'est lu.",
        ),
      ],
    },
    {
      id: "deliverables",
      title: "Les livrables du bureau d'études",
      blocks: [
        p(
          "Le registre liste les documents à produire, chacun avec son indice, son étape, qui l'a en main, son échéance et son état : à faire, en cours, validé, en retard. Le cycle d'un livrable : le bureau d'études rédige, vous vérifiez les calculs et les principes, vous approuvez, la maîtrise d'œuvre vise et commente, vous triez les remarques et répondez, et le bureau d'études reprend celles qui sont acceptées dans l'indice suivant.",
        ),
        list(
          "Les codes de visa du client sont associés une fois par projet ; les remarques de chaque retour sont triées en « réponse seule » ou « reprise ».",
          "Le registre n'approuve un indice de note de calcul qu'une fois ses vérifications le permettant : une vérification qui montre un écart ou qui est à relancer retient l'approbation.",
          "Les refus de fiches techniques sont enregistrés avec leurs causes, dans un registre en ajout seul que vous pouvez exporter.",
          "Les demandes d'agrément et les bordereaux d'envoi sont remplis à partir de lignes validées par une personne ; les questions à la maîtrise d'œuvre sont exportées, jamais envoyées par l'outil.",
        ),
      ],
    },
    {
      id: "checks",
      title: "Vérification des calculs",
      blocks: [
        steps(
          "Le modèle lit la note de calcul et relève ses valeurs, chacune avec le passage exact : un inventaire.",
          "Une personne vérifie chaque valeur face à la note et la valide.",
          "Le moteur Rust calcule en arithmétique exacte ; Lean 4 prouve la comparaison avec l'exigence validée, ou dit qu'il ne le peut pas.",
          "Le résultat affiche son niveau d'assurance et le statut de validation de la règle. Vous décidez : interroger le bureau d'études, accepter avec une justification, ou enregistrer une dérogation.",
        ),
        table(
          ["Métier", "Ce qui est recalculé"],
          [
            "Ventilation et désenfumage (sécurité incendie)",
            "Débits et équilibres, vitesses et pertes de charge, puissances et déperditions, acoustique, désenfumage par zone, degrés coupe-feu face aux fiches techniques.",
          ],
          [
            "Courants forts",
            "Bilan de puissance, choix des câbles, chute de tension, courant de court-circuit face au pouvoir de coupure, éclairage de sécurité.",
          ],
          [
            "Courants faibles (sécurité incendie)",
            "Budgets PoE et alimentations, autonomie des batteries, longueurs de liaison et boucles, détection incendie face au désenfumage.",
          ],
          [
            "Sprinklage (sécurité incendie)",
            "Surface impliquée et densité, pertes de charge, alimentation en eau et réserve, têtes et postes de contrôle.",
          ],
          [
            "Tuyauterie",
            "Vitesses et puissance transportée, pompes et pertes de charge, vases d'expansion, simultanéité et évacuation gravitaire, épaisseur d'isolant.",
          ],
        ),
        note(
          "Les tables des normes protégées (NF C 15-100, APSAD, NF EN 12845 et autres) ne sont jamais dans le code : chaque serveur importe celles que sa licence couvre. Une fiche technique est comparée de la même façon aux exigences du marché, valeur par valeur, avec sa source.",
        ),
        links(
          ["Règles ventilation et désenfumage", repo("docs/RULES-HVAC.md")],
          ["Règles courants forts", repo("docs/RULES-CFO.md")],
          ["Règles courants faibles", repo("docs/RULES-CFA.md")],
          ["Règles sprinklage", repo("docs/RULES-SPRINKLER.md")],
          ["Règles tuyauterie", repo("docs/RULES-PIPING.md")],
        ),
      ],
    },
    {
      id: "search",
      title: "Recherche et assistant",
      blocks: [
        p(
          "La recherche trouve des passages dans les documents du projet, filtrés par phase, lot, type et date d'effet ; chaque résultat ouvre sa source à la page ou à la ligne. L'assistant répond à une question sur le projet par des phrases, chacune avec ses passages ; une phrase dont la citation n'est pas retrouvée mot pour mot dans le document est retirée et comptée.",
        ),
        table(
          ["Option", "Par défaut", "Ce qu'elle fait"],
          [
            "Glossaire métier",
            "Activée",
            "Ajoute à la requête les équivalents d'une abréviation ou d'un terme du métier. Aucun appel au modèle.",
          ],
          [
            "Questions reformulées",
            "Activée",
            "Le modèle réécrit une question en quelques variantes (abréviations, synonymes, l'autre langue). La question est envoyée au fournisseur du modèle.",
          ],
          [
            "Questions par passage",
            "Désactivée",
            "Le modèle écrit, pour chaque passage, les questions auxquelles il répond ; elles servent seulement à trouver le passage, jamais à le citer. Chaque passage est envoyé au fournisseur du modèle.",
          ],
          [
            "Recherche vectorielle",
            "Désactivée",
            "Un second index calculé sur le serveur par un modèle local, fusionné avec la recherche plein texte. Il couvre le contrat, ses modifications et les normes et règlements détenus en texte, jamais le dossier de chiffrage.",
          ],
        ),
        p("Un administrateur règle chaque option dans Réglages, Réglages de la recherche."),
      ],
    },
    {
      id: "steering",
      title: "Suivi et pilotage",
      blocks: [
        list(
          "Aujourd'hui : ce qui est chez vous, chez le bureau d'études, chez la maîtrise d'œuvre, et ce qui est en retard.",
          "La vue d'ensemble d'un projet : des comptes par lot, chacun ouvrant sa liste ; des alertes sur les échéances. Des comptes seulement, jamais une note.",
          "Les interfaces entre lots, et les puissances électriques et points de contrôle rapprochés entre métiers, en écarts possibles.",
          "Les retours de visa en retard de la maîtrise d'œuvre, comptés en jours.",
          "Trois dates par équipement pour les approvisionnements longs (ni prix, ni fournisseur).",
          "La liste des réserves de la réception, importée depuis la fiche de la maîtrise d'œuvre.",
          "Des e-mails aux membres du projet quand un événement survient, sans aucun contenu des documents.",
          "L'archive d'un projet entier, et les réglages d'un projet précédent repris pour un nouveau.",
        ),
      ],
    },
    {
      id: "baseline",
      title: "Revue de la base marché et dossier de chiffrage",
      blocks: [
        p(
          "Au démarrage d'un chantier, une revue parcourt la base marché en vigueur à une date : contrôles entre pièces sans modèle, exigences proposées depuis les pièces, valeurs qui diffèrent d'une pièce à l'autre, interfaces. Les constats sont comptés par document, jamais notés, et n'atteignent les études qu'au travers d'une exigence validée par une personne. La revue est relancée après une fiche modificative.",
        ),
        p(
          "Le dossier de chiffrage à partir duquel l'offre a été établie est importé à part du marché, et lu seulement par son propriétaire, un administrateur et les membres qu'ils désignent, jamais par un bureau d'études. Il est comparé aux pièces signées, par numéro d'article pour la couverture du chiffrage, et ses hypothèses sont tenues dans un registre. Ce n'est jamais une source contractuelle et il n'est jamais cité au client. Aucun montant n'est lu, calculé, affiché ni exporté.",
        ),
      ],
    },
    {
      id: "admin",
      title: "Administrer un serveur",
      blocks: [
        table(
          ["Écran", "Ce que l'administrateur y fait"],
          [
            "Réglages du modèle",
            "Le fournisseur, sa clé (stockée chiffrée), un modèle par tâche, un plafond mensuel d'appels, un test de connexion, les appels du mois.",
          ],
          [
            "Comptes",
            "Les invitations, les rôles, les métiers qu'un compte lit, la désactivation d'un compte.",
          ],
          [
            "Serveur d'e-mails",
            "Le serveur SMTP des invitations, des codes de connexion et des e-mails d'événement.",
          ],
          [
            "Réglages des normes",
            "Si ce serveur peut détenir des normes, et si un extrait peut aller au modèle, selon la licence de l'exploitant ; enregistré dans le journal d'audit.",
          ],
          [
            "Réglages de la recherche",
            "Les options de recherche ci-dessus, et le glossaire métier.",
          ],
          [
            "Classement",
            "Les motifs de nommage proposés à partir des corrections, validés ou non ; l'accord entre propositions et confirmations, en comptes.",
          ],
          [
            "Jetons d'API",
            "L'interrupteur de l'API, celui des envois, qui peut détenir un jeton, les limites, et le journal des appels.",
          ],
          [
            "État",
            "La version et la santé de chaque partie, et le bouton de mise à jour quand une version plus récente est annoncée ; sa signature est vérifiée avant toute installation.",
          ],
        ),
        list(
          "Mises à jour : le serveur demande à ce site quelle est la dernière version, et seul l'administrateur la voit. Le serveur récupère le code dans le dépôt, vérifie sa signature, sauvegarde, puis se met à jour.",
          "Rapports de bug : chaque écran a un bouton de bug ; l'administrateur lit le rapport et choisit de l'envoyer au projet ou non.",
          "Rapport de classement : désactivé par défaut ; il ne contient que des comptes et des mots d'un vocabulaire métier public, et ne part qu'après lecture par l'administrateur.",
          "Audit : chaque décision est une ligne d'un journal chaîné par empreintes ; `pnpm audit:verify` le recalcule face à des ancres gardées hors du serveur.",
          "Sauvegarde et restauration avec `axr backup` et `axr restore`.",
        ),
        links(["Guide de l'exploitant (DEPLOY.md, en anglais)", repo("docs/DEPLOY.md")]),
      ],
    },
    {
      id: "data",
      title: "Ce qui sort du serveur",
      blocks: [
        list(
          "Vers le fournisseur du modèle choisi par l'administrateur : les extraits dont une tâche a besoin (une remarque et ses passages candidats, le début d'un fichier à classer, une question à l'assistant). Avec OpenRouter, chaque requête exige des fournisseurs qui ne conservent rien.",
          "Vers le programme d'une personne, seulement si l'API est activée : ce que lit le jeton de cette personne, puis vers le modèle qu'utilise ce programme.",
          "Vers ce site : la question « quelle est la dernière version ? », qui ne dit rien du serveur ; et, seulement après relecture par l'administrateur, un rapport de bug ou un rapport de classement.",
          "Rien d'autre : ni mesure d'audience, ni télémétrie. Les vecteurs de recherche sont calculés sur le serveur.",
        ),
      ],
    },
    {
      id: "limits",
      title: "Limites",
      blocks: [
        list(
          "Il ne certifie rien et ne remplace ni les calculs du bureau d'études ni la revue d'une personne.",
          "Aucune règle n'a encore été revue par un praticien : les résultats sont indicatifs.",
          "Le temps gagné sur un vrai chantier n'a pas été mesuré.",
          "Il ne lit pas les maquettes BIM, ni les plans au-delà du texte autour d'une remarque et des repères d'équipement ; il n'envoie rien au client.",
          "L'interface est en français et en anglais ; les documents sources en français ou en anglais.",
        ),
      ],
    },
    {
      id: "more",
      title: "Pour aller plus loin",
      blocks: [
        links(
          ["README", repo("README.md")],
          ["Guide de l'exploitant", repo("docs/DEPLOY.md")],
          ["Guide de l'API pour les modèles", repo("docs/API-GUIDE.md")],
          ["Feuille de route", repo("docs/ROADMAP.md")],
          ["État de chaque étape", repo("docs/BUILD-STATUS.md")],
          ["Mesures et leurs limites", repo("docs/MEASUREMENT-v3.md")],
          ["Versions publiées", "https://github.com/Trium-Tech-LAB/AxiomRivet/releases"],
        ),
        note("Les documents du dépôt sont en anglais."),
      ],
    },
  ],
};

export const DOCS: Record<"fr" | "en", DocsContent> = { en, fr };
