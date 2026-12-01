import type { Messages } from "./en";

export const fr: Messages = {
  languageName: "Français",
  app: {
    name: "AxiomRivet",
    tagline: "Assistant de réponse aux remarques de visa",
  },
  language: {
    label: "Langue",
  },
  home: {
    title: "Répondre aux remarques du client, sources à l'appui",
    intro:
      "Importez le CCTP du lot et les remarques du client. L'outil propose une réponse pour chaque remarque, cite le CCTP et signale les demandes qui pourraient sortir du marché. Vous validez chaque ligne.",
    notCertify: "L'outil propose, il ne certifie rien.",
    start: "Ouvrir mes projets",
  },
  auth: {
    title: "Connexion",
    email: "E-mail",
    password: "Mot de passe",
    signIn: "Se connecter",
    signUp: "Créer un compte",
    signOut: "Se déconnecter",
    errors: {
      invalidCredentials: "E-mail ou mot de passe incorrect.",
      signUpFailed: "Le compte n'a pas pu être créé. Il existe peut-être déjà.",
    },
  },
  nav: {
    projects: "Projets",
  },
  projects: {
    title: "Projets",
    name: "Nom du projet",
    create: "Créer le projet",
    empty: "Aucun projet. Créez-en un pour importer un CCTP.",
  },
  specification: {
    title: "CCTP",
    file: "Fichier du CCTP (PDF ou Word .docx)",
    import: "Importer",
    imported: {
      one: "CCTP importé : {count} fragment.",
      other: "CCTP importé : {count} fragments.",
    },
    duplicate: {
      one: "Ce fichier a déjà été importé ({count} fragment). Rien n'a été dupliqué.",
      other: "Ce fichier a déjà été importé ({count} fragments). Rien n'a été dupliqué.",
    },
    fragmentCount: { one: "{count} fragment", other: "{count} fragments" },
    section: "Section",
    page: "Page",
    excerpt: "Texte",
    noSection: "(avant le premier titre)",
  },
  import: {
    errors: {
      pdfWithoutText:
        "Ce PDF n'a pas de couche texte (document scanné ?). La reconnaissance de caractères n'est pas prise en charge : exportez le CCTP en PDF texte ou en .docx.",
      legacyWordFormat:
        "L'ancien format Word ou Excel (.doc, .xls) n'est pas accepté. Enregistrez le fichier en .docx ou .xlsx puis importez-le à nouveau.",
      unsupportedFormat: "Ce format de fichier n'est pas accepté ici.",
      emptyDocument: "Aucun texte n'a été trouvé dans ce document.",
      fileTooLarge: "Le fichier dépasse 50 Mo.",
      unknownSheet: "Cet onglet n'existe pas dans le classeur.",
      bcfVersion:
        "Seules les archives BCF 2.1 sont acceptées. Exportez à nouveau les sujets en BCF 2.1 depuis votre outil BIM.",
      invalidBcf: "Cette archive BCF est illisible.",
      unsafeArchive: "Archive refusée : l'un de ses éléments pointe hors de l'archive.",
      archiveTooLarge: "Archive refusée : sa taille décompressée dépasse la limite autorisée.",
      missingFile: "Choisissez un fichier à importer.",
    },
  },
  comments: {
    title: "Remarques du client",
    file: "Tableau de visa (.xlsx), PDF annoté ou archive BCF 2.1 (.bcfzip, .bcf)",
    mapping: "Où sont les remarques ?",
    sheet: "Onglet",
    columns: {
      comment: "Remarque",
      reviewedDocument: "Document visé",
      itemMark: "Repère",
      author: "Émetteur",
      none: "(aucune)",
    },
    import: "Importer les remarques",
    duplicate: "Ce fichier a déjà été importé. Rien n'a été dupliqué.",
    sourceEntries: "Entrées dans la source",
    created: "Remarques créées",
    skipped: "Entrées écartées",
    skippedList: "Entrées écartées",
    skipReasons: {
      empty: "vide",
      unreadable: "illisible",
      mergedCell: "cellule fusionnée",
      annotationWithoutText: "annotation sans texte",
      topicWithoutText: "sujet sans texte",
    },
  },
  anchor: {
    cell: "{sheet}, cellule {cell}",
    pdf: "page {page}",
    bcf: "sujet BCF {topic}",
  },
};
