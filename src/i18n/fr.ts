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
};
