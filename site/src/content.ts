// Text of the public site, one catalog per language. `en` is the source of truth; every other
// catalog must satisfy its type, so a missing key fails `tsc`. The landing page shows the
// application's simple interface at work (src/scenes.ts), with the labels the application itself
// shows (src/i18n/*.ts of the application), and says what only the site says: how to install, how
// updates arrive and how a bug reaches the project.
//
// Like the application, the site states no verdict on any document: it says "possible gap", never
// that something passes or meets a requirement. It states no measured figure either: nothing has
// been measured on real projects yet, so every number below is a property of the code.

export const LOCALES = ["fr", "en"] as const;
export type Locale = (typeof LOCALES)[number];

/** The number of calculation kinds the rule engine runs (`ENGINE_RULES` of the application). */
export const ENGINE_RULE_COUNT = 48;

const en = {
  lang: "en",
  path: "/en/",
  meta: {
    title: "AxiomRivet: project documents, read and checked with their sources",
    description:
      "Open-source tool for building services contractors: it reads calculation notes, datasheets and client comments, sets them against the signed contract and shows possible gaps, each with its source. You decide.",
  },
  skip: "Skip to content",
  nav: {
    label: "Pages",
    docs: "Documentation",
    api: "API",
    home: "Home",
    source: "Source code",
    github: "GitHub",
    install: "Install",
    language: "Français",
    languageLabel: "Lire cette page en français",
  },
  hero: {
    badge: "Research preview",
    title: "Every requirement, its source",
    intro:
      "Open-source tool that reads your project documents and sets them against the signed contract. It proposes, with the passage that backs it. You decide, on your own server.",
    install: "Install it on your server",
    source: "See the code",
    fine: "Free · Apache-2.0 ·",
    guide: "Installation guide",
    sceneLabel:
      "The simple interface at work: from the To do screen, a client remark opens beside the contract; the tool proposes both assessments, a reply and the cited passage, and a person validates.",
  },
  // The application's own labels, as its simple interface shows them, for the scenes.
  app: {
    preview: "Research preview",
    previewDetail:
      "Results are indicative and every line is decided by a person. Not measured on real projects yet.",
    project: "Demonstration: Résidence des Tilleuls, HVAC (fictional)",
    today: "To do",
    documents: "Documents",
    assistant: "Assistant",
    add: "Add documents",
    count: "20 things to do",
    drafting: "Draft 2 documents",
    draftingDetail: "Ventilation drawing, 1st floor",
    late: "1 late",
    seeList: "See the list",
    sort: "Sort 17 client remarks",
    sortDetail:
      "One at a time: what the client wrote, what the contract says and a reply to check.",
    start: "Start",
    remarkKind: "A client remark to sort",
    remark: "Specify the leakage class of the ductwork.",
    position: "1 of 17",
    nextPosition: "2 of 17",
    source: "review.xlsx · Review, cell C4",
    document: "cctp-hvac.pdf",
    find: "Search",
    zoom: "100%",
    proposed: "Proposed by the tool",
    indicative: "Not validated: indicative result",
    merit: "Technical merit",
    meritHelp: "Is the client's request justified on technical grounds?",
    meritOptions: ["Justified", "Partially justified", "Unjustified", "Undetermined"],
    contract: "Contract status",
    contractHelp: "Does the contract signed cover the request, or does it ask for more?",
    contractOptions: [
      "In the contract",
      "Possibly outside the contract",
      "Open to interpretation",
      "Undetermined",
    ],
    reply: "Reply",
    replyText: "The leakage class is set by article 3.2 of the technical clauses: class C.",
    citations: "Cited passages",
    passageWhere: "CCTP · cctp-hvac.pdf · 3 Ventilation › 3.2 Ductwork · page 2",
    passage: "Ductwork systems are of leakage class C.",
    validateHint: "Validate keeps both assessments and the reply as shown, with your corrections.",
    validate: "Validate",
    reject: "Reject",
    report: "Report a problem",
    recorded: "Recorded. Here is the next one.",
    pageLines: ["3 Ventilation", "3.1 Principles", "3.2 Ductwork", "3.3 Terminal units"],
  },
  guarantees: {
    title: "Nothing goes out without you",
    intro:
      "Guarantees written into the code, not promises. The time it saves has not been measured on real projects yet.",
    items: [
      {
        figure: "Word for word",
        label: "every cited passage",
        text: "A quotation the server cannot find as written in the document is rejected, never shown as valid.",
      },
      {
        figure: "0",
        label: "lines validated for you",
        text: "The model proposes. Only a person's click validates, and the model has no tool, no database and no network.",
      },
      {
        figure: "2 people",
        label: "to approve an index",
        text: "The person who prepares a revision or a document index is not the one who approves it.",
      },
      {
        figure: String(ENGINE_RULE_COUNT),
        label: "kinds of calculation",
        text: "Redone by a program that guesses nothing, on values a person confirmed. Indicative until a practitioner reviews the rule.",
      },
    ],
    more: "How it is guaranteed",
  },
  roles: {
    title: "One screen per role",
    intro: "Three roles and a reader. Each sees its tasks first, and still decides every line.",
    lead: {
      name: "Project lead",
      title: "Organise the project",
      text: [
        "Invite your colleagues and the design offices, each with its role and its work packages.",
        "A design office reads only the technical documents of its own packages.",
      ],
      scene: {
        label:
          "The project lead invites a design office on the ventilation package; the invitation appears in the team list.",
        heading: "Invite your team",
        email: "fluids@design-office.example",
        roleLabel: "Role",
        roles: ["Contributor", "Approver", "Reader", "Design office"],
        package: "Package: HVAC",
        invite: "Invite",
        member: "Fluids design office",
        sent: "Invitation sent",
      },
    },
    contributor: {
      name: "Contributor",
      title: "Check a calculation note",
      text: [
        "The model reads the values of the note and shows where it read them. You confirm them, line by line.",
        "Then the rule engine redoes the calculation and shows a possible gap against the contract's limit.",
      ],
      scene: {
        label:
          "A contributor confirms the values read in a calculation note; the engine redoes the air velocity and shows a possible gap.",
        heading: "Ventilation calculation note · index A",
        read: "Values read in the note, duct G3",
        flow: "Air flow",
        flowValue: "2,000 m³/h",
        section: "Section",
        sectionValue: "0.18 m²",
        confirm: "Confirm",
        confirmed: "Confirmed by you",
        computed: "Redone by the engine",
        result: "3.09 m/s",
        limit: "Contract limit: 3 m/s at most",
        gap: "Possible gap",
        indicative: "Not validated: indicative result",
      },
    },
    approver: {
      name: "Approver",
      title: "Approve, with four eyes",
      text: [
        "What one person prepared, another approves or returns. Nobody approves their own work.",
        "Every decision is recorded: who, when and why.",
      ],
      scene: {
        label:
          "An approver approves a document index that a colleague prepared; it is marked ready to send.",
        heading: "To approve",
        item: "Ventilation calculation note · index B",
        by: "Checked by Camille",
        approve: "Approve",
        returnIt: "Return",
        done: "Approved · ready to send to the project manager",
      },
    },
    office: {
      name: "Design office",
      title: "Deposit, read on arrival",
      text: [
        "Each index a design office deposits is read by the server as it arrives, without a click.",
        "The office reads the possible gaps found on its own index, labelled not validated. It sends nothing to the project manager itself.",
      ],
      scene: {
        label:
          "A design office deposits a new index; the server reads it on arrival and lists three possible gaps, not validated.",
        heading: "Smoke control note · index C",
        deposit: "Deposit the index",
        reading: "Reading on arrival…",
        found: "3 possible gaps found on arrival",
        items: [
          "Make-up air velocity above the stated limit",
          "Damper fire rating missing from the datasheet",
          "A value without its unit, page 4",
        ],
        indicative: "Not validated: indicative result",
      },
    },
  },
  trail: {
    title: "Everything stays written",
    items: [
      {
        title: "Two separate opinions",
        text: "Technical merit and contract status, for every remark. Never merged into one field.",
      },
      {
        title: "Nothing overwritten",
        text: "Each assessment and each reply is a new line. The earlier ones stay readable.",
      },
      {
        title: "A chained audit trail",
        text: "Every decision is chained to the previous one, and the chain can be checked at any time.",
      },
      {
        title: "What the team validated",
        text: "Beside each answer of the assistant, what people of the project already validated.",
      },
    ],
    more: "Read how it works",
  },
  trades: {
    title: "Five trades, one method",
    intro: "Examples of calculations the engine redoes, on an invented project.",
    items: [
      {
        art: "duct",
        tone: "sky",
        category: "Ventilation · smoke control",
        title: "Air velocity in a duct",
        text: "Flow and section read in the note, velocity redone, set against the contract's limit.",
      },
      {
        art: "tray",
        tone: "amber",
        category: "Electrical power",
        title: "Cumulated voltage drop",
        text: "From the origin, cable by cable, to the furthest point.",
      },
      {
        art: "detector",
        tone: "violet",
        category: "Low-current systems",
        title: "Battery autonomy",
        text: "What the devices draw, set against the stated capacity.",
      },
      {
        art: "sprinkler",
        tone: "rose",
        category: "Sprinkler systems",
        title: "Demand of the heads in operation",
        text: "A fire safety rule: it only shows possible gaps, never a safety opinion.",
      },
      {
        art: "valve",
        tone: "teal",
        category: "Plumbing and piping",
        title: "Pressure drop of a valve",
        text: "Computed from its Kv, set against the available pressure.",
      },
    ],
    fire: "In fire safety, the tool only flags possible gaps, never a safety opinion.",
  },
  video: {
    title: "The tool in under three minutes",
    intro: "The presentation video, in French, with subtitles on screen.",
    label: "Video presentation of AxiomRivet",
    unsupported: "Your browser cannot play this video.",
  },
  changes: {
    title: "New since 1.10",
    intro: "What the releases of the last weeks brought.",
    all: "All release notes",
    items: [
      {
        title: "A simple interface.",
        text: "Tasks first, usable without training, beside the complete one.",
      },
      {
        title: "Guided tours.",
        text: "A welcome per role and a “?” button that explains every control.",
      },
      {
        title: "Three roles and a reader.",
        text: "In place of seven profiles, with the four-eyes rule.",
      },
      {
        title: "Remarks sorted one at a time.",
        text: "And the response sheet exported, from the simple interface.",
      },
      {
        title: "Design office documents read on arrival.",
        text: "With the passages of the contract that deal with the same subject.",
      },
      {
        title: "Updates in one button.",
        text: "For the server's administrator only, signature checked first.",
      },
    ],
  },
  server: {
    title: "On your server, under your control",
    intro:
      "AxiomRivet is not an online service. Each company installs it on a server it controls: your documents stay there, and only go to the model provider you choose.",
    columns: [
      {
        title: "Install",
        steps: [
          "A Linux server with Docker 28 or later, 4 GB of memory and 30 GB of disk.",
          "One command clones the code and installs everything, from pinned versions.",
          "The first account created becomes the server's administrator.",
        ],
      },
      {
        title: "Update",
        steps: [
          "Your server asks this site which version is the latest. The question carries nothing about you.",
          "The administrator, and only them, presses “Update”. The press is recorded.",
          "The server checks the version's signature, makes a backup, then updates and checks itself.",
        ],
      },
      {
        title: "Report a bug",
        steps: [
          "A member reports the bug from the screen where it happened.",
          "The server's administrator reads it, and chooses to send it or not.",
          "Only the version, the screen, the action and the reviewed comment leave. Never a document.",
        ],
      },
    ],
    trust:
      "This site never sends code to your server: your server fetches it, and refuses a version that is not signed by the project.",
    guide: "Read the installation guide",
  },
  faq: {
    title: "Straight answers",
    items: [
      {
        q: "Does it certify my documents?",
        a: "No. It flags possible gaps and proposes replies, each with its source. A person decides every line, and nothing is aggregated into an opinion on a document or a project.",
      },
      {
        q: "Can it make mistakes?",
        a: "Yes. The model can misread. That is why every cited passage is searched word for word, values are confirmed by a person before any calculation, and a rule no practitioner has reviewed gives indicative results only.",
      },
      {
        q: "Where do my documents go?",
        a: "They stay on your server. They only go to the model provider your administrator configured. This site receives nothing from them.",
      },
      {
        q: "Which AI model does it use?",
        a: "The one your administrator sets: Anthropic's API, or any OpenAI-compatible one, such as OpenRouter or a model on your own network with Ollama, vLLM or LM Studio. A monthly cap, if set, bounds the calls.",
      },
      {
        q: "What does it cost?",
        a: "The software is free, under the Apache-2.0 licence. You pay for your server and for the model provider's calls.",
      },
      {
        q: "And fire safety?",
        a: "A fire safety rule that no practitioner has validated only shows possible gaps, never a result saying it found none.",
      },
      {
        q: "Does the design office see everything?",
        a: "No. It reads only the technical documents of its packages, and sends nothing to the project manager itself: everything goes through you.",
      },
      {
        q: "Does it work on a phone?",
        a: "Yes. The simple interface fits a phone, with a bar of shortcuts at the bottom of the screen.",
      },
      {
        q: "How do I report a bug?",
        a: "With the bug button on every screen: your administrator reads the report and chooses to send it. You can also open an issue on GitHub, without any client content.",
      },
    ],
  },
  cta: {
    title: "Give it its first project",
    action: "Install it on your server",
  },
  about: {
    title: "An open project, in research preview",
    text: "AxiomRivet is free software for building services contractors and their design offices. It certifies nothing, its rules are still to be reviewed by practitioners, and it has not been measured on real projects yet.",
    docs: "Read the documentation",
    issue: "Open an issue",
  },
  footer: {
    licence: "Apache-2.0 licence",
    source: "Source code on GitHub",
    security: "Report a security issue",
    privacy:
      "This site sets no cookie and uses no analytics. A bug report sent by a server is kept twelve months.",
  },
};

export type Content = typeof en;

const fr: Content = {
  lang: "fr",
  path: "/",
  meta: {
    title: "AxiomRivet : les documents du chantier, relus et vérifiés avec leurs sources",
    description:
      "Logiciel libre pour les entreprises du génie climatique et leurs bureaux d'études : il relit notes de calcul, fiches techniques et remarques du client, les compare au marché signé et montre les écarts possibles, chacun avec sa source. Vous décidez.",
  },
  skip: "Aller au contenu",
  nav: {
    label: "Pages",
    docs: "Documentation",
    api: "API",
    home: "Accueil",
    source: "Code source",
    github: "GitHub",
    install: "Installer",
    language: "English",
    languageLabel: "Read this page in English",
  },
  hero: {
    badge: "Préversion de recherche",
    title: "Chaque exigence, sa source",
    intro:
      "Logiciel libre qui relit les documents de vos chantiers et les compare au marché signé. Il propose, avec le passage qui l'appuie. Vous décidez, sur votre propre serveur.",
    install: "L'installer sur votre serveur",
    source: "Voir le code",
    fine: "Gratuit · Apache-2.0 ·",
    guide: "Guide d'installation",
    sceneLabel:
      "L'interface simple au travail : depuis l'écran À faire, une remarque du client s'ouvre à côté du marché ; l'outil propose les deux avis, une réponse et le passage cité, et une personne valide.",
  },
  app: {
    preview: "Préversion de recherche",
    previewDetail:
      "Résultats indicatifs, chaque ligne est décidée par une personne. Pas encore mesuré sur des chantiers réels.",
    project: "Démonstration : Résidence des Tilleuls, CVC (fictif)",
    today: "À faire",
    documents: "Documents",
    assistant: "Assistant",
    add: "Ajouter des documents",
    count: "20 choses à faire",
    drafting: "Rédiger 2 documents",
    draftingDetail: "Plan de ventilation R+1",
    late: "1 en retard",
    seeList: "Voir la liste",
    sort: "Trier 17 remarques du client",
    sortDetail:
      "Une à la fois : ce que le client écrit, ce que dit le marché et une réponse à vérifier.",
    start: "Commencer",
    remarkKind: "Une remarque du client à trier",
    remark: "Préciser la classe d'étanchéité des gaines.",
    position: "1 sur 17",
    nextPosition: "2 sur 17",
    source: "visa.xlsx · Visa, cellule C4",
    document: "cctp-cvc.pdf",
    find: "Rechercher",
    zoom: "100 %",
    proposed: "Proposé par l'outil",
    indicative: "Non validé : résultat indicatif",
    merit: "Bien-fondé technique",
    meritHelp: "La demande du client est-elle justifiée techniquement ?",
    meritOptions: ["Fondée", "Partiellement fondée", "Non fondée", "Indéterminé"],
    contract: "Statut contractuel",
    contractHelp: "Le marché signé prévoit-il la demande, ou en demande-t-elle plus ?",
    contractOptions: [
      "Dans le marché",
      "Possiblement hors marché",
      "Sujette à interprétation",
      "Indéterminé",
    ],
    reply: "Réponse",
    replyText:
      "La classe d'étanchéité est fixée à l'article 3.2 des clauses techniques : classe C.",
    citations: "Passages cités",
    passageWhere: "CCTP · cctp-cvc.pdf · 3 Ventilation › 3.2 Réseaux aérauliques · page 2",
    passage: "Les réseaux de gaines sont de classe d'étanchéité C.",
    validateHint:
      "Valider garde les deux avis et la réponse tels qu'affichés, avec vos corrections.",
    validate: "Valider",
    reject: "Rejeter",
    report: "Signaler un problème",
    recorded: "Enregistré. Voici le suivant.",
    pageLines: [
      "3 Ventilation",
      "3.1 Principes",
      "3.2 Réseaux aérauliques",
      "3.3 Bouches et grilles",
    ],
  },
  guarantees: {
    title: "Rien ne part sans vous",
    intro:
      "Des garanties écrites dans le code, pas des promesses. Le temps gagné, lui, n'a pas encore été mesuré sur de vrais chantiers.",
    items: [
      {
        figure: "Mot pour mot",
        label: "chaque passage cité",
        text: "Une citation que le serveur ne retrouve pas telle quelle dans le document est rejetée, jamais affichée comme valable.",
      },
      {
        figure: "0",
        label: "ligne validée à votre place",
        text: "Le modèle propose. Seul le clic d'une personne valide, et le modèle n'a ni outil, ni base de données, ni réseau.",
      },
      {
        figure: "2 personnes",
        label: "pour approuver un indice",
        text: "La personne qui prépare une révision ou un indice n'est pas celle qui l'approuve.",
      },
      {
        figure: String(ENGINE_RULE_COUNT),
        label: "types de calcul",
        text: "Refaits par un programme qui ne devine rien, sur des valeurs confirmées par une personne. Indicatifs tant qu'un praticien n'a pas relu la règle.",
      },
    ],
    more: "Comment c'est garanti",
  },
  roles: {
    title: "Chacun son écran",
    intro:
      "Trois rôles et un lecteur. Chacun voit d'abord ses tâches, et décide toujours de chaque ligne.",
    lead: {
      name: "Responsable du projet",
      title: "Organiser le chantier",
      text: [
        "Invitez vos collègues et les bureaux d'études, chacun avec son rôle et ses lots.",
        "Un bureau d'études ne lit que les pièces techniques de ses propres lots.",
      ],
      scene: {
        label:
          "Le responsable du projet invite un bureau d'études sur le lot ventilation ; l'invitation apparaît dans l'équipe.",
        heading: "Invitez votre équipe",
        email: "fluides@bureau-etudes.example",
        roleLabel: "Rôle",
        roles: ["Contributeur", "Approbateur", "Lecteur", "Bureau d'études"],
        package: "Lot : CVC",
        invite: "Inviter",
        member: "BE Fluides",
        sent: "Invitation envoyée",
      },
    },
    contributor: {
      name: "Contributeur",
      title: "Vérifier une note de calcul",
      text: [
        "Le modèle lit les valeurs de la note et montre où il les a lues. Vous les confirmez, ligne par ligne.",
        "Puis le moteur de règles refait le calcul et montre un écart possible face à la limite du marché.",
      ],
      scene: {
        label:
          "Un contributeur confirme les valeurs lues dans une note de calcul ; le moteur refait la vitesse d'air et montre un écart possible.",
        heading: "Note de calcul ventilation · indice A",
        read: "Valeurs lues dans la note, gaine G3",
        flow: "Débit d'air",
        flowValue: "2 000 m³/h",
        section: "Section",
        sectionValue: "0,18 m²",
        confirm: "Confirmer",
        confirmed: "Confirmé par vous",
        computed: "Refait par le moteur",
        result: "3,09 m/s",
        limit: "Limite du marché : 3 m/s au plus",
        gap: "Écart possible",
        indicative: "Non validé : résultat indicatif",
      },
    },
    approver: {
      name: "Approbateur",
      title: "Approuver, à quatre yeux",
      text: [
        "Ce qu'une personne a préparé, une autre l'approuve ou le renvoie. Personne n'approuve son propre travail.",
        "Chaque décision est tracée : qui, quand et pourquoi.",
      ],
      scene: {
        label:
          "Un approbateur approuve un indice préparé par une collègue ; il est marqué prêt à envoyer.",
        heading: "À approuver",
        item: "Note de calcul ventilation · indice B",
        by: "Vérifiée par Camille",
        approve: "Approuver",
        returnIt: "Renvoyer",
        done: "Approuvé · prêt à envoyer à la maîtrise d'œuvre",
      },
    },
    office: {
      name: "Bureau d'études",
      title: "Déposer, lu à l'arrivée",
      text: [
        "Chaque indice qu'un bureau d'études dépose est lu par le serveur dès son arrivée, sans un clic.",
        "Le bureau lit lui-même les écarts possibles trouvés sur son indice, marqués non validés. Il n'envoie rien lui-même à la maîtrise d'œuvre.",
      ],
      scene: {
        label:
          "Un bureau d'études dépose un nouvel indice ; le serveur le lit à l'arrivée et liste trois écarts possibles, non validés.",
        heading: "Note de désenfumage · indice C",
        deposit: "Déposer l'indice",
        reading: "Lecture à l'arrivée…",
        found: "3 écarts possibles trouvés à l'arrivée",
        items: [
          "Vitesse de l'air neuf au-dessus de la limite indiquée",
          "Degré coupe-feu du clapet absent de la fiche technique",
          "Une valeur sans son unité, page 4",
        ],
        indicative: "Non validé : résultat indicatif",
      },
    },
  },
  trail: {
    title: "Tout reste écrit",
    items: [
      {
        title: "Deux avis séparés",
        text: "Le bien-fondé technique et le statut contractuel, pour chaque remarque. Jamais mélangés.",
      },
      {
        title: "Rien n'est écrasé",
        text: "Chaque avis et chaque réponse est une nouvelle ligne. Les précédents restent lisibles.",
      },
      {
        title: "Un journal d'audit chaîné",
        text: "Chaque décision est liée à la précédente, et la chaîne se vérifie à tout moment.",
      },
      {
        title: "Ce que l'équipe a validé",
        text: "À côté de chaque réponse de l'assistant, ce que les personnes du projet ont déjà validé.",
      },
    ],
    more: "Lire comment ça marche",
  },
  trades: {
    title: "Cinq métiers, une méthode",
    intro: "Des exemples de calculs que le moteur refait, sur un projet inventé.",
    items: [
      {
        art: "duct",
        tone: "sky",
        category: "Ventilation · désenfumage",
        title: "Vitesse de l'air dans une gaine",
        text: "Débit et section lus dans la note, vitesse refaite, comparée à la limite du marché.",
      },
      {
        art: "tray",
        tone: "amber",
        category: "Électricité",
        title: "Chute de tension cumulée",
        text: "Depuis l'origine, câble par câble, jusqu'au point le plus éloigné.",
      },
      {
        art: "detector",
        tone: "violet",
        category: "Courants faibles",
        title: "Autonomie des batteries",
        text: "Ce que consomment les équipements, comparé à la capacité annoncée.",
      },
      {
        art: "sprinkler",
        tone: "rose",
        category: "Sprinklage",
        title: "Débit des têtes en fonctionnement",
        text: "Une règle de sécurité incendie : elle ne montre que des écarts possibles, jamais un avis de sécurité.",
      },
      {
        art: "valve",
        tone: "teal",
        category: "Plomberie et tuyauterie",
        title: "Perte de charge d'une vanne",
        text: "Calculée depuis son Kv, comparée à la pression disponible.",
      },
    ],
    fire: "En sécurité incendie, l'outil signale seulement des écarts possibles, jamais un avis de sécurité.",
  },
  video: {
    title: "L'outil en moins de trois minutes",
    intro: "La vidéo de présentation, en français, sous-titrée à l'écran.",
    label: "Vidéo de présentation d'AxiomRivet",
    unsupported: "Votre navigateur ne peut pas lire cette vidéo.",
  },
  changes: {
    title: "Nouveau depuis la 1.10",
    intro: "Ce que les versions des dernières semaines ont apporté.",
    all: "Toutes les notes de version",
    items: [
      {
        title: "Une interface simple.",
        text: "Les tâches d'abord, utilisable sans formation, à côté de l'interface complète.",
      },
      {
        title: "Des visites guidées.",
        text: "Un accueil par rôle et un bouton « ? » qui explique chaque commande.",
      },
      {
        title: "Trois rôles et un lecteur.",
        text: "À la place de sept profils, avec la règle des quatre yeux.",
      },
      {
        title: "Les remarques triées une à une.",
        text: "Et la feuille de réponse exportée, depuis l'interface simple.",
      },
      {
        title: "Les documents du BE lus à l'arrivée.",
        text: "Avec les passages du marché qui traitent du même sujet.",
      },
      {
        title: "Les mises à jour en un bouton.",
        text: "Pour l'administrateur du serveur seul, signature vérifiée d'abord.",
      },
    ],
  },
  server: {
    title: "Sur votre serveur, sous votre contrôle",
    intro:
      "AxiomRivet n'est pas un service en ligne. Chaque entreprise l'installe sur un serveur qu'elle contrôle : vos documents y restent, et ne partent que vers le fournisseur de modèle que vous choisissez.",
    columns: [
      {
        title: "Installer",
        steps: [
          "Un serveur Linux avec Docker 28 ou plus récent, 4 Go de mémoire et 30 Go de disque.",
          "Une commande récupère le code et installe tout, à partir de versions figées.",
          "Le premier compte créé devient l'administrateur du serveur.",
        ],
      },
      {
        title: "Mettre à jour",
        steps: [
          "Votre serveur demande à ce site quelle est la dernière version. La question ne dit rien de vous.",
          "L'administrateur, et lui seul, appuie sur « Mettre à jour ». L'appui est tracé.",
          "Le serveur vérifie la signature de la version, fait une sauvegarde, puis se met à jour et se contrôle.",
        ],
      },
      {
        title: "Signaler un bug",
        steps: [
          "Un membre signale le bug depuis l'écran où il s'est produit.",
          "L'administrateur du serveur le relit, et choisit de l'envoyer ou non.",
          "Ne partent que la version, l'écran, l'action et le commentaire relu. Jamais un document.",
        ],
      },
    ],
    trust:
      "Ce site n'envoie jamais de code à votre serveur : c'est votre serveur qui va le chercher, et il refuse une version que le projet n'a pas signée.",
    guide: "Lire le guide d'installation",
  },
  faq: {
    title: "Réponses franches",
    items: [
      {
        q: "Est-ce qu'il certifie mes documents ?",
        a: "Non. Il signale des écarts possibles et propose des réponses, chacune avec sa source. Une personne décide de chaque ligne, et rien n'est résumé en un avis sur un document ou un projet.",
      },
      {
        q: "Peut-il se tromper ?",
        a: "Oui. Le modèle peut mal lire. C'est pourquoi chaque passage cité est recherché mot pour mot, les valeurs sont confirmées par une personne avant tout calcul, et une règle qu'aucun praticien n'a relue ne donne que des résultats indicatifs.",
      },
      {
        q: "Où vont mes documents ?",
        a: "Ils restent sur votre serveur. Ils ne partent que vers le fournisseur de modèle que votre administrateur a choisi. Ce site n'en reçoit rien.",
      },
      {
        q: "Quel modèle d'IA utilise-t-il ?",
        a: "Celui que votre administrateur règle : l'API d'Anthropic, ou toute API compatible OpenAI, comme OpenRouter ou un modèle sur votre propre réseau avec Ollama, vLLM ou LM Studio. Un plafond mensuel, s'il est réglé, borne les appels.",
      },
      {
        q: "Combien ça coûte ?",
        a: "Le logiciel est gratuit, sous licence Apache-2.0. Vous payez votre serveur et les appels au fournisseur de modèle.",
      },
      {
        q: "Et la sécurité incendie ?",
        a: "Une règle de sécurité incendie qu'aucun praticien n'a validée ne montre que des écarts possibles, jamais un résultat disant qu'elle n'en a trouvé aucun.",
      },
      {
        q: "Le bureau d'études voit-il tout ?",
        a: "Non. Il ne lit que les pièces techniques de ses lots, et n'envoie rien lui-même à la maîtrise d'œuvre : tout passe par vous.",
      },
      {
        q: "Ça marche sur téléphone ?",
        a: "Oui. L'interface simple s'adapte au téléphone, avec une barre de raccourcis en bas de l'écran.",
      },
      {
        q: "Comment signaler un bug ?",
        a: "Avec le bouton bug de chaque écran : votre administrateur relit le rapport et choisit de l'envoyer. Vous pouvez aussi ouvrir un ticket sur GitHub, sans aucun contenu client.",
      },
    ],
  },
  cta: {
    title: "Confiez-lui votre premier chantier",
    action: "L'installer sur votre serveur",
  },
  about: {
    title: "Un projet ouvert, en préversion de recherche",
    text: "AxiomRivet est un logiciel libre pour les entreprises du génie climatique et leurs bureaux d'études. Il ne certifie rien, ses règles restent à relire par des praticiens, et il n'a pas encore été mesuré sur de vrais chantiers.",
    docs: "Lire la documentation",
    issue: "Ouvrir un ticket",
  },
  footer: {
    licence: "Licence Apache-2.0",
    source: "Code source sur GitHub",
    security: "Signaler une faille de sécurité",
    privacy:
      "Ce site ne pose aucun cookie et ne mesure pas l'audience. Un rapport de bug envoyé par un serveur est gardé douze mois.",
  },
};

export const CONTENT: Record<Locale, Content> = { en, fr };
