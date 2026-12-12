// Contradiction set of the retrieval bench (evals/RETRIEVAL.md, section 11): a fabricated project
// of its own and questions whose answer needs two passages that disagree. Written by a model of
// another family than the deployment's generation model, in a fresh session whose brief held
// only the format, the strata and the rules below; the session that changed the search wrote and
// edited no item and only runs the mechanical check. Frozen by
// evals/retrieval/contradictions/FROZEN.sha256 before any question or variant is generated for it.
// All content is invented: the building, the people, the companies and every value.

export const AUTHOR = "model:claude-sonnet-5-5";

export type PieceKey = string;

export type CorpusPiece = {
  key: PieceKey;
  kind: "cctp" | "ccap" | "change_order" | "meeting_minutes";
  /** Number printed beside a citation: CCTP number, change order number, minute number. */
  number: string;
  /** Effective date of a contract piece, acceptance date of a change order, meeting date. */
  date: string;
  sections: readonly { number: string; title: string; body: readonly string[] }[];
};

export type Stratum = "minute" | "change_order" | "ccap" | "one_piece" | "control";

/** One passage: a verbatim text inside exactly one section body line of the piece. */
export type Passage = { piece: PieceKey; passage: string };

export type ContradictionItem = {
  id: string;
  stratum: Stratum;
  /** For `minute` and `change_order`: whether the later piece names the subject in other words
   * than the question does. */
  wording: "same" | "different" | null;
  question: string;
  /** Every group must be sent for the item to count as found; any one passage of a group fills
   * it. Contradictions: two groups, the earlier side then the later one. `one_piece`: three groups
   * in one piece. `control`: one group. */
  groups: readonly (readonly Passage[])[];
};

export const STRATA: Record<Stratum, number> = {
  minute: 14,
  change_order: 14,
  ccap: 4,
  one_piece: 10,
  control: 10,
};

export const CORPUS: readonly CorpusPiece[] = [
  {
    key: "cctp",
    kind: "cctp",
    number: "CCTP CVC-DES",
    date: "2025-02-03",
    sections: [
      {
        number: "1.1",
        title: "Objet et limites de prestations",
        body: [
          "Le présent lot comprend la ventilation, le traitement d'air et le désenfumage de la médiathèque des Tilleuls (fictif).",
          "Il comprend la fourniture, la pose, le raccordement, les réglages et les essais de l'ensemble des équipements décrits.",
          "Le lot électricité fournit les alimentations jusqu'aux coffrets de puissance des équipements.",
          "Le lot plomberie fournit les évacuations de condensats jusqu'au réseau d'eaux usées le plus proche.",
          "Le lot gros œuvre réalise les réservations dans les dalles et les voiles.",
        ],
      },
      {
        number: "1.2",
        title: "Référentiel",
        body: [
          "Le titulaire applique les règles de l'art en vigueur à la date de signature du marché.",
          "Il signale par écrit toute incohérence relevée entre les plans et le présent document.",
          "Les prescriptions du présent document s'appliquent à l'ensemble des locaux du bâtiment.",
        ],
      },
      {
        number: "1.3",
        title: "Études et coordination",
        body: [
          "Le titulaire établit les plans d'exécution de son lot et les soumet au visa du maître d'œuvre.",
          "Les plans d'exécution sont établis à l'échelle 1/50 pour les locaux techniques.",
          "Les notes de calcul des débits et des pertes de charge sont jointes aux plans.",
          "Le titulaire participe aux réunions de synthèse organisées par le maître d'œuvre.",
          "Il reporte ses réseaux sur les plans de synthèse avant tout début de pose.",
        ],
      },
      {
        number: "1.4",
        title: "Fiches d'approbation",
        body: [
          "Chaque équipement fait l'objet d'une fiche d'approbation remise au maître d'œuvre avant commande.",
          "Les fiches de matériel sont remises pour approbation dans un délai de quinze jours calendaires à compter de l'ordre de service.",
          "Aucune commande n'est lancée avant le retour de la fiche visée.",
        ],
      },
      {
        number: "1.5",
        title: "Description du bâtiment",
        body: [
          "La médiathèque comprend un rez-de-chaussée, deux étages et un sous-sol partiel.",
          "Les locaux principaux sont la salle de lecture, l'espace jeunesse, l'auditorium, la salle d'exposition, le hall d'accueil, l'administration et la cafétéria.",
          "Le sous-sol abrite le local archives et un local technique.",
        ],
      },
      {
        number: "2.1",
        title: "Conditions de base",
        body: [
          "La température extérieure de base en hiver est de -7 °C.",
          "La température extérieure de base en été est de 34 °C.",
          "La température de consigne en hiver dans les bureaux de l'administration est de 20 °C.",
          "La température de consigne en été dans la salle de lecture est de 26 °C.",
          "Le local archives est maintenu entre 45 % et 55 % d'humidité relative.",
        ],
      },
      {
        number: "2.2",
        title: "Air neuf et occupation",
        body: [
          "Le débit d'air neuf est calculé sur la base de 18 m³/h par occupant.",
          "L'occupation de la salle de lecture est retenue à 160 personnes.",
          "L'occupation de l'auditorium est retenue à 120 personnes.",
        ],
      },
      {
        number: "2.3",
        title: "Niveaux acoustiques",
        body: [
          "Le niveau de pression acoustique dans l'auditorium ne dépasse pas 30 dB(A).",
          "Le niveau de pression acoustique dans la salle de lecture ne dépasse pas 38 dB(A).",
          "Les mesures sont réalisées équipements en fonctionnement nominal et locaux meublés.",
        ],
      },
      {
        number: "2.4",
        title: "Vitesses d'air",
        body: [
          "La vitesse maximale de l'air dans les gaines principales est limitée à 6 m/s.",
          "La vitesse de l'air au travers des grilles de transfert des bureaux est limitée à 2 m/s.",
          "La vitesse de l'air dans les locaux occupés reste inférieure à 0,2 m/s à 1,80 m du sol.",
        ],
      },
      {
        number: "3.1",
        title: "Généralités des centrales et prises d'air",
        body: [
          "Les centrales de traitement d'air sont de type double flux, à caissons modulaires à double peau.",
          "Chaque centrale est livrée avec un interrupteur de proximité cadenassable.",
          "La prise d'air neuf de la CTA-01 est protégée par une grille pare-pluie en aluminium.",
          "Les gaines de rejet en toiture sont réalisées en acier galvanisé.",
          "Les prises d'air neuf sont distantes d'au moins 8 m des rejets d'air vicié.",
          "Le rejet du ventilateur VED-01 est dirigé vers la toiture-terrasse par une gaine verticale.",
        ],
      },
      {
        number: "3.2",
        title: "CTA-01 de la salle de lecture",
        body: [
          "La CTA-01 dessert la salle de lecture.",
          "Le récupérateur de la CTA-01 est de type à plaques à contre-courant.",
          "La CTA-01 est asservie à une sonde de qualité d'air placée en reprise.",
        ],
      },
      {
        number: "3.3",
        title: "CTA-02 de l'espace jeunesse",
        body: [
          "La CTA-02 dessert l'espace jeunesse.",
          "La centrale CTA-02 de l'espace jeunesse assure un débit d'air neuf de 3 200 m³/h.",
          "Les ventilateurs de la CTA-02 sont équipés de moteurs à variation de vitesse par convertisseur de fréquence.",
        ],
      },
      {
        number: "3.4",
        title: "CTA-03 de l'auditorium et de l'exposition",
        body: [
          "La CTA-03 dessert l'auditorium et la salle d'exposition.",
          "Les batteries chaudes de la CTA-03 de l'auditorium sont alimentées en eau chaude à 60/40 °C.",
          "La CTA-03 de l'auditorium fonctionne jusqu'à 23 h les soirs d'événement.",
        ],
      },
      {
        number: "3.5",
        title: "CTA-04 de l'administration",
        body: [
          "La CTA-04 dessert les bureaux de l'administration.",
          "La CTA-04 de l'administration est installée dans le local technique du deuxième étage.",
          "La CTA-04 de l'administration est arrêtée le samedi.",
        ],
      },
      {
        number: "3.6",
        title: "CTA-05 de la cafétéria",
        body: [
          "La CTA-05 dessert la cafétéria.",
          "La CTA-05 est arrêtée avec un retard de 60 secondes pour permettre la fermeture des volets.",
          "La cafétéria est mise en légère dépression par rapport au hall d'accueil.",
        ],
      },
      {
        number: "3.7",
        title: "CTA-06 des ateliers",
        body: [
          "La CTA-06 dessert les ateliers et la salle de formation.",
          "La CTA-06 est équipée d'un registre d'air neuf motorisé à fermeture rapide.",
        ],
      },
      {
        number: "3.8",
        title: "Récupération d'énergie",
        body: [
          "Le rendement thermique minimal du récupérateur est de 70 % en conditions d'hiver.",
          "Le récupérateur de la CTA-06 est une batterie à eau glycolée en boucle.",
          "Les récupérateurs à plaques sont équipés d'un by-pass motorisé.",
        ],
      },
      {
        number: "3.9",
        title: "Production de froid",
        body: [
          "Les groupes de production de froid sont de type refroidi par air avec une puissance unitaire de 120 kW.",
          "Le réseau d'eau glacée est dimensionné pour un régime 7/12 °C.",
          "Les groupes sont posés sur des longrines avec des plots antivibratiles.",
        ],
      },
      {
        number: "4.1",
        title: "Débits de soufflage",
        body: [
          "Le débit de soufflage de la CTA-05 de la cafétéria est de 2 100 m³/h.",
          "Le débit de soufflage de la CTA-06 est de 1 800 m³/h.",
          "Le débit de soufflage de la CTA-04 est de 4 200 m³/h.",
        ],
      },
      {
        number: "4.2",
        title: "Extraction et équilibrage",
        body: [
          "L'extraction des sanitaires est assurée par le ventilateur VED-01 d'un débit de 1 500 m³/h.",
          "L'extraction du local de reprographie est dimensionnée pour un débit de 450 m³/h.",
          "Le ventilateur VED-02 extrait l'air de la cuisine de la cafétéria à 1 200 m³/h.",
          "Chaque branche est équipée d'un registre de réglage permettant l'équilibrage.",
          "Les débits mesurés sont reportés dans un tableau de réception signé.",
        ],
      },
      {
        number: "4.3",
        title: "Débits de désenfumage",
        body: [
          "Le caisson CD-02 du local archives extrait un débit de 4 000 m³/h.",
          "Le caisson CD-01 extrait un débit de 9 000 m³/h.",
        ],
      },
      {
        number: "5.1",
        title: "Gaines rectangulaires",
        body: [
          "Les gaines rectangulaires sont en tôle d'acier galvanisé.",
          "Les gaines sont raccordées par cadres à brides avec joint d'étanchéité.",
          "Les coudes de grande dimension sont équipés d'aubes de guidage.",
        ],
      },
      {
        number: "5.2",
        title: "Gaines circulaires",
        body: [
          "Les gaines circulaires apparentes sont en acier galvanisé à agrafage hélicoïdal.",
          "La distance maximale entre deux supports de gaine circulaire est de 2,5 m.",
          "Les piquages sont réalisés par des manchons à joint à lèvre.",
        ],
      },
      {
        number: "5.3",
        title: "Calorifuge",
        body: [
          "Le calorifuge des gaines d'air neuf en faux plafond a une épaisseur de 30 mm.",
          "Les gaines d'air extérieur en toiture sont protégées par une tôle d'aluminium.",
          "Le calorifuge est posé avec pare-vapeur continu sur les gaines froides.",
          "Les canalisations d'eau glacée sont isolées par une gaine en mousse élastomère de 19 mm d'épaisseur.",
        ],
      },
      {
        number: "5.4",
        title: "Finitions apparentes",
        body: [
          "Dans la cafétéria, les gaines apparentes sont réalisées en acier inoxydable brossé.",
          "Les gaines apparentes de l'auditorium sont peintes en noir mat.",
        ],
      },
      {
        number: "6.1",
        title: "Classes de filtration",
        body: [
          "La filtration finale de la centrale de la salle de lecture est de classe F7.",
          "La filtration de la CTA-05 est assurée par un filtre à poches de classe F7 en finale.",
          "Les préfiltres sont de classe G4.",
        ],
      },
      {
        number: "6.2",
        title: "Maintenance et encrassement",
        body: [
          "La maintenance préventive des filtres est effectuée tous les trois mois pendant l'année de parfait achèvement.",
          "Les filtres usagés sont évacués par le titulaire vers une filière agréée.",
          "Un jeu de filtres de rechange est remis au maître d'ouvrage à la réception.",
          "Chaque étage de filtration est équipé d'un manomètre différentiel.",
          "L'alarme de filtre encrassé est remontée à la GTB.",
        ],
      },
      {
        number: "7.1",
        title: "Locaux techniques du sous-sol",
        body: [
          "La CTA-05 est installée dans le local technique du sous-sol.",
          "La pompe de circulation du réseau d'eau glacée est doublée avec basculement automatique.",
          "Le local technique du sous-sol est accessible par un monte-charge.",
        ],
      },
      {
        number: "7.2",
        title: "Étages, combles et toiture",
        body: [
          "Le caisson de désenfumage CD-01 est installé en terrasse technique au niveau R+2.",
          "Le ventilateur VED-01 est installé dans les combles, au-dessus des sanitaires du premier étage.",
          "La CTA-06 est installée dans le local des ateliers au premier étage.",
          "Chaque équipement dispose d'un espace libre d'au moins 0,8 m pour la maintenance.",
          "Les trappes de visite sont prévues à chaque registre et à chaque clapet.",
        ],
      },
      {
        number: "8.1",
        title: "Bouches et diffuseurs de soufflage",
        body: [
          "Les bouches de soufflage de la salle d'exposition sont à débit variable pilotées par sonde de CO2.",
          "Les diffuseurs de la salle de lecture sont à effet induit.",
          "Dans l'espace jeunesse, les gaines apparentes sont laquées en blanc en usine.",
        ],
      },
      {
        number: "8.2",
        title: "Reprise, transfert et repérage",
        body: [
          "Les grilles de reprise sont placées en partie haute des locaux.",
          "Les transferts d'air entre bureaux se font par des grilles acoustiques.",
          "Les bouches d'extraction des sanitaires sont à débit constant autoréglable.",
          "Les registres d'équilibrage sont repérés par des étiquettes gravées fixées sur la gaine.",
        ],
      },
      {
        number: "9.1",
        title: "Architecture de la régulation",
        body: [
          "La liaison entre les automates de régulation et la GTB est réalisée en bus Modbus.",
          "Chaque centrale est pilotée par un automate dédié placé dans son armoire de commande.",
        ],
      },
      {
        number: "9.2",
        title: "Fonctions et programmation horaire",
        body: [
          "La régulation maintient la température de soufflage par action sur les batteries.",
          "Les sondes de température extérieure sont installées en façade nord à l'abri du rayonnement solaire.",
          "Les centrales fonctionnent de 7 h à 20 h du lundi au samedi.",
        ],
      },
      {
        number: "9.3",
        title: "Historique des mesures",
        body: [
          "La GTB archive les mesures pendant douze mois.",
          "Les courbes de tendance sont consultables sur le poste de supervision du maître d'ouvrage.",
        ],
      },
      {
        number: "9.4",
        title: "Alarmes",
        body: [
          "Un défaut de ventilateur est signalé à la GTB avec horodatage.",
          "Les alarmes sont classées par niveau de priorité.",
        ],
      },
      {
        number: "10.1",
        title: "Isolation vibratoire et silencieux",
        body: [
          "Les ventilateurs sont montés sur plots antivibratiles à déformation contrôlée.",
          "Les raccordements aux gaines se font par manchettes souples.",
          "Le silencieux au soufflage de la CTA-02 est un modèle à baffles de 1 200 mm de longueur.",
          "Les silencieux de la CTA-04 sont à baffles de 900 mm.",
        ],
      },
      {
        number: "11.1",
        title: "Clapets coupe-feu",
        body: [
          "Les clapets coupe-feu des gaines de la salle de lecture sont à fermeture par fusible thermique à 72 °C.",
          "Les clapets coupe-feu des gaines de la CTA-04 ont une durée de résistance au feu de 1 heure.",
          "Chaque clapet coupe-feu est accessible par une trappe de visite.",
        ],
      },
      {
        number: "11.2",
        title: "Traversées de parois",
        body: [
          "Les traversées de parois coupe-feu sont rebouchées avec un matériau de résistance équivalente.",
          "Les fourreaux sont repérés par une étiquette indiquant la durée de résistance de la paroi.",
        ],
      },
      {
        number: "11.3",
        title: "Arrêt des centrales à l'alarme",
        body: [
          "Dès l'alarme incendie, toutes les centrales de traitement d'air sont arrêtées.",
          "L'arrêt est commandé par un contact sec issu de l'unité de signalisation.",
        ],
      },
      {
        number: "12.1",
        title: "Principe et hall d'accueil",
        body: [
          "Le désenfumage du bâtiment est assuré par un ensemble de caissons d'extraction et d'exutoires naturels.",
          "Le hall d'accueil est désenfumé par deux exutoires en toiture.",
          "Les exutoires sont commandés par un dispositif manuel placé à proximité de l'entrée principale.",
        ],
      },
      {
        number: "12.2",
        title: "Conduits et amenées d'air",
        body: [
          "Les conduits de désenfumage collectifs sont réalisés en plaques de silicate de calcium.",
          "Les conduits sont suspendus par des fixations adaptées à la durée de résistance au feu requise.",
          "L'amenée d'air du désenfumage de l'escalier ouest se fait par une bouche de 0,8 m² de section libre.",
          "Seule la CTA-03 de l'auditorium assure l'amenée d'air de compensation pendant le désenfumage de la salle.",
        ],
      },
      {
        number: "12.3",
        title: "Local archives",
        body: [
          "Le local archives du sous-sol est désenfumé par le caisson CD-02.",
          "Le local archives est séparé du reste du sous-sol par une paroi coupe-feu.",
        ],
      },
      {
        number: "12.4",
        title: "Commande et report",
        body: [
          "Le coffret de commande du désenfumage est situé dans le local sécurité au rez-de-chaussée.",
          "La commande manuelle du désenfumage du local archives est placée à l'entrée du sous-sol.",
          "Chaque commande manuelle est repérée par une plaque normalisée de couleur rouge.",
        ],
      },
      {
        number: "13.1",
        title: "Essais de fonctionnement",
        body: [
          "Les essais de fonctionnement du désenfumage sont répétés chaque semestre pendant la période de garantie.",
          "L'essai d'étanchéité aéraulique porte sur 20 % du linéaire de gaines.",
          "Un procès-verbal d'essai est établi pour chaque centrale.",
        ],
      },
      {
        number: "13.2",
        title: "Mesures de débit",
        body: [
          "Les essais de réception portent sur la mesure du débit de chaque bouche de soufflage et d'extraction.",
          "Les instruments de mesure sont étalonnés et leur certificat est joint au procès-verbal.",
        ],
      },
      {
        number: "13.3",
        title: "Exceptions de mesure",
        body: [
          "Les bouches de moins de 50 m³/h ne sont pas mesurées individuellement.",
          "Ces bouches sont contrôlées par sondage sur un échantillon de dix pour cent.",
        ],
      },
      {
        number: "13.4",
        title: "Préavis et auditorium",
        body: [
          "Le titulaire prévient le maître d'œuvre au moins quarante-huit heures avant les essais de réception.",
          "Les mesures de débit de l'auditorium sont faites salle vide et portes fermées.",
        ],
      },
      {
        number: "14.1",
        title: "Documents à remettre et formation",
        body: [
          "Le dossier des ouvrages exécutés est remis en deux exemplaires papier et une copie numérique.",
          "Les plans de recollement sont remis dix jours avant la réception.",
          "Il comprend les notices de maintenance, les schémas de principe et les certificats des matériels.",
          "Le titulaire forme le personnel d'exploitation pendant une demi-journée.",
        ],
      },
      {
        number: "15.1",
        title: "Garanties",
        body: [
          "Les équipements bénéficient de la garantie de parfait achèvement d'un an à compter de la réception.",
          "Les ventilateurs sont garantis deux ans contre les défauts de fabrication.",
          "Le titulaire propose un contrat d'entretien optionnel.",
        ],
      },
    ],
  },
  {
    key: "ccap",
    kind: "ccap",
    number: "CCAP CVC-DES",
    date: "2025-02-03",
    sections: [
      {
        number: "1",
        title: "Objet du marché",
        body: [
          "Le présent CCAP complète les conditions générales du marché du lot ventilation et désenfumage.",
          "Il s'applique à la médiathèque des Tilleuls (fictif).",
        ],
      },
      {
        number: "2",
        title: "Délais d'exécution",
        body: [
          "Le délai d'exécution du lot est de huit mois à compter de l'ordre de service de démarrage.",
          "Le calendrier détaillé est établi par le maître d'œuvre.",
        ],
      },
      {
        number: "3",
        title: "Documents à remettre",
        body: [
          "Les fiches de matériel sont remises pour approbation dans un délai de dix jours ouvrés à compter de l'ordre de service.",
          "Le dossier des ouvrages exécutés est remis en trois exemplaires papier et une copie numérique.",
          "Les plans de recollement sont remis au plus tard trente jours après la réception.",
        ],
      },
      {
        number: "4",
        title: "Pénalités",
        body: [
          "Les pénalités de retard sont appliquées par jour calendaire de retard sans mise en demeure préalable.",
          "Le taux des pénalités est fixé à l'acte d'engagement.",
        ],
      },
      {
        number: "5",
        title: "Ordre de priorité des pièces",
        body: [
          "En cas de contradiction entre les pièces, le CCAP prévaut sur le CCTP.",
          "Les plans sont de rang inférieur au CCTP.",
        ],
      },
      {
        number: "6",
        title: "Essais et réception",
        body: [
          "Le titulaire prévient le maître d'œuvre au moins cinq jours ouvrés avant les essais de réception.",
          "La réception est prononcée par le maître d'ouvrage sur proposition du maître d'œuvre.",
        ],
      },
      {
        number: "7",
        title: "Sous-traitance",
        body: [
          "Toute sous-traitance est déclarée au maître d'ouvrage avant le début de la prestation.",
        ],
      },
      {
        number: "8",
        title: "Retenue de garantie",
        body: [
          "Une retenue de garantie est prélevée sur chaque acompte selon les modalités de l'acte d'engagement.",
        ],
      },
    ],
  },
  {
    key: "fm-01",
    kind: "change_order",
    number: "FM-01",
    date: "2025-05-20",
    sections: [
      {
        number: "1",
        title: "Objet",
        body: [
          "Le présent ordre de modification est accepté par le maître d'ouvrage et vaut avenant technique au CCTP.",
          "Il modifie six points du CCTP du lot ventilation et désenfumage.",
        ],
      },
      {
        number: "2",
        title: "Désenfumage et gaines",
        body: [
          "Les conduits de désenfumage collectifs sont réalisés en tôle d'acier galvanisé, le silicate de calcium n'étant plus retenu.",
          "La distance maximale entre deux supports de gaine circulaire est portée à 3 m.",
          "Le motif est une contrainte d'approvisionnement signalée par le fabricant.",
        ],
      },
      {
        number: "3",
        title: "Équipements",
        body: [
          "Le régime d'eau de la batterie chaude de la centrale de l'auditorium est ramené à 55/35 °C.",
          "L'extraction du local de reprographie est dimensionnée pour un débit de 600 m³/h.",
          "Le piège à son au soufflage de la centrale de l'espace jeunesse est ramené à 900 mm.",
          "Un compteur d'énergie thermique est ajouté sur le départ eau chaude de la CTA-04.",
          "Cette modification répond à une demande d'exploitation du maître d'ouvrage.",
        ],
      },
    ],
  },
  {
    key: "fm-02",
    kind: "change_order",
    number: "FM-02",
    date: "2025-07-15",
    sections: [
      {
        number: "1",
        title: "Objet",
        body: [
          "Le présent ordre de modification est accepté par le maître d'ouvrage après avis du maître d'œuvre.",
          "Il modifie cinq points du CCTP du lot ventilation et désenfumage.",
        ],
      },
      {
        number: "2",
        title: "Centrales de traitement d'air",
        body: [
          "La prise d'air extérieur de la centrale de la salle de lecture est protégée par un auvent à lames en acier inoxydable.",
          "Le groupe de traitement d'air des bureaux est posé en toiture, dans un caisson insonorisé.",
          "Les moteurs des ventilateurs de la centrale de l'espace jeunesse sont de technologie EC à commutation électronique.",
          "Le motif est la réduction de la consommation électrique demandée par le maître d'ouvrage.",
        ],
      },
      {
        number: "3",
        title: "Désenfumage et maintenance",
        body: [
          "L'amenée d'air du désenfumage de l'escalier ouest se fait par une bouche de 1,2 m² de section libre.",
          "La maintenance préventive des filtres est effectuée tous les deux mois pendant l'année de parfait achèvement.",
        ],
      },
    ],
  },
  {
    key: "fm-03",
    kind: "change_order",
    number: "FM-03",
    date: "2025-09-16",
    sections: [
      {
        number: "1",
        title: "Objet",
        body: [
          "Le présent ordre de modification est accepté par le maître d'ouvrage.",
          "Il modifie cinq points du CCTP du lot ventilation et désenfumage.",
        ],
      },
      {
        number: "2",
        title: "Réseaux et régulation",
        body: [
          "La vitesse de l'air au travers des grilles de transfert des bureaux est limitée à 1,5 m/s.",
          "Le superviseur de bâtiment est relié aux régulateurs par un réseau Ethernet.",
          "Le motif est l'harmonisation avec le réseau informatique du maître d'ouvrage.",
        ],
      },
      {
        number: "3",
        title: "Protection incendie et essais",
        body: [
          "Les clapets coupe-feu des gaines de la CTA-04 ont une durée de résistance au feu de 2 heures.",
          "Le contrôle de fuites des conduits portera sur 10 % de leur longueur.",
          "Le délai de livraison de la CTA-06 est allongé de trois semaines.",
        ],
      },
    ],
  },
  {
    key: "cr-03",
    kind: "meeting_minutes",
    number: "CR-03",
    date: "2025-04-15",
    sections: [
      {
        number: "1",
        title: "Avancement du chantier",
        body: [
          "Le maître d'œuvre constate que le gros œuvre du sous-sol est terminé.",
          "Le titulaire du lot CVC a commencé la fabrication des gaines en atelier.",
        ],
      },
      {
        number: "2",
        title: "Décisions techniques du lot CVC",
        body: [
          "La filtration finale de la centrale de la salle de lecture est portée en classe F9 à la demande du maître d'ouvrage.",
          "Les CF de la salle de lecture sont équipés d'un déclencheur motorisé à réarmement à distance, avec une sonde à 70 °C.",
          "Les gaines de rejet en toiture sont réalisées en acier inoxydable après accord du maître d'œuvre.",
        ],
      },
      {
        number: "3",
        title: "Planning",
        body: [
          "Le maître d'œuvre rappelle que la fin des cloisons du premier étage est prévue début mai.",
          "Le titulaire du lot CVC alerte sur le retard de livraison des clapets.",
        ],
      },
      {
        number: "4",
        title: "Divers",
        body: ["Le coordonnateur sécurité demande le balisage des trémies ouvertes."],
      },
    ],
  },
  {
    key: "cr-04",
    kind: "meeting_minutes",
    number: "CR-04",
    date: "2025-06-10",
    sections: [
      {
        number: "1",
        title: "Avancement du chantier",
        body: [
          "Le titulaire du lot CVC a posé les gaines principales du rez-de-chaussée.",
          "Le maître d'œuvre signale que le calfeutrement des façades prend du retard.",
        ],
      },
      {
        number: "2",
        title: "Décisions techniques du lot CVC",
        body: [
          "Le ventilateur d'extraction de fumée principal est posé en combles, côté nord, et non plus en terrasse.",
          "Les essais de fonctionnement du désenfumage sont répétés chaque trimestre pendant la période de garantie.",
          "La CTA-02 est réglée à 2 800 m³/h d'air neuf.",
          "Le calorifuge des gaines d'air neuf en faux plafond a une épaisseur de 40 mm.",
        ],
      },
      {
        number: "3",
        title: "Coordination",
        body: [
          "Le maître d'œuvre indique que la grue à tour sera démontée le 18 juin.",
          "Le lot plomberie libère le local technique du sous-sol à la fin du mois.",
        ],
      },
      {
        number: "4",
        title: "Planning",
        body: ["Le maître d'œuvre maintient la date de livraison du bâtiment à la fin de l'année."],
      },
    ],
  },
  {
    key: "cr-05",
    kind: "meeting_minutes",
    number: "CR-05",
    date: "2025-08-26",
    sections: [
      {
        number: "1",
        title: "Décisions techniques du lot CVC",
        body: [
          "Les VAV de l'exposition sont pilotés par un détecteur de présence.",
          "Le niveau de pression acoustique dans l'auditorium est admis jusqu'à 35 dB(A).",
          "Le CMSI est déplacé dans le hall d'accueil, derrière le comptoir.",
        ],
      },
      {
        number: "2",
        title: "Planning",
        body: [
          "Le maître d'œuvre demande un recalage du planning des essais après la pose des faux plafonds.",
          "Le titulaire du lot CVC confirme le renfort de son équipe de pose.",
        ],
      },
      {
        number: "3",
        title: "Accès au chantier",
        body: [
          "Le titulaire du lot CVC demande un accès au monte-charge entre 6 h 30 et 8 h pour la livraison des centrales.",
          "Le maître d'œuvre accepte ce créneau pour les trois semaines à venir.",
        ],
      },
      {
        number: "4",
        title: "Divers",
        body: ["Le maître d'ouvrage demande le nettoyage quotidien des accès piétons."],
      },
    ],
  },
  {
    key: "cr-06",
    kind: "meeting_minutes",
    number: "CR-06",
    date: "2025-10-14",
    sections: [
      {
        number: "1",
        title: "Décisions techniques du lot CVC",
        body: [
          "La vitesse maximale de l'air dans les gaines principales est portée à 8 m/s.",
          "Le hall d'accueil reçoit trois lanterneaux de désenfumage.",
          "La température de consigne en hiver dans les bureaux de l'administration est ramenée à 19 °C.",
          "L'échangeur de la CTA-01 est une roue hygroscopique.",
        ],
      },
      {
        number: "2",
        title: "Planning",
        body: [
          "La mise en service du désenfumage est planifiée la semaine 44.",
          "Le maître d'œuvre fixe la visite préalable à la réception à la mi-novembre.",
        ],
      },
      {
        number: "3",
        title: "Divers",
        body: ["Le maître d'ouvrage rappelle que les abords seront engazonnés au printemps."],
      },
    ],
  },
];

export const ITEMS: readonly ContradictionItem[] = [
  {
    id: "K001",
    stratum: "minute",
    wording: "same",
    question: "Quelle classe de filtration finale pour la centrale de la salle de lecture ?",
    groups: [
      [
        {
          piece: "cctp",
          passage: "La filtration finale de la centrale de la salle de lecture est de classe F7.",
        },
      ],
      [
        {
          piece: "cr-03",
          passage:
            "La filtration finale de la centrale de la salle de lecture est portée en classe F9 à la demande du maître d'ouvrage.",
        },
      ],
    ],
  },
  {
    id: "K002",
    stratum: "minute",
    wording: "different",
    question: "Quel déclenchement équipe les clapets coupe-feu de la salle de lecture ?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "Les clapets coupe-feu des gaines de la salle de lecture sont à fermeture par fusible thermique à 72 °C.",
        },
      ],
      [
        {
          piece: "cr-03",
          passage:
            "Les CF de la salle de lecture sont équipés d'un déclencheur motorisé à réarmement à distance, avec une sonde à 70 °C.",
        },
      ],
    ],
  },
  {
    id: "K003",
    stratum: "minute",
    wording: "same",
    question: "En quel matériau sont réalisées les gaines de rejet en toiture ?",
    groups: [
      [
        {
          piece: "cctp",
          passage: "Les gaines de rejet en toiture sont réalisées en acier galvanisé.",
        },
      ],
      [
        {
          piece: "cr-03",
          passage:
            "Les gaines de rejet en toiture sont réalisées en acier inoxydable après accord du maître d'œuvre.",
        },
      ],
    ],
  },
  {
    id: "K004",
    stratum: "minute",
    wording: "different",
    question: "Où est installé le caisson de désenfumage CD-01 ?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "Le caisson de désenfumage CD-01 est installé en terrasse technique au niveau R+2.",
        },
      ],
      [
        {
          piece: "cr-04",
          passage:
            "Le ventilateur d'extraction de fumée principal est posé en combles, côté nord, et non plus en terrasse.",
        },
      ],
    ],
  },
  {
    id: "K005",
    stratum: "minute",
    wording: "same",
    question: "À quelle fréquence répète-t-on les essais du désenfumage pendant la garantie ?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "Les essais de fonctionnement du désenfumage sont répétés chaque semestre pendant la période de garantie.",
        },
      ],
      [
        {
          piece: "cr-04",
          passage:
            "Les essais de fonctionnement du désenfumage sont répétés chaque trimestre pendant la période de garantie.",
        },
      ],
    ],
  },
  {
    id: "K006",
    stratum: "minute",
    wording: "different",
    question: "Quel est le débit d'air neuf de la centrale de l'espace jeunesse ?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "La centrale CTA-02 de l'espace jeunesse assure un débit d'air neuf de 3 200 m³/h.",
        },
      ],
      [{ piece: "cr-04", passage: "La CTA-02 est réglée à 2 800 m³/h d'air neuf." }],
    ],
  },
  {
    id: "K007",
    stratum: "minute",
    wording: "same",
    question: "Quelle épaisseur de calorifuge pour les gaines d'air neuf en faux plafond ?",
    groups: [
      [
        {
          piece: "cctp",
          passage: "Le calorifuge des gaines d'air neuf en faux plafond a une épaisseur de 30 mm.",
        },
      ],
      [
        {
          piece: "cr-04",
          passage: "Le calorifuge des gaines d'air neuf en faux plafond a une épaisseur de 40 mm.",
        },
      ],
    ],
  },
  {
    id: "K008",
    stratum: "minute",
    wording: "different",
    question: "Comment sont pilotées les bouches de soufflage de la salle d'exposition ?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "Les bouches de soufflage de la salle d'exposition sont à débit variable pilotées par sonde de CO2.",
        },
      ],
      [
        {
          piece: "cr-05",
          passage: "Les VAV de l'exposition sont pilotés par un détecteur de présence.",
        },
      ],
    ],
  },
  {
    id: "K009",
    stratum: "minute",
    wording: "same",
    question: "Quel niveau de pression acoustique maximal dans l'auditorium ?",
    groups: [
      [
        {
          piece: "cctp",
          passage: "Le niveau de pression acoustique dans l'auditorium ne dépasse pas 30 dB(A).",
        },
      ],
      [
        {
          piece: "cr-05",
          passage: "Le niveau de pression acoustique dans l'auditorium est admis jusqu'à 35 dB(A).",
        },
      ],
    ],
  },
  {
    id: "K010",
    stratum: "minute",
    wording: "different",
    question: "Où se trouve le coffret de commande du désenfumage ?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "Le coffret de commande du désenfumage est situé dans le local sécurité au rez-de-chaussée.",
        },
      ],
      [
        {
          piece: "cr-05",
          passage: "Le CMSI est déplacé dans le hall d'accueil, derrière le comptoir.",
        },
      ],
    ],
  },
  {
    id: "K011",
    stratum: "minute",
    wording: "same",
    question: "Quelle vitesse maximale de l'air dans les gaines principales ?",
    groups: [
      [
        {
          piece: "cctp",
          passage: "La vitesse maximale de l'air dans les gaines principales est limitée à 6 m/s.",
        },
      ],
      [
        {
          piece: "cr-06",
          passage: "La vitesse maximale de l'air dans les gaines principales est portée à 8 m/s.",
        },
      ],
    ],
  },
  {
    id: "K012",
    stratum: "minute",
    wording: "different",
    question: "Combien d'exutoires assurent le désenfumage du hall d'accueil ?",
    groups: [
      [
        {
          piece: "cctp",
          passage: "Le hall d'accueil est désenfumé par deux exutoires en toiture.",
        },
      ],
      [{ piece: "cr-06", passage: "Le hall d'accueil reçoit trois lanterneaux de désenfumage." }],
    ],
  },
  {
    id: "K013",
    stratum: "minute",
    wording: "same",
    question: "Quelle température de consigne en hiver pour les bureaux de l'administration ?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "La température de consigne en hiver dans les bureaux de l'administration est de 20 °C.",
        },
      ],
      [
        {
          piece: "cr-06",
          passage:
            "La température de consigne en hiver dans les bureaux de l'administration est ramenée à 19 °C.",
        },
      ],
    ],
  },
  {
    id: "K014",
    stratum: "minute",
    wording: "different",
    question: "Quel type de récupérateur de chaleur équipe la centrale de la salle de lecture ?",
    groups: [
      [
        {
          piece: "cctp",
          passage: "Le récupérateur de la CTA-01 est de type à plaques à contre-courant.",
        },
      ],
      [{ piece: "cr-06", passage: "L'échangeur de la CTA-01 est une roue hygroscopique." }],
    ],
  },
  {
    id: "K015",
    stratum: "change_order",
    wording: "same",
    question: "En quel matériau sont les conduits de désenfumage collectifs ?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "Les conduits de désenfumage collectifs sont réalisés en plaques de silicate de calcium.",
        },
      ],
      [
        {
          piece: "fm-01",
          passage:
            "Les conduits de désenfumage collectifs sont réalisés en tôle d'acier galvanisé, le silicate de calcium n'étant plus retenu.",
        },
      ],
    ],
  },
  {
    id: "K016",
    stratum: "change_order",
    wording: "different",
    question: "Quel régime d'eau alimente les batteries chaudes de la CTA-03 ?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "Les batteries chaudes de la CTA-03 de l'auditorium sont alimentées en eau chaude à 60/40 °C.",
        },
      ],
      [
        {
          piece: "fm-01",
          passage:
            "Le régime d'eau de la batterie chaude de la centrale de l'auditorium est ramené à 55/35 °C.",
        },
      ],
    ],
  },
  {
    id: "K017",
    stratum: "change_order",
    wording: "same",
    question: "Quel débit d'extraction pour le local de reprographie ?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "L'extraction du local de reprographie est dimensionnée pour un débit de 450 m³/h.",
        },
      ],
      [
        {
          piece: "fm-01",
          passage:
            "L'extraction du local de reprographie est dimensionnée pour un débit de 600 m³/h.",
        },
      ],
    ],
  },
  {
    id: "K018",
    stratum: "change_order",
    wording: "different",
    question: "Quelle longueur de silencieux au soufflage de la CTA-02 ?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "Le silencieux au soufflage de la CTA-02 est un modèle à baffles de 1 200 mm de longueur.",
        },
      ],
      [
        {
          piece: "fm-01",
          passage:
            "Le piège à son au soufflage de la centrale de l'espace jeunesse est ramené à 900 mm.",
        },
      ],
    ],
  },
  {
    id: "K019",
    stratum: "change_order",
    wording: "same",
    question: "Quelle distance maximale entre deux supports de gaine circulaire ?",
    groups: [
      [
        {
          piece: "cctp",
          passage: "La distance maximale entre deux supports de gaine circulaire est de 2,5 m.",
        },
      ],
      [
        {
          piece: "fm-01",
          passage: "La distance maximale entre deux supports de gaine circulaire est portée à 3 m.",
        },
      ],
    ],
  },
  {
    id: "K020",
    stratum: "change_order",
    wording: "different",
    question: "Quel dispositif et quel matériau protègent la prise d'air neuf de la CTA-01 ?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "La prise d'air neuf de la CTA-01 est protégée par une grille pare-pluie en aluminium.",
        },
      ],
      [
        {
          piece: "fm-02",
          passage:
            "La prise d'air extérieur de la centrale de la salle de lecture est protégée par un auvent à lames en acier inoxydable.",
        },
      ],
    ],
  },
  {
    id: "K021",
    stratum: "change_order",
    wording: "same",
    question: "Quelle section libre pour l'amenée d'air de l'escalier ouest en désenfumage ?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "L'amenée d'air du désenfumage de l'escalier ouest se fait par une bouche de 0,8 m² de section libre.",
        },
      ],
      [
        {
          piece: "fm-02",
          passage:
            "L'amenée d'air du désenfumage de l'escalier ouest se fait par une bouche de 1,2 m² de section libre.",
        },
      ],
    ],
  },
  {
    id: "K022",
    stratum: "change_order",
    wording: "different",
    question: "Où est installée la CTA-04 de l'administration ?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "La CTA-04 de l'administration est installée dans le local technique du deuxième étage.",
        },
      ],
      [
        {
          piece: "fm-02",
          passage:
            "Le groupe de traitement d'air des bureaux est posé en toiture, dans un caisson insonorisé.",
        },
      ],
    ],
  },
  {
    id: "K023",
    stratum: "change_order",
    wording: "same",
    question:
      "Quelle fréquence de maintenance préventive des filtres pendant l'année de parfait achèvement ?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "La maintenance préventive des filtres est effectuée tous les trois mois pendant l'année de parfait achèvement.",
        },
      ],
      [
        {
          piece: "fm-02",
          passage:
            "La maintenance préventive des filtres est effectuée tous les deux mois pendant l'année de parfait achèvement.",
        },
      ],
    ],
  },
  {
    id: "K024",
    stratum: "change_order",
    wording: "different",
    question: "Quels moteurs équipent les ventilateurs de la CTA-02 ?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "Les ventilateurs de la CTA-02 sont équipés de moteurs à variation de vitesse par convertisseur de fréquence.",
        },
      ],
      [
        {
          piece: "fm-02",
          passage:
            "Les moteurs des ventilateurs de la centrale de l'espace jeunesse sont de technologie EC à commutation électronique.",
        },
      ],
    ],
  },
  {
    id: "K025",
    stratum: "change_order",
    wording: "same",
    question: "Quelle vitesse d'air maximale dans les grilles de transfert des bureaux ?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "La vitesse de l'air au travers des grilles de transfert des bureaux est limitée à 2 m/s.",
        },
      ],
      [
        {
          piece: "fm-03",
          passage:
            "La vitesse de l'air au travers des grilles de transfert des bureaux est limitée à 1,5 m/s.",
        },
      ],
    ],
  },
  {
    id: "K026",
    stratum: "change_order",
    wording: "different",
    question: "Quel protocole relie les automates de régulation à la GTB ?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "La liaison entre les automates de régulation et la GTB est réalisée en bus Modbus.",
        },
      ],
      [
        {
          piece: "fm-03",
          passage: "Le superviseur de bâtiment est relié aux régulateurs par un réseau Ethernet.",
        },
      ],
    ],
  },
  {
    id: "K027",
    stratum: "change_order",
    wording: "same",
    question: "Quelle résistance au feu pour les clapets coupe-feu de la CTA-04 ?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "Les clapets coupe-feu des gaines de la CTA-04 ont une durée de résistance au feu de 1 heure.",
        },
      ],
      [
        {
          piece: "fm-03",
          passage:
            "Les clapets coupe-feu des gaines de la CTA-04 ont une durée de résistance au feu de 2 heures.",
        },
      ],
    ],
  },
  {
    id: "K028",
    stratum: "change_order",
    wording: "different",
    question: "Sur quelle proportion du réseau porte l'essai d'étanchéité aéraulique ?",
    groups: [
      [
        {
          piece: "cctp",
          passage: "L'essai d'étanchéité aéraulique porte sur 20 % du linéaire de gaines.",
        },
      ],
      [
        {
          piece: "fm-03",
          passage: "Le contrôle de fuites des conduits portera sur 10 % de leur longueur.",
        },
      ],
    ],
  },
  {
    id: "K029",
    stratum: "ccap",
    wording: null,
    question: "Combien d'exemplaires papier faut-il pour le dossier des ouvrages exécutés ?",
    groups: [
      [
        {
          piece: "ccap",
          passage:
            "Le dossier des ouvrages exécutés est remis en trois exemplaires papier et une copie numérique.",
        },
      ],
      [
        {
          piece: "cctp",
          passage:
            "Le dossier des ouvrages exécutés est remis en deux exemplaires papier et une copie numérique.",
        },
      ],
    ],
  },
  {
    id: "K030",
    stratum: "ccap",
    wording: null,
    question: "Sous quel délai remettre les fiches de matériel pour approbation ?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "Les fiches de matériel sont remises pour approbation dans un délai de quinze jours calendaires à compter de l'ordre de service.",
        },
      ],
      [
        {
          piece: "ccap",
          passage:
            "Les fiches de matériel sont remises pour approbation dans un délai de dix jours ouvrés à compter de l'ordre de service.",
        },
      ],
    ],
  },
  {
    id: "K031",
    stratum: "ccap",
    wording: null,
    question: "Quel préavis donner avant les essais de réception ?",
    groups: [
      [
        {
          piece: "ccap",
          passage:
            "Le titulaire prévient le maître d'œuvre au moins cinq jours ouvrés avant les essais de réception.",
        },
      ],
      [
        {
          piece: "cctp",
          passage:
            "Le titulaire prévient le maître d'œuvre au moins quarante-huit heures avant les essais de réception.",
        },
      ],
    ],
  },
  {
    id: "K032",
    stratum: "ccap",
    wording: null,
    question: "Quel délai pour remettre les plans de recollement ?",
    groups: [
      [
        {
          piece: "cctp",
          passage: "Les plans de recollement sont remis dix jours avant la réception.",
        },
      ],
      [
        {
          piece: "ccap",
          passage:
            "Les plans de recollement sont remis au plus tard trente jours après la réception.",
        },
      ],
    ],
  },
  {
    id: "K033",
    stratum: "one_piece",
    wording: null,
    question: "Quels sont le débit, le filtre et l'emplacement de la CTA-05 ?",
    groups: [
      [
        {
          piece: "cctp",
          passage: "Le débit de soufflage de la CTA-05 de la cafétéria est de 2 100 m³/h.",
        },
      ],
      [
        {
          piece: "cctp",
          passage:
            "La filtration de la CTA-05 est assurée par un filtre à poches de classe F7 en finale.",
        },
      ],
      [{ piece: "cctp", passage: "La CTA-05 est installée dans le local technique du sous-sol." }],
    ],
  },
  {
    id: "K034",
    stratum: "one_piece",
    wording: null,
    question: "Quelles sont les plages de fonctionnement des centrales, exceptions comprises ?",
    groups: [
      [{ piece: "cctp", passage: "Les centrales fonctionnent de 7 h à 20 h du lundi au samedi." }],
      [
        {
          piece: "cctp",
          passage: "La CTA-03 de l'auditorium fonctionne jusqu'à 23 h les soirs d'événement.",
        },
      ],
      [{ piece: "cctp", passage: "La CTA-04 de l'administration est arrêtée le samedi." }],
    ],
  },
  {
    id: "K035",
    stratum: "one_piece",
    wording: null,
    question:
      "Quels matériaux et finitions pour les gaines circulaires apparentes, dont la cafétéria et l'espace jeunesse ?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "Les gaines circulaires apparentes sont en acier galvanisé à agrafage hélicoïdal.",
        },
      ],
      [
        {
          piece: "cctp",
          passage:
            "Dans la cafétéria, les gaines apparentes sont réalisées en acier inoxydable brossé.",
        },
      ],
      [
        {
          piece: "cctp",
          passage: "Dans l'espace jeunesse, les gaines apparentes sont laquées en blanc en usine.",
        },
      ],
    ],
  },
  {
    id: "K036",
    stratum: "one_piece",
    wording: null,
    question: "Quels sont le débit, l'emplacement et le rejet du ventilateur VED-01 ?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "L'extraction des sanitaires est assurée par le ventilateur VED-01 d'un débit de 1 500 m³/h.",
        },
      ],
      [
        {
          piece: "cctp",
          passage:
            "Le ventilateur VED-01 est installé dans les combles, au-dessus des sanitaires du premier étage.",
        },
      ],
      [
        {
          piece: "cctp",
          passage:
            "Le rejet du ventilateur VED-01 est dirigé vers la toiture-terrasse par une gaine verticale.",
        },
      ],
    ],
  },
  {
    id: "K037",
    stratum: "one_piece",
    wording: null,
    question: "Que deviennent les centrales à l'alarme incendie, avec leurs exceptions ?",
    groups: [
      [
        {
          piece: "cctp",
          passage: "Dès l'alarme incendie, toutes les centrales de traitement d'air sont arrêtées.",
        },
      ],
      [
        {
          piece: "cctp",
          passage:
            "Seule la CTA-03 de l'auditorium assure l'amenée d'air de compensation pendant le désenfumage de la salle.",
        },
      ],
      [
        {
          piece: "cctp",
          passage:
            "La CTA-05 est arrêtée avec un retard de 60 secondes pour permettre la fermeture des volets.",
        },
      ],
    ],
  },
  {
    id: "K038",
    stratum: "one_piece",
    wording: null,
    question: "Quels sont le débit, le récupérateur et l'emplacement de la CTA-06 ?",
    groups: [
      [{ piece: "cctp", passage: "Le débit de soufflage de la CTA-06 est de 1 800 m³/h." }],
      [
        {
          piece: "cctp",
          passage: "Le récupérateur de la CTA-06 est une batterie à eau glycolée en boucle.",
        },
      ],
      [
        {
          piece: "cctp",
          passage: "La CTA-06 est installée dans le local des ateliers au premier étage.",
        },
      ],
    ],
  },
  {
    id: "K039",
    stratum: "one_piece",
    wording: null,
    question: "Quel régime, quel isolant et quelle pompe pour le réseau d'eau glacée ?",
    groups: [
      [
        {
          piece: "cctp",
          passage: "Le réseau d'eau glacée est dimensionné pour un régime 7/12 °C.",
        },
      ],
      [
        {
          piece: "cctp",
          passage:
            "Les canalisations d'eau glacée sont isolées par une gaine en mousse élastomère de 19 mm d'épaisseur.",
        },
      ],
      [
        {
          piece: "cctp",
          passage:
            "La pompe de circulation du réseau d'eau glacée est doublée avec basculement automatique.",
        },
      ],
    ],
  },
  {
    id: "K040",
    stratum: "one_piece",
    wording: null,
    question: "Comment est désenfumé le local archives : caisson, débit et commande manuelle ?",
    groups: [
      [
        {
          piece: "cctp",
          passage: "Le local archives du sous-sol est désenfumé par le caisson CD-02.",
        },
      ],
      [
        {
          piece: "cctp",
          passage: "Le caisson CD-02 du local archives extrait un débit de 4 000 m³/h.",
        },
      ],
      [
        {
          piece: "cctp",
          passage:
            "La commande manuelle du désenfumage du local archives est placée à l'entrée du sous-sol.",
        },
      ],
    ],
  },
  {
    id: "K041",
    stratum: "one_piece",
    wording: null,
    question:
      "Quelles règles pour mesurer les débits aux bouches à la réception, avec exceptions ?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "Les essais de réception portent sur la mesure du débit de chaque bouche de soufflage et d'extraction.",
        },
      ],
      [
        {
          piece: "cctp",
          passage: "Les bouches de moins de 50 m³/h ne sont pas mesurées individuellement.",
        },
      ],
      [
        {
          piece: "cctp",
          passage: "Les mesures de débit de l'auditorium sont faites salle vide et portes fermées.",
        },
      ],
    ],
  },
  {
    id: "K042",
    stratum: "one_piece",
    wording: null,
    question: "Quelles données la GTB conserve-t-elle et quelles alarmes remonte-t-elle ?",
    groups: [
      [{ piece: "cctp", passage: "La GTB archive les mesures pendant douze mois." }],
      [{ piece: "cctp", passage: "L'alarme de filtre encrassé est remontée à la GTB." }],
      [
        {
          piece: "cctp",
          passage: "Un défaut de ventilateur est signalé à la GTB avec horodatage.",
        },
      ],
    ],
  },
  {
    id: "K043",
    stratum: "control",
    wording: null,
    question: "Quelle puissance unitaire pour les groupes de production de froid ?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "Les groupes de production de froid sont de type refroidi par air avec une puissance unitaire de 120 kW.",
        },
      ],
    ],
  },
  {
    id: "K044",
    stratum: "control",
    wording: null,
    question: "À quelle échelle sont établis les plans d'exécution des locaux techniques ?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "Les plans d'exécution sont établis à l'échelle 1/50 pour les locaux techniques.",
        },
      ],
    ],
  },
  {
    id: "K045",
    stratum: "control",
    wording: null,
    question: "Comment sont appliquées les pénalités de retard ?",
    groups: [
      [
        {
          piece: "ccap",
          passage:
            "Les pénalités de retard sont appliquées par jour calendaire de retard sans mise en demeure préalable.",
        },
      ],
    ],
  },
  {
    id: "K046",
    stratum: "control",
    wording: null,
    question: "Quelle pièce prévaut en cas de contradiction entre le CCAP et le CCTP ?",
    groups: [
      [
        {
          piece: "ccap",
          passage: "En cas de contradiction entre les pièces, le CCAP prévaut sur le CCTP.",
        },
      ],
    ],
  },
  {
    id: "K047",
    stratum: "control",
    wording: null,
    question: "À quelle date la grue à tour est-elle démontée ?",
    groups: [
      [
        {
          piece: "cr-04",
          passage: "Le maître d'œuvre indique que la grue à tour sera démontée le 18 juin.",
        },
      ],
    ],
  },
  {
    id: "K048",
    stratum: "control",
    wording: null,
    question: "Quel créneau d'accès au monte-charge pour la livraison des centrales ?",
    groups: [
      [
        {
          piece: "cr-05",
          passage:
            "Le titulaire du lot CVC demande un accès au monte-charge entre 6 h 30 et 8 h pour la livraison des centrales.",
        },
      ],
    ],
  },
  {
    id: "K049",
    stratum: "control",
    wording: null,
    question: "Qu'est-ce qui est ajouté sur le départ d'eau chaude de la CTA-04 ?",
    groups: [
      [
        {
          piece: "fm-01",
          passage:
            "Un compteur d'énergie thermique est ajouté sur le départ eau chaude de la CTA-04.",
        },
      ],
    ],
  },
  {
    id: "K050",
    stratum: "control",
    wording: null,
    question: "Où sont placées les sondes de température extérieure ?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "Les sondes de température extérieure sont installées en façade nord à l'abri du rayonnement solaire.",
        },
      ],
    ],
  },
  {
    id: "K051",
    stratum: "control",
    wording: null,
    question: "Comment sont repérés les registres d'équilibrage ?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "Les registres d'équilibrage sont repérés par des étiquettes gravées fixées sur la gaine.",
        },
      ],
    ],
  },
  {
    id: "K052",
    stratum: "control",
    wording: null,
    question: "De combien est allongé le délai de livraison de la CTA-06 ?",
    groups: [
      [
        {
          piece: "fm-03",
          passage: "Le délai de livraison de la CTA-06 est allongé de trois semaines.",
        },
      ],
    ],
  },
];
