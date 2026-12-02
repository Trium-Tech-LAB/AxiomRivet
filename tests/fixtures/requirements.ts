// Fabricated specification with quantified requirements (step 20). All content is fictional;
// the thresholds are illustrations, not values validated by a practitioner.

export const CCTP_QUANTIFIED_DOCX = {
  file: "cctp-quantified.docx",
  sections: [
    {
      number: "1",
      title: "Objet du lot",
      body: ["Le présent lot porte sur la ventilation de l'immeuble de bureaux Les Platanes."],
    },
    { number: "2", title: "Réseaux aérauliques", body: [] },
    {
      number: "2.1",
      title: "Gaines principales",
      body: [
        "Les gaines sont en acier galvanisé, de section rectangulaire.",
        "La vitesse de l'air dans les gaines principales ne dépasse pas 3 m/s.",
      ],
    },
    {
      number: "2.2",
      title: "Bouches de soufflage",
      body: ["La pression disponible au droit de chaque bouche est au moins 50 Pa."],
    },
    { number: "3", title: "Réseaux hydrauliques", body: [] },
    {
      number: "3.1",
      title: "Canalisations",
      body: ["La vitesse de l'eau dans les canalisations ne dépasse pas 1,5 m/s."],
    },
    {
      number: "3.2",
      title: "Circulateurs",
      body: ["La puissance absorbée par chaque circulateur ne dépasse pas 0,5 kW."],
    },
    {
      number: "4",
      title: "Acoustique",
      body: ["Le niveau sonore dans les bureaux ne dépasse pas 35 dB(A)."],
    },
  ],
} as const;

/** The quantified requirements a reader finds in the fixture, one per article. */
export const EXPECTED_QUANTIFIED = [
  {
    article: "2.1",
    passage: "La vitesse de l'air dans les gaines principales ne dépasse pas 3 m/s.",
    kind: "velocity",
    comparator: "le",
    threshold: "3",
    unit: "m/s",
  },
  {
    article: "2.2",
    passage: "La pression disponible au droit de chaque bouche est au moins 50 Pa.",
    kind: "pressure",
    comparator: "ge",
    threshold: "50",
    unit: "Pa",
  },
  {
    article: "3.1",
    passage: "La vitesse de l'eau dans les canalisations ne dépasse pas 1,5 m/s.",
    kind: "velocity",
    comparator: "le",
    threshold: "1,5",
    unit: "m/s",
  },
  {
    article: "3.2",
    passage: "La puissance absorbée par chaque circulateur ne dépasse pas 0,5 kW.",
    kind: "power",
    comparator: "le",
    threshold: "0,5",
    unit: "kW",
  },
] as const;
