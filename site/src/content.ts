// Text of the public site, one catalog per language. `en` is the source of truth; every other
// catalog must satisfy its type, so a missing key fails `tsc`. The story is the one of the
// application's own simple page ("/", src/i18n/*.ts `home.simple`), plus what only the site says:
// how to install, how updates arrive and how a bug reaches the project.
//
// Like the application, the site states no verdict on any document: it says "possible gap", never
// that something passes or meets a requirement.

export const LOCALES = ["fr", "en"] as const;
export type Locale = (typeof LOCALES)[number];

const en = {
  lang: "en",
  path: "/en/",
  meta: {
    title: "AxiomRivet: project documents, read and checked with their sources",
    description:
      "Open-source tool for building services contractors: it reads calculation notes, datasheets and client comments, sets them against the signed contract and shows possible gaps, each with its source. You decide.",
  },
  skip: "Skip to content",
  preview: "Research preview: results are indicative, every line is decided by a person.",
  nav: {
    label: "Sections",
    how: "How it works",
    examples: "Examples",
    install: "Install",
    updates: "Updates",
    bugs: "Report a bug",
    docs: "Documentation",
    api: "API",
    home: "Home",
    source: "Source code",
    language: "Français",
    languageLabel: "Lire cette page en français",
  },
  hero: {
    motto: "Every requirement, its source.",
    title: "Your project documents, read and checked with their sources",
    intro:
      "AxiomRivet reads the documents of your projects and sets them against the signed contract. It shows you the possible gaps, each with its source. You always decide.",
    install: "Install it on your server",
    source: "See the source code",
    licence: "Open source, Apache-2.0 licence. Runs on your own server.",
  },
  proof: [
    "Open source, Apache-2.0",
    "Installed on your own server",
    "Every passage quoted word for word",
    "Calculations redone by a program",
  ],
  product: {
    title: "The tool, on a demonstration project",
    intro: "Screens of the application with the invented project it ships with.",
    today: {
      alt: "The Today screen: what is with you, with the design office, with the project manager, and what is late.",
      caption: "Today: what is waiting, and for whom.",
    },
    comments: {
      alt: "The comments screen: a client comment, the contract passage it relies on, and the proposed reply to approve or reject.",
      caption: "A client comment, the passage it relies on, the reply to approve.",
    },
  },
  video: {
    title: "The tool in three minutes",
    label: "Video presentation of AxiomRivet",
    note: "Video in French, with French subtitles on screen. The text of this page covers the same ground.",
    unsupported: "Your browser cannot play this video.",
  },
  problem: {
    title: "The problem: piles of documents, all checked by hand",
    items: [
      {
        title: "Documents pile up",
        text: "Contract documents, calculation notes, datasheets, drawings, client comments.",
      },
      {
        title: "Calculations redone by hand",
        text: "Checking a calculation note often means redoing every calculation.",
      },
      {
        title: "The right clause to find",
        text: "Replying to a client comment means finding the passage of the contract documents it relies on.",
      },
      {
        title: "Tracking sheets to keep up to date",
        text: "Who holds what, between you, the design office and the project manager.",
      },
      {
        title: "Rework on site",
        text: "A gap that slips through the review is paid for later, on site.",
      },
    ],
  },
  solution: {
    title: "What AxiomRivet does",
    items: [
      "It finds each requirement of the contract, with its source.",
      "It redoes the calculations and flags the possible gaps.",
      "It prepares the replies to comments and keeps the follow-up up to date.",
    ],
    decide: "And you always decide.",
  },
  how: {
    title: "How it works, in three steps",
    upload: {
      title: "You add your documents",
      text: "Contract documents, calculation notes, datasheets, client comments.",
    },
    read: {
      title: "The tool reads and redoes the calculations",
      ai: "An artificial intelligence reads them, picks out the requirements and the values, and quotes the exact passage.",
      program:
        "A program that guesses nothing redoes the calculations, and they are cross-checked automatically.",
    },
    decide: {
      title: "You review and decide",
      text: "Approve, correct or reject. Nothing goes out without you.",
    },
    safeguard:
      "The artificial intelligence can be wrong: each passage it quotes is looked up word for word in the document, and you review every line.",
  },
  examples: {
    title: "Three examples",
    fictional: "On an invented project",
    note: {
      title: "A calculation note from the design office",
      requirement: "The contract documents",
      requirementText: "Air velocity in the main ducts: 3 m/s at most",
      values: "The note, duct G3",
      valuesText: "2,000 m³/h · cross-section 0.18 m²",
      result: "Calculation redone",
      resultText: "3.09 m/s",
      gap: "Above the limit: possible gap",
      decide: "You decide: ask the design office, or accept it with a justification.",
    },
    comment: {
      title: "A comment from the client",
      propose:
        "The tool proposes a reply, and shows the passage of the contract documents it relies on.",
      remark: "The comment",
      remarkText: "“State the airtightness class of the ducts.”",
      reply: "Proposed reply",
      replyText: "The airtightness class is set in article 3.2 of the technical clauses.",
      passage: "Quoted passage, article 3.2",
      passageText: "“The duct networks are of airtightness class C.”",
      decide: "You approve it, correct it or reject it.",
    },
    daily: {
      title: "The day-to-day follow-up",
      text: "One screen shows what is with you, with the design office or with the project manager, and what is late.",
      us: "With you",
      office: "With the design office",
      manager: "With the project manager",
      late: "Late",
    },
  },
  trades: {
    title: "The trades covered",
    items: [
      "Ventilation, heating and smoke control",
      "Electrical power",
      "Low-current systems",
      "Sprinkler systems",
      "Plumbing and piping",
    ],
    fire: "In fire safety, the tool only flags possible gaps, never a safety opinion.",
  },
  install: {
    title: "Install it on your server",
    intro:
      "AxiomRivet is not an online service. Each company installs it on a server it controls: your documents stay there, and only go to the language model provider you choose.",
    steps: [
      "A Linux server with Docker, 4 GB of memory and 30 GB of disk.",
      "One command clones the code and installs everything, from pinned versions.",
      "The first account created becomes the server's administrator.",
    ],
    guide: "Read the installation guide",
  },
  updates: {
    title: "Updates: one button, for the administrator only",
    intro:
      "When a new version is published, the tool shows it to the server's administrator, and only to them. Nothing is installed until they press the button.",
    steps: [
      "Your server asks this site which version is the latest. The question carries no name, no account and nothing of your documents.",
      "The administrator presses “Update”. The press is recorded in the audit trail.",
      "The server checks the version's signature against the key it was installed with, makes a backup, then updates and checks itself. If the build fails, nothing has changed; if a later check fails, the backup brings the previous state back.",
    ],
    trust:
      "This site never sends code to your server: your server fetches it, and refuses a version that is not signed by the project.",
  },
  bugs: {
    title: "Report a bug",
    intro: "Each screen of the tool has a bug button. The report first stays on your server.",
    steps: [
      "A member reports the bug from the screen where it happened.",
      "The server's administrator reads it, and chooses to send it to the project or not.",
      "Only the version, the screen, the action and the reviewed comment are sent. Never a document, a project name or a passage of a contract.",
    ],
    retention: "Reports received are kept for twelve months, then deleted.",
    github: "You can also open an issue on GitHub, without any client content.",
    githubLink: "Open an issue",
  },
  limits: {
    title: "In all honesty: a preview, not a certification",
    items: [
      {
        title: "It certifies nothing",
        text: "It flags possible gaps. You keep the last word.",
      },
      {
        title: "Rules still to be reviewed",
        text: "Until a practitioner has reviewed them, the results are indicative.",
      },
      {
        title: "Not measured yet",
        text: "The time it saves has not been measured on real projects yet.",
      },
    ],
  },
  cta: {
    title: "Every requirement, its source. Every decision, yours.",
    action: "Install it on your server",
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
    title: "AxiomRivet : les documents du chantier, relus et vérifiés avec leurs sources",
    description:
      "Outil libre pour les entreprises du génie climatique et de l'électricité : il relit notes de calcul, fiches techniques et remarques du client, les compare au marché signé et montre les écarts possibles, chacun avec sa source. Vous décidez.",
  },
  skip: "Aller au contenu",
  preview:
    "Préversion de recherche : résultats indicatifs, chaque ligne est décidée par une personne.",
  nav: {
    label: "Sections",
    how: "Comment ça marche",
    examples: "Exemples",
    install: "Installer",
    updates: "Mises à jour",
    bugs: "Signaler un bug",
    docs: "Documentation",
    api: "API",
    home: "Accueil",
    source: "Code source",
    language: "English",
    languageLabel: "Read this page in English",
  },
  hero: {
    motto: "Chaque exigence, sa source.",
    title: "Les documents du chantier, relus et vérifiés avec leurs sources",
    intro:
      "AxiomRivet relit les documents de vos chantiers et les compare au marché signé. Il vous montre les écarts possibles, chacun avec sa source. C'est toujours vous qui décidez.",
    install: "L'installer sur votre serveur",
    source: "Voir le code source",
    licence: "Logiciel libre, licence Apache-2.0. Tourne sur votre propre serveur.",
  },
  proof: [
    "Logiciel libre, Apache-2.0",
    "Installé sur votre serveur",
    "Chaque passage cité mot pour mot",
    "Calculs refaits par un programme",
  ],
  product: {
    title: "L'outil, sur un projet de démonstration",
    intro: "Des écrans de l'application, avec le projet inventé qu'elle fournit.",
    today: {
      alt: "L'écran Aujourd'hui : ce qui est chez vous, chez le bureau d'études, chez la maîtrise d'œuvre, et ce qui est en retard.",
      caption: "Aujourd'hui : ce qui attend, et chez qui.",
    },
    comments: {
      alt: "L'écran des commentaires : une remarque du client, le passage du marché sur lequel s'appuyer, et la réponse proposée à valider ou rejeter.",
      caption: "Une remarque, le passage sur lequel s'appuyer, la réponse à valider.",
    },
  },
  video: {
    title: "L'outil en trois minutes",
    label: "Vidéo de présentation d'AxiomRivet",
    note: "Vidéo en français, sous-titrée à l'écran. Le texte de cette page reprend son contenu.",
    unsupported: "Votre navigateur ne peut pas lire cette vidéo.",
  },
  problem: {
    title: "Le problème : des piles de documents, tout à vérifier à la main",
    items: [
      {
        title: "Les documents s'empilent",
        text: "Pièces du marché, notes de calcul, fiches techniques, plans, remarques du client.",
      },
      {
        title: "Des calculs refaits à la main",
        text: "Vérifier une note de calcul, c'est souvent refaire chaque calcul.",
      },
      {
        title: "Le bon article à retrouver",
        text: "Répondre à une remarque du client, c'est retrouver le passage des pièces du marché sur lequel s'appuyer.",
      },
      {
        title: "Des tableaux de suivi à tenir à jour",
        text: "Qui a quoi, entre vous, le bureau d'études et la maîtrise d'œuvre.",
      },
      {
        title: "Une reprise sur le chantier",
        text: "Un écart qui passe au visa se paie plus tard, sur le chantier.",
      },
    ],
  },
  solution: {
    title: "Ce que fait AxiomRivet",
    items: [
      "Il retrouve chaque exigence du marché, avec sa source.",
      "Il refait les calculs et vous signale les écarts possibles.",
      "Il prépare les réponses aux remarques et tient le suivi à jour.",
    ],
    decide: "Et c'est toujours vous qui décidez.",
  },
  how: {
    title: "Comment ça marche, en trois étapes",
    upload: {
      title: "Vous déposez vos documents",
      text: "Pièces du marché, notes de calcul, fiches techniques, remarques du client.",
    },
    read: {
      title: "L'outil lit et refait les calculs",
      ai: "Une intelligence artificielle les lit, repère les exigences et les valeurs, et cite le passage exact.",
      program:
        "Les calculs, eux, sont refaits par un programme qui ne devine rien, puis contre-vérifiés automatiquement.",
    },
    decide: {
      title: "Vous relisez et décidez",
      text: "Valider, corriger ou rejeter. Rien ne part sans vous.",
    },
    safeguard:
      "L'intelligence artificielle peut se tromper : chaque passage qu'elle cite est recherché mot pour mot dans le document, et vous relisez chaque ligne.",
  },
  examples: {
    title: "Trois exemples",
    fictional: "Sur un projet inventé",
    note: {
      title: "Une note de calcul du bureau d'études",
      requirement: "Les pièces du marché",
      requirementText: "Vitesse de l'air dans les gaines principales : 3 m/s au plus",
      values: "La note, gaine G3",
      valuesText: "2 000 m³/h · section 0,18 m²",
      result: "Calcul refait",
      resultText: "3,09 m/s",
      gap: "Au-dessus de la limite : écart possible",
      decide:
        "À vous de décider : interroger le bureau d'études, ou accepter avec une justification.",
    },
    comment: {
      title: "Une remarque du client",
      propose:
        "L'outil propose une réponse, et montre le passage des pièces du marché sur lequel elle s'appuie.",
      remark: "La remarque",
      remarkText: "« Préciser la classe d'étanchéité des gaines. »",
      reply: "Réponse proposée",
      replyText: "La classe d'étanchéité est fixée à l'article 3.2 des clauses techniques.",
      passage: "Passage cité, article 3.2",
      passageText: "« Les réseaux de gaines sont de classe d'étanchéité C. »",
      decide: "Vous la validez, la corrigez ou la rejetez.",
    },
    daily: {
      title: "Le suivi au quotidien",
      text: "Un écran vous montre ce qui est chez vous, chez le bureau d'études ou chez la maîtrise d'œuvre, et ce qui est en retard.",
      us: "Chez vous",
      office: "Chez le bureau d'études",
      manager: "Chez la maîtrise d'œuvre",
      late: "En retard",
    },
  },
  trades: {
    title: "Les métiers couverts",
    items: [
      "Ventilation, chauffage et désenfumage",
      "Électricité",
      "Courants faibles",
      "Sprinklage",
      "Plomberie et tuyauterie",
    ],
    fire: "En sécurité incendie, l'outil signale seulement des écarts possibles, jamais un avis de sécurité.",
  },
  install: {
    title: "L'installer sur votre serveur",
    intro:
      "AxiomRivet n'est pas un service en ligne. Chaque entreprise l'installe sur un serveur qu'elle contrôle : vos documents y restent, et ne partent que vers le fournisseur de modèle de langage que vous choisissez.",
    steps: [
      "Un serveur Linux avec Docker, 4 Go de mémoire et 30 Go de disque.",
      "Une commande récupère le code et installe tout, à partir de versions figées.",
      "Le premier compte créé devient l'administrateur du serveur.",
    ],
    guide: "Lire le guide d'installation",
  },
  updates: {
    title: "Les mises à jour : un bouton, pour l'administrateur seul",
    intro:
      "Quand une nouvelle version paraît, l'outil l'annonce à l'administrateur du serveur, et à lui seul. Rien ne s'installe tant qu'il n'a pas appuyé sur le bouton.",
    steps: [
      "Votre serveur demande à ce site quelle est la dernière version. La question ne porte ni nom, ni compte, ni rien de vos documents.",
      "L'administrateur appuie sur « Mettre à jour ». L'appui est inscrit au journal d'audit.",
      "Le serveur vérifie la signature de la version avec la clé reçue à l'installation, fait une sauvegarde, puis se met à jour et se contrôle. Si la construction échoue, rien n'a changé ; si un contrôle échoue ensuite, la sauvegarde permet de revenir à l'état d'avant.",
    ],
    trust:
      "Ce site n'envoie jamais de code à votre serveur : c'est votre serveur qui va le chercher, et il refuse une version que le projet n'a pas signée.",
  },
  bugs: {
    title: "Signaler un bug",
    intro:
      "Chaque écran de l'outil a un bouton « bug ». Le rapport reste d'abord sur votre serveur.",
    steps: [
      "Un membre signale le bug depuis l'écran où il s'est produit.",
      "L'administrateur du serveur le relit, et choisit de l'envoyer au projet ou non.",
      "Ne partent que la version, l'écran, l'action et le commentaire relu. Jamais un document, un nom de projet ni un passage du marché.",
    ],
    retention: "Les rapports reçus sont gardés douze mois, puis supprimés.",
    github: "Vous pouvez aussi ouvrir un ticket sur GitHub, sans aucun contenu client.",
    githubLink: "Ouvrir un ticket",
  },
  limits: {
    title: "En toute transparence : une préversion, pas une certification",
    items: [
      {
        title: "Il ne certifie rien",
        text: "Il signale des écarts possibles. Vous gardez le dernier mot.",
      },
      {
        title: "Des règles encore à relire",
        text: "Tant qu'un praticien ne les a pas relues, les résultats sont indicatifs.",
      },
      {
        title: "Pas encore mesuré",
        text: "Le temps gagné n'a pas encore été mesuré sur de vrais chantiers.",
      },
    ],
  },
  cta: {
    title: "Chaque exigence, sa source. Chaque décision, la vôtre.",
    action: "L'installer sur votre serveur",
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
