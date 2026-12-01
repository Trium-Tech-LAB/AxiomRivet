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
};

export type Messages = typeof en;
