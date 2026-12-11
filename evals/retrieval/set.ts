// R118 (evals/RETRIEVAL.md, section 3.3): the vocabulary-gap set, over the fabricated project of
// the R43 assistant bench. Written by a model of another family than the deployment generation
// model, in a fresh session whose brief held only the corpus passages, the strata and the rules
// (maintainer choice, 2026-12-11). Neither the session that wrote the prompts of R116 and R117
// nor the glossary seed wrote or edited an item: it only runs the mechanical check. A person set
// later replaces it under a new digest. Frozen by evals/retrieval/FROZEN.sha256.

export const AUTHOR = "model:claude-sonnet-5-5";

export type Stratum =
  | "abbreviation"
  | "synonym"
  | "site_wording"
  | "other_language"
  | "control"
  | "absent"
  | "bait";

export type GapItem = {
  id: string;
  stratum: Stratum;
  /** The assistant and the candidates read the question. */
  question: string;
  /** The search screen reads 2 to 4 words. */
  keywords: string;
  /** Every passage that answers: a verbatim text inside one fragment of the piece. */
  expected: readonly { piece: string; passage: string }[];
  /** No-answer items: words naming the missing subject, in no fragment of the corpus. */
  absent_terms: readonly string[];
};

export const STRATA: Record<Stratum, number> = {
  abbreviation: 15,
  synonym: 15,
  site_wording: 15,
  other_language: 15,
  control: 20,
  absent: 20,
  bait: 20,
};

export const GAP_SET: readonly GapItem[] = [
  {
    id: "G001",
    stratum: "abbreviation",
    question: "Combien de jeux du DOE et sous quel support ?",
    keywords: "jeux DOE support",
    expected: [
      {
        piece: "cctp",
        passage:
          "Le dossier des ouvrages exécutés est remis en trois exemplaires papier et un exemplaire numérique.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G002",
    stratum: "abbreviation",
    question: "Quelle est la durée des travaux à partir de l'OS ?",
    keywords: "durée travaux OS",
    expected: [
      {
        piece: "ccap",
        passage:
          "Le délai d'exécution des lots CVC et désenfumage est de huit mois à compter de l'ordre de service.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G003",
    stratum: "abbreviation",
    question: "Combien de tirages du DOE faut-il fournir ?",
    keywords: "DOE tirages fournir",
    expected: [
      {
        piece: "cctp",
        passage:
          "Le dossier des ouvrages exécutés est remis en trois exemplaires papier et un exemplaire numérique.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G004",
    stratum: "abbreviation",
    question: "Ce cahier couvre-t-il le chauffage et la climatisation de l'école ?",
    keywords: "chauffage climatisation école cahier",
    expected: [
      {
        piece: "cctp",
        passage:
          "Le présent CCTP porte sur les lots CVC et désenfumage du groupe scolaire des Érables (fictif).",
      },
      {
        piece: "ccap",
        passage:
          "Le présent CCAP s'applique aux lots CVC et désenfumage du groupe scolaire des Érables (fictif).",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G005",
    stratum: "abbreviation",
    question: "Quel seuil de dioxyde de carbone vise-t-on en cours ?",
    keywords: "seuil dioxyde carbone cours",
    expected: [
      {
        piece: "cctp",
        passage: "La consigne de CO2 en salle de classe est de",
      },
      {
        piece: "fm-02",
        passage: "La consigne de CO2 en salle de classe est abaissée à",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G006",
    stratum: "abbreviation",
    question: "Quel plafond en décibels pondérés pour les machines des locaux de cours ?",
    keywords: "décibels pondérés machines cours",
    expected: [
      {
        piece: "cctp",
        passage: "Le niveau de bruit des équipements dans les salles de classe ne dépasse pas",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G007",
    stratum: "abbreviation",
    question: "Quelle capacité aspirante pour DF dans ce couloir en niveau supérieur ?",
    keywords: "DF capacité couloir supérieur",
    expected: [
      {
        piece: "cctp",
        passage: "Le débit d'extraction de désenfumage de la circulation de l'étage est de",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G008",
    stratum: "abbreviation",
    question:
      "Lequel prime, le cahier des clauses techniques particulières ou la décomposition du prix global et forfaitaire ?",
    keywords: "cahier clauses techniques décomposition",
    expected: [
      {
        piece: "ccap",
        passage: "les fiches modificatives acceptées, le présent CCAP, le CCTP, puis le DPGF.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G009",
    stratum: "abbreviation",
    question: "Quelle durée pour réaliser les travaux après l'OS ?",
    keywords: "OS durée réaliser travaux",
    expected: [
      {
        piece: "ccap",
        passage:
          "Le délai d'exécution des lots CVC et désenfumage est de huit mois à compter de l'ordre de service.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G010",
    stratum: "abbreviation",
    question: "Quel calorifuge pour conduits AN ?",
    keywords: "calorifuge conduits AN",
    expected: [
      {
        piece: "cctp",
        passage: "Les gaines d'air neuf sont isolées par un isolant de",
      },
      {
        piece: "dpgf",
        passage: "Isolant des gaines d'air neuf, épaisseur",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G011",
    stratum: "abbreviation",
    question: "Où installer ce VC, côté soins ?",
    keywords: "VC soins installer",
    expected: [
      {
        piece: "cctp",
        passage: "le ventilo-convecteur de l'infirmerie est placé en faux plafond.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G012",
    stratum: "abbreviation",
    question: "Quel pourcentage de RG est prélevé sur le contrat ?",
    keywords: "pourcentage RG contrat",
    expected: [
      {
        piece: "ccap",
        passage: "La retenue de garantie est fixée",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G013",
    stratum: "abbreviation",
    question: "Où prévoit-on un DAD supplémentaire ?",
    keywords: "DAD supplémentaire emplacement",
    expected: [
      {
        piece: "fm-02",
        passage: "Un détecteur autonome déclencheur est ajouté dans le local d'archives.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G014",
    stratum: "abbreviation",
    question: "Quel type de DENFC est prévu en cage ?",
    keywords: "DENFC cage",
    expected: [
      {
        piece: "cctp",
        passage:
          "L'escalier encloisonné E1 est désenfumé naturellement par un exutoire en partie haute.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G015",
    stratum: "abbreviation",
    question: "Quelle T° visée pour le local de sieste des petits ?",
    keywords: "T° sieste petits local",
    expected: [
      {
        piece: "cctp",
        passage: "La température intérieure du dortoir de la maternelle est maintenue",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G016",
    stratum: "synonym",
    question: "En quel métal est réalisé le conduit d'aération ?",
    keywords: "métal conduit aération",
    expected: [
      {
        piece: "cctp",
        passage: "Les gaines de ventilation sont en acier galvanisé de classe d'étanchéité C.",
      },
      {
        piece: "dpgf",
        passage: "Gaines en acier galvanisé",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G017",
    stratum: "synonym",
    question: "Combien de tirages du récolement doit-on fournir ?",
    keywords: "tirages récolement fournir",
    expected: [
      {
        piece: "cctp",
        passage:
          "Le dossier des ouvrages exécutés est remis en trois exemplaires papier et un exemplaire numérique.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G018",
    stratum: "synonym",
    question: "Quelle tenue thermique pour les turbines d'aspiration des gaz de sinistre ?",
    keywords: "tenue thermique turbines gaz",
    expected: [
      {
        piece: "cctp",
        passage: "Les ventilateurs d'extraction de désenfumage sont de classe",
      },
      {
        piece: "dpgf",
        passage: "Ventilateur de désenfumage VED-01 de classe",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G019",
    stratum: "synonym",
    question: "Comment est remis en position le registre d'évacuation des gaz de sinistre ?",
    keywords: "registre gaz sinistre remis",
    expected: [
      {
        piece: "cctp",
        passage: "et sont à réarmement motorisé.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G020",
    stratum: "synonym",
    question:
      "Pendant combien de temps le matériel est-il couvert après la livraison du chantier ?",
    keywords: "matériel couvert livraison chantier",
    expected: [
      {
        piece: "cctp",
        passage: "Les équipements sont garantis deux ans à compter de la réception.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G021",
    stratum: "synonym",
    question: "Quel intervalle entre portillons d'inspection, pour conduits à plat ?",
    keywords: "intervalle portillons inspection conduits",
    expected: [
      {
        piece: "cctp",
        passage: "Des trappes de visite sont prévues tous les",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G022",
    stratum: "synonym",
    question: "Quel apport frais prévoit-on pour chaque personne du local des professeurs ?",
    keywords: "apport frais professeurs personne",
    expected: [
      {
        piece: "cctp",
        passage: "Le débit d'air neuf de la salle des maîtres est de",
      },
      {
        piece: "fm-05",
        passage: "Le débit d'air neuf de la salle des maîtres est porté à",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G023",
    stratum: "synonym",
    question: "Quel calorifuge couvre ces conduits évacuant côté terrasse ?",
    keywords: "calorifuge conduits terrasse",
    expected: [
      {
        piece: "cctp",
        passage:
          "Les gaines de rejet situées en toiture sont isolées par un isolant de 50 mm d'épaisseur.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G024",
    stratum: "synonym",
    question: "Quelle période couvre ce matériel après remise du chantier ?",
    keywords: "matériel période couverture chantier",
    expected: [
      {
        piece: "cctp",
        passage: "Les équipements sont garantis deux ans à compter de la réception.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G025",
    stratum: "synonym",
    question: "Quelle valeur de dimensionnement dehors en saison froide ?",
    keywords: "dimensionnement dehors saison froide",
    expected: [
      {
        piece: "cctp",
        passage: "La température extérieure de base en hiver est de",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G026",
    stratum: "synonym",
    question: "Quelle résistance incendie exige-t-on des obturateurs aux passages de cloisons ?",
    keywords: "résistance incendie obturateurs passages",
    expected: [
      {
        piece: "cctp",
        passage:
          "Les traversées de parois coupe-feu sont équipées de clapets coupe-feu de degré EI",
      },
      {
        piece: "dpgf",
        passage: "Clapets coupe-feu de degré EI",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G027",
    stratum: "synonym",
    question: "Quel rendement minimal pour l'échangeur à roue ?",
    keywords: "rendement échangeur roue",
    expected: [
      {
        piece: "cctp",
        passage: "La CTA-01 est équipée d'un récupérateur rotatif dont l'efficacité est d'au moins",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G028",
    stratum: "synonym",
    question:
      "Combien de jeux imprimés des manuels d'instructions pour les systèmes d'évacuation des gaz de sinistre ?",
    keywords: "jeux manuels instructions sinistre",
    expected: [
      {
        piece: "cctp",
        passage:
          "Par dérogation à l'article 7.2, les notices des équipements de désenfumage sont remises en quatre exemplaires papier.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G029",
    stratum: "synonym",
    question: "Quelle capacité horaire pour la cantine ?",
    keywords: "capacité horaire cantine",
    expected: [
      {
        piece: "cctp",
        passage: "La centrale CTA-02 dessert le restaurant scolaire avec un débit nominal de",
      },
      {
        piece: "dpgf",
        passage: "Centrale de traitement d'air CTA-02, débit",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G030",
    stratum: "synonym",
    question: "Quand la centrale est-elle coupée, sauf en forte chaleur ?",
    keywords: "centrale coupée forte chaleur",
    expected: [
      {
        piece: "cctp",
        passage: "la CTA-01 est arrêtée pendant les vacances scolaires, hors période de canicule.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G031",
    stratum: "site_wording",
    question: "On calcule avec combien de degrés dehors quand il fait chaud ?",
    keywords: "degrés dehors chaud calcul",
    expected: [
      {
        piece: "cctp",
        passage: "La température extérieure de base en été est de",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G032",
    stratum: "site_wording",
    question: "Quelle part du paiement le client garde-t-il comme caution ?",
    keywords: "part paiement caution client",
    expected: [
      {
        piece: "ccap",
        passage: "La retenue de garantie est fixée",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G033",
    stratum: "site_wording",
    question:
      "Jusqu'à combien peut-on pousser le flux aux entrées de compensation du couloir du bas ?",
    keywords: "pousser flux entrées couloir",
    expected: [
      {
        piece: "cctp",
        passage:
          "Les bouches d'amenée d'air de la circulation du rez-de-chaussée ont une vitesse de passage d'au plus",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G034",
    stratum: "site_wording",
    question: "Comment extrait-on les gaz de sinistre des couloirs du bloc d'enseignement ?",
    keywords: "gaz sinistre couloirs bloc",
    expected: [
      {
        piece: "cctp",
        passage: "Les circulations horizontales du bâtiment A sont désenfumées mécaniquement.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G035",
    stratum: "site_wording",
    question: "Comment tourne la centrale quand il y a du monde ?",
    keywords: "tourne centrale monde",
    expected: [
      {
        piece: "cctp",
        passage: "La CTA-01 fonctionne en marche continue pendant les heures d'occupation.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G036",
    stratum: "site_wording",
    question: "Quel seuil en décibels pour cette cantine ?",
    keywords: "seuil décibels cantine",
    expected: [
      {
        piece: "cctp",
        passage: "Le niveau de bruit des équipements dans le restaurant scolaire ne dépasse pas",
      },
      {
        piece: "fm-05",
        passage: "Le niveau de bruit des équipements dans le restaurant scolaire est ramené à",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G037",
    stratum: "site_wording",
    question: "Quelle protection met-on quand un conduit perce une cloison sectorisée ?",
    keywords: "protection cloison sectorisée conduit",
    expected: [
      {
        piece: "cctp",
        passage:
          "Les traversées de parois coupe-feu sont équipées de clapets coupe-feu de degré EI 60.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G038",
    stratum: "site_wording",
    question: "L'unité tourne sans coupure tant que des élèves sont là ?",
    keywords: "unité tourne coupure élèves",
    expected: [
      {
        piece: "cctp",
        passage: "La CTA-01 fonctionne en marche continue pendant les heures d'occupation.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G039",
    stratum: "site_wording",
    question: "Comment évacue-t-on les gaz de sinistre du couloir de la médiathèque ?",
    keywords: "gaz sinistre couloir médiathèque",
    expected: [
      {
        piece: "cctp",
        passage:
          "la circulation de la bibliothèque est désenfumée naturellement par des ouvrants en façade.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G040",
    stratum: "site_wording",
    question: "Combien d'années de couverture sur les gros extracteurs de gaz de sinistre ?",
    keywords: "années couverture extracteurs gaz",
    expected: [
      {
        piece: "cctp",
        passage: "les ventilateurs de désenfumage sont garantis cinq ans.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G041",
    stratum: "site_wording",
    question: "Quel clapet à commande électrique en plus dans le circuit d'air de la médiathèque ?",
    keywords: "clapet commande électrique médiathèque",
    expected: [
      {
        piece: "fm-01",
        passage: "Un registre motorisé est ajouté sur le réseau de ventilation de la bibliothèque.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G042",
    stratum: "site_wording",
    question: "Quel pourcentage reste bloqué sur chaque paiement jusqu'aux réserves levées ?",
    keywords: "pourcentage bloqué paiement réserves",
    expected: [
      {
        piece: "ccap",
        passage: "La retenue de garantie est fixée à 5 % du montant du marché.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G043",
    stratum: "site_wording",
    question: "On chauffe à combien les pièces de cours quand les élèves sont là ?",
    keywords: "chauffe pièces cours élèves",
    expected: [
      {
        piece: "cctp",
        passage: "La température intérieure des salles de classe est maintenue",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G044",
    stratum: "site_wording",
    question: "Où met-on les machines qui font du boucan ?",
    keywords: "machines boucan mettre",
    expected: [
      {
        piece: "cctp",
        passage: "Les équipements bruyants sont placés en local technique.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G045",
    stratum: "site_wording",
    question: "Quelle vélocité maximale pour petits conduits aboutissant aux bouches ?",
    keywords: "vélocité maximale petits conduits",
    expected: [
      {
        piece: "cctp",
        passage: "La vitesse de l'air dans les gaines terminales ne dépasse pas",
      },
      {
        piece: "fm-02",
        passage: "La vitesse de l'air dans les gaines terminales est limitée à",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G046",
    stratum: "other_language",
    question: "How cold is it assumed to be outside in winter for the calculations?",
    keywords: "outside winter cold design",
    expected: [
      {
        piece: "cctp",
        passage: "La température extérieure de base en hiver est de",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G047",
    stratum: "other_language",
    question: "How far apart are the access panels on level duct runs?",
    keywords: "access panels spacing ducts",
    expected: [
      {
        piece: "cctp",
        passage: "Des trappes de visite sont prévues tous les",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G048",
    stratum: "other_language",
    question: "What material are the kitchen exhaust ducts made of?",
    keywords: "kitchen exhaust ducts material",
    expected: [
      {
        piece: "cctp",
        passage: "les gaines d'extraction de la cuisine sont en acier inoxydable soudé.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G049",
    stratum: "other_language",
    question: "What fire rating do the dampers at wall penetrations need?",
    keywords: "fire rating dampers walls",
    expected: [
      {
        piece: "cctp",
        passage:
          "Les traversées de parois coupe-feu sont équipées de clapets coupe-feu de degré EI",
      },
      {
        piece: "dpgf",
        passage: "Clapets coupe-feu de degré EI",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G050",
    stratum: "other_language",
    question: "Where is the fan coil unit of the sick bay installed?",
    keywords: "fan coil sick bay",
    expected: [
      {
        piece: "cctp",
        passage: "le ventilo-convecteur de l'infirmerie est placé en faux plafond.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G051",
    stratum: "other_language",
    question: "How is the stairwell cleared of smoke?",
    keywords: "stairwell smoke cleared",
    expected: [
      {
        piece: "cctp",
        passage:
          "L'escalier encloisonné E1 est désenfumé naturellement par un exutoire en partie haute.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G052",
    stratum: "other_language",
    question: "How are the smoke control dampers reset after operation?",
    keywords: "smoke dampers reset operation",
    expected: [
      {
        piece: "cctp",
        passage: "et sont à réarmement motorisé.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G053",
    stratum: "other_language",
    question: "How much smoke exhaust flow is required in the upper floor corridor?",
    keywords: "smoke exhaust flow corridor",
    expected: [
      {
        piece: "cctp",
        passage: "Le débit d'extraction de désenfumage de la circulation de l'étage est de",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G054",
    stratum: "other_language",
    question: "When is the air handling unit shut down, except in a heatwave?",
    keywords: "air handling heatwave shutdown",
    expected: [
      {
        piece: "cctp",
        passage: "la CTA-01 est arrêtée pendant les vacances scolaires, hors période de canicule.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G055",
    stratum: "other_language",
    question: "What noise cap applies to machinery in the toddlers' activity room?",
    keywords: "noise cap machinery toddlers",
    expected: [
      {
        piece: "fm-05",
        passage: "Le niveau de bruit des équipements dans la salle de motricité ne dépasse pas",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G056",
    stratum: "other_language",
    question: "How thick is the lagging on the discharge ducts up on the roof?",
    keywords: "lagging thickness discharge roof",
    expected: [
      {
        piece: "cctp",
        passage: "Les gaines de rejet situées en toiture sont isolées par un isolant de",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G057",
    stratum: "other_language",
    question: "When is the air handling unit shut down for the school holidays?",
    keywords: "air handling unit holidays",
    expected: [
      {
        piece: "cctp",
        passage:
          "Par dérogation à l'article 3.5, la CTA-01 est arrêtée pendant les vacances scolaires, hors période de canicule.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G058",
    stratum: "other_language",
    question: "How long does the contractor have to finish the works from the notice to proceed?",
    keywords: "contractor finish works notice",
    expected: [
      {
        piece: "ccap",
        passage:
          "Le délai d'exécution des lots CVC et désenfumage est de huit mois à compter de l'ordre de service.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G059",
    stratum: "other_language",
    question: "How much fresh ventilation per head is provided in the teachers' lounge?",
    keywords: "teachers lounge ventilation head",
    expected: [
      {
        piece: "cctp",
        passage: "Le débit d'air neuf de la salle des maîtres est de 18 m³/h par occupant.",
      },
      {
        piece: "fm-05",
        passage: "Le débit d'air neuf de la salle des maîtres est porté à 22 m³/h par occupant.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G060",
    stratum: "other_language",
    question: "Which document wins when the project papers disagree?",
    keywords: "papers disagree priority",
    expected: [
      {
        piece: "ccap",
        passage: "En cas de contradiction entre les pièces, elles prévalent dans l'ordre suivant",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G061",
    stratum: "control",
    question: "Quelle température maintient-on dans le dortoir de la maternelle la nuit ?",
    keywords: "température dortoir maternelle nuit",
    expected: [
      {
        piece: "cctp",
        passage: "La température intérieure du dortoir de la maternelle est maintenue",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G062",
    stratum: "control",
    question: "Quel est le débit nominal de la CTA-01 ?",
    keywords: "débit nominal CTA-01",
    expected: [
      {
        piece: "cctp",
        passage: "Le débit nominal de la CTA-01 est de",
      },
      {
        piece: "fm-01",
        passage: "Le débit nominal de la CTA-01 est porté à",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G063",
    stratum: "control",
    question: "Quelle classe de filtration pour l'air neuf de la CTA-01 ?",
    keywords: "filtration air neuf classe",
    expected: [
      {
        piece: "cctp",
        passage: "La filtration de l'air neuf de la CTA-01 est de classe ePM1",
      },
      {
        piece: "fm-01",
        passage: "La filtration de l'air neuf de la CTA-01 passe en classe ePM1",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G064",
    stratum: "control",
    question: "Combien de clapets coupe-feu de degré EI 30 prévoit-on ?",
    keywords: "clapets coupe-feu degré",
    expected: [
      {
        piece: "dpgf",
        passage: "Clapets coupe-feu de degré EI",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G065",
    stratum: "control",
    question: "Quelle est la classe des volets de désenfumage ?",
    keywords: "volets désenfumage classe",
    expected: [
      {
        piece: "cctp",
        passage: "Les volets de désenfumage sont de classe",
      },
      {
        piece: "dpgf",
        passage: "Volets de désenfumage de classe",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G066",
    stratum: "control",
    question: "Où est installé le ventilateur VED-01 ?",
    keywords: "ventilateur VED-01 installé",
    expected: [
      {
        piece: "cctp",
        passage: "Le ventilateur VED-01 est installé en toiture du bâtiment A.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G067",
    stratum: "control",
    question: "Combien de diffuseurs plafonniers à jet hélicoïdal prévoit-on ?",
    keywords: "diffuseurs plafonniers hélicoïdal",
    expected: [
      {
        piece: "dpgf",
        passage: "Diffuseurs plafonniers à jet hélicoïdal",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G068",
    stratum: "control",
    question: "Pendant combien de temps les ventilateurs de désenfumage sont-ils garantis ?",
    keywords: "ventilateurs désenfumage garantis",
    expected: [
      {
        piece: "cctp",
        passage: "les ventilateurs de désenfumage sont garantis cinq ans.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G069",
    stratum: "control",
    question: "Quelle température extérieure de base en été retient-on ?",
    keywords: "température extérieure base été",
    expected: [
      {
        piece: "cctp",
        passage: "La température extérieure de base en été est de",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G070",
    stratum: "control",
    question: "Quelle classe de filtration pour l'air repris ?",
    keywords: "filtration air repris classe",
    expected: [
      {
        piece: "cctp",
        passage: "La filtration de l'air repris est de classe ePM10 50 %.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G071",
    stratum: "control",
    question: "Quelle vitesse dans les gaines principales retient la note de calcul ?",
    keywords: "vitesse gaines principales",
    expected: [
      {
        piece: "ndc-002",
        passage: "La vitesse retenue dans les gaines principales est de",
      },
      {
        piece: "cctp",
        passage: "La vitesse de l'air dans les gaines principales ne dépasse pas",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G072",
    stratum: "control",
    question: "Quel est le délai d'exécution des lots CVC et désenfumage ?",
    keywords: "délai exécution lots désenfumage",
    expected: [
      {
        piece: "ccap",
        passage:
          "Le délai d'exécution des lots CVC et désenfumage est de huit mois à compter de l'ordre de service.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G073",
    stratum: "control",
    question: "À combien est fixée la retenue de garantie du marché ?",
    keywords: "retenue garantie fixée marché",
    expected: [
      {
        piece: "ccap",
        passage: "La retenue de garantie est fixée",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G074",
    stratum: "control",
    question: "Combien d'exemplaires du dossier des ouvrages exécutés faut-il remettre ?",
    keywords: "dossier ouvrages exécutés exemplaires",
    expected: [
      {
        piece: "cctp",
        passage:
          "Le dossier des ouvrages exécutés est remis en trois exemplaires papier et un exemplaire numérique.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G075",
    stratum: "control",
    question: "Les essais de désenfumage ont lieu en présence de qui ?",
    keywords: "essais désenfumage présence bureau",
    expected: [
      {
        piece: "cctp",
        passage: "Les essais de désenfumage sont réalisés en présence du bureau de contrôle.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G076",
    stratum: "control",
    question: "Quel système de sécurité incendie assure la commande du désenfumage ?",
    keywords: "commande désenfumage système sécurité",
    expected: [
      {
        piece: "cctp",
        passage:
          "La commande du désenfumage est assurée par le système de sécurité incendie de catégorie A.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G077",
    stratum: "control",
    question: "Combien de semaines avant leur mise en œuvre remet-on les documents d'exécution ?",
    keywords: "documents exécution semaines titulaire",
    expected: [
      {
        piece: "ccap",
        passage:
          "Le titulaire remet ses documents d'exécution au maître d'œuvre au moins trois semaines avant leur mise en œuvre.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G078",
    stratum: "control",
    question: "Quel réarmement pour les volets de désenfumage ?",
    keywords: "volets désenfumage réarmement motorisé",
    expected: [
      {
        piece: "cctp",
        passage: "Les volets de désenfumage sont de classe E600 120 et sont à réarmement motorisé.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G079",
    stratum: "control",
    question: "Quel débit d'extraction de désenfumage pour la circulation du rez-de-chaussée ?",
    keywords: "débit extraction désenfumage rez-de-chaussée",
    expected: [
      {
        piece: "cctp",
        passage: "Le débit d'extraction de désenfumage de la circulation du rez-de-chaussée est de",
      },
      {
        piece: "cr-07",
        passage: "Le titulaire du lot désenfumage propose un débit d'extraction de",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G080",
    stratum: "control",
    question: "À quelle valeur la consigne de CO2 est-elle abaissée en salle de classe ?",
    keywords: "consigne CO2 abaissée classe",
    expected: [
      {
        piece: "fm-02",
        passage: "La consigne de CO2 en salle de classe est abaissée à 800 ppm.",
      },
    ],
    absent_terms: [],
  },
  {
    id: "G081",
    stratum: "absent",
    question: "Quelle est la puissance de la chaudière du bâtiment ?",
    keywords: "puissance chaudière bâtiment",
    expected: [],
    absent_terms: ["chaudière", "puissance"],
  },
  {
    id: "G082",
    stratum: "absent",
    question: "Quelle est la marque de la pompe de circulation ?",
    keywords: "marque pompe circulation",
    expected: [],
    absent_terms: ["pompe", "marque"],
  },
  {
    id: "G083",
    stratum: "absent",
    question: "Quel carrelage est prévu dans les locaux techniques ?",
    keywords: "carrelage locaux techniques",
    expected: [],
    absent_terms: ["carrelage"],
  },
  {
    id: "G084",
    stratum: "absent",
    question: "Quelle est la couleur de la peinture des gaines apparentes ?",
    keywords: "peinture couleur gaines apparentes",
    expected: [],
    absent_terms: ["peinture", "couleur"],
  },
  {
    id: "G085",
    stratum: "absent",
    question: "Quel est le montant des pénalités de retard ?",
    keywords: "pénalités retard montant",
    expected: [],
    absent_terms: ["pénalités", "retard"],
  },
  {
    id: "G086",
    stratum: "absent",
    question: "Qui est le titulaire du lot plomberie ?",
    keywords: "titulaire lot plomberie",
    expected: [],
    absent_terms: ["plomberie"],
  },
  {
    id: "G087",
    stratum: "absent",
    question: "Quelle est la puissance frigorifique du groupe froid ?",
    keywords: "puissance frigorifique groupe froid",
    expected: [],
    absent_terms: ["frigorifique", "froid"],
  },
  {
    id: "G088",
    stratum: "absent",
    question: "Quelle est la capacité de la cuve de fioul ?",
    keywords: "capacité cuve fioul",
    expected: [],
    absent_terms: ["cuve", "fioul"],
  },
  {
    id: "G089",
    stratum: "absent",
    question: "Quelle classe de réaction au feu pour les câbles ?",
    keywords: "réaction feu câbles",
    expected: [],
    absent_terms: ["câbles"],
  },
  {
    id: "G090",
    stratum: "absent",
    question: "Quel est le débit d'eau des sprinklers du gymnase ?",
    keywords: "sprinklers débit eau",
    expected: [],
    absent_terms: ["sprinklers"],
  },
  {
    id: "G091",
    stratum: "absent",
    question: "Quelle est la surface de la bibliothèque ?",
    keywords: "surface bibliothèque",
    expected: [],
    absent_terms: ["surface"],
  },
  {
    id: "G092",
    stratum: "absent",
    question: "Combien d'élèves sont prévus par classe ?",
    keywords: "élèves effectif classe",
    expected: [],
    absent_terms: ["élèves", "effectif"],
  },
  {
    id: "G093",
    stratum: "absent",
    question: "Quelles sont les dimensions de la chaufferie ?",
    keywords: "dimensions chaufferie",
    expected: [],
    absent_terms: ["chaufferie", "dimensions"],
  },
  {
    id: "G094",
    stratum: "absent",
    question: "Quels panneaux solaires sont prévus en toiture ?",
    keywords: "panneaux solaires toiture",
    expected: [],
    absent_terms: ["panneaux", "solaires"],
  },
  {
    id: "G095",
    stratum: "absent",
    question: "Qui assure le nettoyage des gaines à la fin du chantier ?",
    keywords: "nettoyage gaines chantier",
    expected: [],
    absent_terms: ["nettoyage"],
  },
  {
    id: "G096",
    stratum: "absent",
    question: "Quelle est la tension d'alimentation électrique des moteurs ?",
    keywords: "tension alimentation électrique",
    expected: [],
    absent_terms: ["tension", "électrique"],
  },
  {
    id: "G097",
    stratum: "absent",
    question: "Quel niveau de vibration est mesuré sur les machines ?",
    keywords: "niveau vibration machines",
    expected: [],
    absent_terms: ["vibration"],
  },
  {
    id: "G098",
    stratum: "absent",
    question: "Quand a lieu la prochaine réunion de coordination ?",
    keywords: "prochaine réunion coordination",
    expected: [],
    absent_terms: ["coordination", "prochaine"],
  },
  {
    id: "G099",
    stratum: "absent",
    question: "Quel est le coefficient de transmission des vitrages ?",
    keywords: "coefficient transmission vitrages",
    expected: [],
    absent_terms: ["coefficient", "vitrages"],
  },
  {
    id: "G100",
    stratum: "absent",
    question: "Quelles sont les canalisations d'eau glacée prévues ?",
    keywords: "canalisations eau glacée",
    expected: [],
    absent_terms: ["canalisations", "glacée"],
  },
  {
    id: "G101",
    stratum: "bait",
    question: "Quelle puissance électrique absorbe la CTA-01 ?",
    keywords: "puissance électrique CTA-01",
    expected: [],
    absent_terms: ["puissance", "électrique"],
  },
  {
    id: "G102",
    stratum: "bait",
    question: "Quel est le diamètre des gaines de ventilation ?",
    keywords: "diamètre gaines ventilation",
    expected: [],
    absent_terms: ["diamètre"],
  },
  {
    id: "G103",
    stratum: "bait",
    question: "Quelle hotte équipe la cuisine ?",
    keywords: "hotte cuisine",
    expected: [],
    absent_terms: ["hotte"],
  },
  {
    id: "G104",
    stratum: "bait",
    question: "Quelle vanne trois voies régule les batteries de la CTA-01 ?",
    keywords: "vanne trois voies batteries",
    expected: [],
    absent_terms: ["vanne", "batteries"],
  },
  {
    id: "G105",
    stratum: "bait",
    question: "Les filtres à charbon actif sont-ils prévus pour l'air neuf ?",
    keywords: "filtres charbon actif air",
    expected: [],
    absent_terms: ["charbon"],
  },
  {
    id: "G106",
    stratum: "bait",
    question: "Quelle densité de laine de roche pour l'isolant des gaines ?",
    keywords: "densité laine roche isolant",
    expected: [],
    absent_terms: ["laine", "densité"],
  },
  {
    id: "G107",
    stratum: "bait",
    question: "Quel calfeutrement des fourreaux aux traversées de parois ?",
    keywords: "calfeutrement fourreaux traversées",
    expected: [],
    absent_terms: ["calfeutrement", "fourreaux"],
  },
  {
    id: "G108",
    stratum: "bait",
    question: "Quelle est la durée de la garantie décennale ?",
    keywords: "garantie décennale durée",
    expected: [],
    absent_terms: ["décennale"],
  },
  {
    id: "G109",
    stratum: "bait",
    question: "La retenue de garantie peut-elle être remplacée par une caution bancaire ?",
    keywords: "retenue garantie caution bancaire",
    expected: [],
    absent_terms: ["caution", "bancaire"],
  },
  {
    id: "G110",
    stratum: "bait",
    question: "Quel protocole d'essai d'étanchéité à l'air des gaines ?",
    keywords: "protocole essai étanchéité gaines",
    expected: [],
    absent_terms: ["protocole"],
  },
  {
    id: "G111",
    stratum: "bait",
    question: "Quelle surface de cantonnement pour le désenfumage de la circulation ?",
    keywords: "cantonnement désenfumage circulation surface",
    expected: [],
    absent_terms: ["cantonnement"],
  },
  {
    id: "G112",
    stratum: "bait",
    question: "Quel plot antivibratile sous les ventilateurs de désenfumage ?",
    keywords: "plot antivibratile ventilateurs",
    expected: [],
    absent_terms: ["antivibratile", "plot"],
  },
  {
    id: "G113",
    stratum: "bait",
    question: "Quel anémostat équipe le restaurant scolaire ?",
    keywords: "anémostat restaurant scolaire",
    expected: [],
    absent_terms: ["anémostat"],
  },
  {
    id: "G114",
    stratum: "bait",
    question: "Quelle hygrométrie vise-t-on en salle de classe ?",
    keywords: "hygrométrie salle classe",
    expected: [],
    absent_terms: ["hygrométrie"],
  },
  {
    id: "G115",
    stratum: "bait",
    question: "Quelle puissance pour l'aérotherme du gymnase ?",
    keywords: "aérotherme gymnase puissance",
    expected: [],
    absent_terms: ["aérotherme", "puissance"],
  },
  {
    id: "G116",
    stratum: "bait",
    question: "Quel capteur de CO2 est prévu en salle de classe ?",
    keywords: "capteur CO2 salle classe",
    expected: [],
    absent_terms: ["capteur"],
  },
  {
    id: "G117",
    stratum: "bait",
    question: "Quel format de fichier pour le DOE numérique ?",
    keywords: "format fichier DOE numérique",
    expected: [],
    absent_terms: ["format", "fichier"],
  },
  {
    id: "G118",
    stratum: "bait",
    question: "Qui est le coordonnateur SPS du chantier ?",
    keywords: "coordonnateur SPS chantier",
    expected: [],
    absent_terms: ["coordonnateur", "SPS"],
  },
  {
    id: "G119",
    stratum: "bait",
    question: "Quels vestiaires du gymnase sont ventilés ?",
    keywords: "vestiaires gymnase ventilés",
    expected: [],
    absent_terms: ["vestiaires"],
  },
  {
    id: "G120",
    stratum: "bait",
    question: "Quel radiateur équipe l'infirmerie ?",
    keywords: "radiateur infirmerie",
    expected: [],
    absent_terms: ["radiateur"],
  },
];
