// The words of the services section, the quote request form and the legal notice, in English (the
// source) and French. Every other language must satisfy the English type.
import type { Locale } from "./content.ts";
import type { Hosting, QuoteField, Service, TeamSize, Trade } from "./quote.ts";

const en = {
  section: {
    title: "Installation and support",
    intro:
      "The software is free. If you would rather not set it up alone, we can do it with you, on a quote.",
    offers: [
      {
        id: "install",
        title: "Installation on your server",
        text: "Docker, HTTPS, e-mail and backups: a server ready to use, inside your organisation.",
      },
      {
        id: "configure",
        title: "Configuration",
        text: "The AI model of your choice, sign-in through your directory, and the import of your standards under your own licence.",
      },
      {
        id: "training",
        title: "Training your teams",
        text: "Getting started with the simple interface for your teams, and running the server for its administrator.",
      },
      {
        id: "pilot",
        title: "Pilot project",
        text: "On a job already closed: we replay its client remarks in the tool and measure together what it saves you, or does not.",
      },
    ],
    note: "Research preview: support covers installing and using the tool, never the technical validity of your documents. Every decision stays yours.",
    action: "Ask for a quote",
  },
  page: {
    title: "Ask for a quote",
    description:
      "Installation, configuration, training or a pilot project for AxiomRivet: tell us what you need.",
    intro: "Tell us what you need. We answer by e-mail, at the address you give.",
    warning: "Send no document and no excerpt of a job through this form.",
    required: "Fields marked * are required.",
    fields: {
      name: "Full name",
      company: "Company",
      email: "Work e-mail",
      phone: "Phone (optional)",
      services: "What you need",
      trades: "Your trades (optional)",
      teamSize: "Size of the team that would use it",
      hosting: "Server",
      message: "Your message (optional)",
      consent:
        "I have read how this information is handled: it is used only to answer my request, and deleted twelve months after it arrives.",
    },
    trap: "Leave this field empty",
    privacyLink: "How your data is handled",
    submit: "Send the request",
    errorTitle: "The request was not sent",
    errors: {
      name: "Give your name, on one line.",
      company: "Give your company's name, on one line.",
      email: "Give a valid e-mail address.",
      phone: "Give a phone number with digits only, or leave it empty.",
      services: "Choose at least one thing you need.",
      trades: "Choose trades from the list.",
      teamSize: "Choose the size of the team.",
      hosting: "Say where it would run.",
      message: "Shorten your message (4,000 characters at most) and remove hidden characters.",
      consent: "Tick the box to agree to how your data is used.",
    } satisfies Record<QuoteField, string>,
    busy: "Too many requests came from your connection. Try again in a few minutes.",
    cap: "We received an unusual number of requests today and take no more until tomorrow. You can also write to",
    expired: "This page was open for more than a day. Check what you typed, then send it again.",
    errorPrefix: "Error: ",
    closed:
      "Quote requests are not open yet. Meanwhile, the documentation explains how to install AxiomRivet yourself.",
    docs: "Read the documentation",
    thanksTitle: "Thank you, your request has arrived",
    thanks: "We will answer by e-mail at the address you gave.",
    home: "Back to the home page",
  },
  services: {
    install: "Installation on your server",
    configure: "Configuration (model, sign-in, standards)",
    training: "Training",
    pilot: "A pilot project on a closed job",
  } satisfies Record<Service, string>,
  trades: {
    hvac: "HVAC",
    smoke_control: "Smoke control",
    electrical: "Electrical power",
    low_current: "Low-current systems",
    sprinkler: "Sprinkler",
    piping: "Piping",
  } satisfies Record<Trade, string>,
  teamSizes: {
    "1-10": "1 to 10 people",
    "11-50": "11 to 50",
    "51-200": "51 to 200",
    "200+": "More than 200",
  } satisfies Record<TeamSize, string>,
  hosting: {
    own_server: "We have a server",
    need_server: "We need one",
    undecided: "To be seen",
  } satisfies Record<Hosting, string>,
  legal: {
    title: "Legal notice and privacy",
    description: "Who publishes this site, who hosts it, and how the data it receives is handled.",
    publisherTitle: "Publisher",
    publisher: "Publisher",
    registration: "Registration",
    address: "Address",
    director: "Publication director",
    contact: "Contact",
    publisherMissing: "The publisher's details are being completed.",
    hostTitle: "Host",
    host: "Cloudflare, Inc., 101 Townsend St, San Francisco, CA 94107, United States. Phone: +1 650 319 8930.",
    privacyTitle: "Personal data",
    privacy: [
      "This site sets no cookie and measures no audience. Its pages load nothing from another site.",
      "The quote request form collects your name, company, work e-mail, phone if you give it, your needs and your message, to answer your request and prepare a quote at your request (steps prior to a contract, GDPR article 6.1.b). Only the publisher reads them.",
      "They are stored in the site's database at Cloudflare, the host, which acts as processor. They are deleted automatically twelve months after they arrive, or sooner on request; the database's restore copies keep them at most thirty days longer.",
      "Cloudflare, Inc. is established in the United States: transfers there rely on the EU-US Data Privacy Framework, which Cloudflare joined, and on the standard contractual clauses of its data processing addendum.",
      "The site's own code uses your IP address only to limit the number of requests, and never stores it. Cloudflare, as host, processes it to protect the site against attacks.",
      "You can access, correct or delete your data, or object to its use, by writing to the contact above. You may also lodge a complaint with the CNIL (cnil.fr).",
      "A bug report a server's administrator chooses to send holds no personal data; it is kept twelve months.",
    ],
  },
  mail: {
    subject: "New quote request on the AxiomRivet site",
    body: (origin: string, waiting: number) =>
      `A quote request arrived on ${origin}.\n\nRequests waiting: ${waiting}.\nRead them on ${origin}/admin/quotes/\n\nThis e-mail holds nothing of the request: it stays in the site's database. No other e-mail is sent within the hour.\n`,
  },
  footer: {
    legal: "Legal notice and privacy",
    quote: "Ask for a quote",
  },
  // The landing page's header link and second hero button, shown only while the form is open.
  top: {
    nav: "Quote",
    source: "See the code",
  },
};

export type QuoteText = typeof en;

const fr: QuoteText = {
  section: {
    title: "Installation et accompagnement",
    intro:
      "Le logiciel est libre et gratuit. Si vous préférez ne pas l'installer seul, nous pouvons le faire avec vous, sur devis.",
    offers: [
      {
        id: "install",
        title: "Installation sur votre serveur",
        text: "Docker, HTTPS, messagerie et sauvegardes : un serveur prêt à servir, dans votre organisation.",
      },
      {
        id: "configure",
        title: "Configuration",
        text: "Le modèle d'IA de votre choix, la connexion par votre annuaire, et l'import de vos normes sous votre propre licence.",
      },
      {
        id: "training",
        title: "Formation des équipes",
        text: "La prise en main de l'interface simple par vos équipes, et l'administration du serveur pour son administrateur.",
      },
      {
        id: "pilot",
        title: "Projet pilote",
        text: "Sur un chantier déjà terminé : on rejoue ses remarques client dans l'outil et on mesure ensemble ce qu'il vous fait gagner, ou pas.",
      },
    ],
    note: "Préversion de recherche : l'accompagnement porte sur l'installation et l'usage de l'outil, jamais sur la validité technique de vos documents. Chaque décision reste la vôtre.",
    action: "Demander un devis",
  },
  page: {
    title: "Demander un devis",
    description:
      "Installation, configuration, formation ou projet pilote pour AxiomRivet : dites-nous ce dont vous avez besoin.",
    intro:
      "Dites-nous ce dont vous avez besoin. Nous vous répondons par e-mail, à l'adresse indiquée.",
    warning: "N'envoyez aucun document ni extrait de chantier par ce formulaire.",
    required: "Les champs marqués * sont obligatoires.",
    fields: {
      name: "Nom et prénom",
      company: "Entreprise",
      email: "E-mail professionnel",
      phone: "Téléphone (facultatif)",
      services: "Ce dont vous avez besoin",
      trades: "Vos lots (facultatif)",
      teamSize: "Taille de l'équipe qui l'utiliserait",
      hosting: "Serveur",
      message: "Votre message (facultatif)",
      consent:
        "J'ai lu comment ces informations sont traitées : elles servent uniquement à répondre à ma demande, et sont effacées douze mois après leur arrivée.",
    },
    trap: "Laissez ce champ vide",
    privacyLink: "Comment vos données sont traitées",
    submit: "Envoyer la demande",
    errorTitle: "La demande n'est pas partie",
    errors: {
      name: "Indiquez votre nom, sur une ligne.",
      company: "Indiquez le nom de votre entreprise, sur une ligne.",
      email: "Indiquez une adresse e-mail valide.",
      phone: "Indiquez un numéro avec des chiffres seulement, ou laissez le champ vide.",
      services: "Choisissez au moins un besoin.",
      trades: "Choisissez des lots dans la liste.",
      teamSize: "Choisissez la taille de l'équipe.",
      hosting: "Dites où l'outil tournerait.",
      message:
        "Raccourcissez votre message (4 000 caractères au plus) et retirez les caractères invisibles.",
      consent: "Cochez la case pour accepter l'usage de vos données.",
    },
    busy: "Trop de demandes sont parties de votre connexion. Réessayez dans quelques minutes.",
    cap: "Nous avons reçu un nombre inhabituel de demandes aujourd'hui et n'en prenons plus avant demain. Vous pouvez aussi écrire à",
    expired:
      "Cette page est restée ouverte plus d'une journée. Vérifiez ce que vous avez saisi, puis envoyez à nouveau.",
    errorPrefix: "Erreur : ",
    closed:
      "Les demandes de devis ne sont pas encore ouvertes. En attendant, la documentation explique comment installer AxiomRivet vous-même.",
    docs: "Lire la documentation",
    thanksTitle: "Merci, votre demande est bien arrivée",
    thanks: "Nous vous répondons par e-mail, à l'adresse indiquée.",
    home: "Retour à l'accueil",
  },
  services: {
    install: "Installation sur votre serveur",
    configure: "Configuration (modèle, connexion, normes)",
    training: "Formation",
    pilot: "Un projet pilote sur un chantier terminé",
  },
  trades: {
    hvac: "CVC",
    smoke_control: "Désenfumage",
    electrical: "Courants forts",
    low_current: "Courants faibles",
    sprinkler: "Sprinklage",
    piping: "Plomberie",
  },
  teamSizes: {
    "1-10": "1 à 10 personnes",
    "11-50": "11 à 50",
    "51-200": "51 à 200",
    "200+": "Plus de 200",
  },
  hosting: {
    own_server: "Nous avons un serveur",
    need_server: "Il nous en faut un",
    undecided: "À voir",
  },
  legal: {
    title: "Mentions légales et confidentialité",
    description:
      "Qui publie ce site, qui l'héberge, et comment les données qu'il reçoit sont traitées.",
    publisherTitle: "Éditeur",
    publisher: "Éditeur",
    registration: "Immatriculation",
    address: "Adresse",
    director: "Directeur de la publication",
    contact: "Contact",
    publisherMissing: "Les informations de l'éditeur sont en cours de complément.",
    hostTitle: "Hébergeur",
    host: "Cloudflare, Inc., 101 Townsend St, San Francisco, CA 94107, États-Unis. Téléphone : +1 650 319 8930.",
    privacyTitle: "Données personnelles",
    privacy: [
      "Ce site ne pose aucun cookie et ne mesure pas l'audience. Ses pages ne chargent rien depuis un autre site.",
      "Le formulaire de demande de devis recueille votre nom, votre entreprise, votre e-mail professionnel, votre téléphone si vous le donnez, vos besoins et votre message, pour répondre à votre demande et préparer un devis à votre demande (mesures précontractuelles, RGPD article 6.1.b). Seul l'éditeur les lit.",
      "Elles sont stockées dans la base de données du site chez Cloudflare, l'hébergeur, qui agit en sous-traitant. Elles sont effacées automatiquement douze mois après leur arrivée, ou plus tôt sur demande ; les copies de restauration de la base les gardent au plus trente jours de plus.",
      "Cloudflare, Inc. est établie aux États-Unis : les transferts vers ce pays reposent sur le cadre de protection des données UE–États-Unis, auquel Cloudflare a adhéré, et sur les clauses contractuelles types de son accord de traitement des données.",
      "Le code du site n'utilise votre adresse IP que pour limiter le nombre de demandes, et ne l'enregistre jamais. Cloudflare, en tant qu'hébergeur, la traite pour protéger le site contre les attaques.",
      "Vous pouvez accéder à vos données, les corriger, les faire effacer ou vous opposer à leur usage en écrivant au contact ci-dessus. Vous pouvez aussi adresser une réclamation à la CNIL (cnil.fr).",
      "Un rapport de bug qu'un administrateur de serveur choisit d'envoyer ne contient aucune donnée personnelle ; il est gardé douze mois.",
    ],
  },
  mail: {
    subject: "Nouvelle demande de devis sur le site AxiomRivet",
    body: (origin: string, waiting: number) =>
      `Une demande de devis est arrivée sur ${origin}.\n\nDemandes en attente : ${waiting}.\nÀ lire sur ${origin}/admin/quotes/\n\nCet e-mail ne contient rien de la demande : elle reste dans la base du site. Aucun autre e-mail n'est envoyé dans l'heure.\n`,
  },
  footer: {
    legal: "Mentions légales et confidentialité",
    quote: "Demander un devis",
  },
  top: {
    nav: "Devis",
    source: "Voir le code",
  },
};

export const QUOTE_TEXT: Record<Locale, QuoteText> = { en, fr };
