// Source of truth for every user-facing string. Other catalogs must satisfy `Messages`.
export const en = {
  languageName: "English",
  app: {
    name: "AxiomRivet",
    tagline: "Response assistant for client review comments",
  },
  language: {
    label: "Language",
  },
  home: {
    title: "Reply to client review comments, with sources",
    intro:
      "Import the technical specification of a work package and the client's comments. The tool proposes a reply for each comment, cites the specification and flags requests that may fall outside the contract. You validate every line.",
    notCertify: "The tool proposes; it certifies nothing.",
    start: "Open my projects",
  },
  auth: {
    title: "Sign in",
    email: "E-mail",
    password: "Password",
    signIn: "Sign in",
    signUp: "Create an account",
    signOut: "Sign out",
    errors: {
      invalidCredentials: "Wrong e-mail or password.",
      signUpFailed: "The account could not be created. It may already exist.",
    },
  },
  nav: {
    projects: "Projects",
  },
  projects: {
    title: "Projects",
    name: "Project name",
    create: "Create project",
    empty: "No project yet. Create one to import a specification.",
  },
  specification: {
    title: "Specification",
    file: "Specification file (PDF or Word .docx)",
    import: "Import",
    imported: {
      one: "Specification imported: {count} fragment.",
      other: "Specification imported: {count} fragments.",
    },
    duplicate: {
      one: "This file was already imported ({count} fragment). Nothing was duplicated.",
      other: "This file was already imported ({count} fragments). Nothing was duplicated.",
    },
    fragmentCount: { one: "{count} fragment", other: "{count} fragments" },
    section: "Section",
    page: "Page",
    excerpt: "Text",
    noSection: "(before the first heading)",
  },
  import: {
    errors: {
      pdfWithoutText:
        "This PDF has no text layer (scanned document?). Text recognition is not supported: export the specification as a PDF with text, or as .docx.",
      legacyWordFormat:
        "Legacy Word or Excel format (.doc, .xls) is not supported. Save the file as .docx or .xlsx and import it again.",
      unsupportedFormat: "This file format is not supported here.",
      emptyDocument: "No text was found in this document.",
      fileTooLarge: "The file is larger than 50 MB.",
      unknownSheet: "This sheet does not exist in the workbook.",
      bcfVersion:
        "Only BCF 2.1 archives are accepted. Export the topics again in BCF 2.1 from your BIM tool.",
      invalidBcf: "This BCF archive is not readable.",
      unsafeArchive: "This archive was refused: one of its entries points outside the archive.",
      archiveTooLarge: "This archive was refused: it expands beyond the allowed size.",
      missingFile: "Choose a file to import.",
    },
  },
  comments: {
    title: "Client comments",
    file: "Review sheet (.xlsx), annotated PDF or BCF 2.1 archive (.bcfzip, .bcf)",
    mapping: "Where are the comments?",
    sheet: "Sheet",
    columns: {
      comment: "Comment",
      reviewedDocument: "Reviewed document",
      itemMark: "Item mark",
      author: "Author",
      none: "(none)",
    },
    import: "Import comments",
    duplicate: "This file was already imported. Nothing was duplicated.",
    sourceEntries: "Entries in the source",
    created: "Comments created",
    skipped: "Entries skipped",
    skippedList: "Skipped entries",
    skipReasons: {
      empty: "empty",
      unreadable: "unreadable",
      mergedCell: "merged cell",
      annotationWithoutText: "annotation without text",
      topicWithoutText: "topic without text",
    },
  },
  anchor: {
    cell: "{sheet}, cell {cell}",
    pdf: "page {page}",
    bcf: "BCF topic {topic}",
  },
};

export type Messages = typeof en;
