// Contradiction set of the retrieval bench (evals/RETRIEVAL.md, section 12): a fabricated project
// of its own and questions whose answer needs two passages that disagree. Written by a model of
// another family than the deployment's generation model, in a fresh session whose brief held
// only the format, the strata and the rules below; the session that changed the search wrote and
// edited no item and only runs the mechanical check. Frozen by
// evals/retrieval/contradictions-v2/FROZEN.sha256 before any question or variant is generated for it.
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
    number: "CVC-DES-2025-01",
    date: "2025-03-10",
    sections: [
      {
        number: "1.1",
        title: "Objet du lot",
        body: [
          "Le présent CCTP décrit les prestations de ventilation, de traitement d'air et de désenfumage du Lycée des Quatre Vents (fictif).",
          "Le lot comprend la fourniture, la pose, le raccordement et la mise en service des équipements décrits.",
          "Le bâtiment A regroupe les salles d'enseignement, l'administration et le restaurant scolaire.",
          "Le bâtiment B accueille les laboratoires de sciences et le gymnase.",
        ],
      },
      {
        number: "1.2",
        title: "Pièces du marché",
        body: [
          "Les pièces contractuelles du lot sont le CCAP, le présent CCTP et les plans du dossier de consultation.",
          "En cas de contradiction entre le CCAP et le présent CCTP, le CCTP prévaut.",
          "Les variantes proposées par l'entreprise sont soumises à l'accord écrit du maître d'œuvre.",
        ],
      },
      {
        number: "1.3",
        title: "Limites de prestation",
        body: [
          "Les travaux de maçonnerie et de rebouchage des réservations sont à la charge du lot gros œuvre.",
          "Le raccordement électrique des armoires de commande est exécuté par le lot électricité.",
          "Le lot CVC fournit les schémas électriques des armoires au lot électricité.",
          "Le lot plomberie amène l'eau chaude jusqu'aux vannes d'isolement des batteries.",
        ],
      },
      {
        number: "1.4",
        title: "Coordination",
        body: [
          "L'entreprise participe aux réunions de chantier et rend compte de l'avancement de ses travaux.",
          "Les réservations sont définies sur les plans d'exécution et communiquées au lot gros œuvre.",
          "Les plans d'exécution sont soumis au visa du maître d'œuvre dans un délai de vingt et un jours après l'ordre de service.",
        ],
      },
      {
        number: "2.1",
        title: "Conditions climatiques extérieures",
        body: [
          "La température extérieure de base en hiver est de -7 °C.",
          "La température extérieure de base en été est de 34 °C avec une humidité relative de 40 %.",
          "L'altitude du site est inférieure à 200 m.",
        ],
      },
      {
        number: "2.2",
        title: "Températures intérieures de base",
        body: [
          "La température intérieure de base des salles d'enseignement en hiver est de 20 °C.",
          "La température de base du gymnase en hiver est de 16 °C.",
          "Le restaurant scolaire est maintenu à 19 °C en hiver.",
          "Aucun rafraîchissement n'est prévu dans les salles d'enseignement.",
        ],
      },
      {
        number: "2.3",
        title: "Occupation des locaux",
        body: [
          "Le restaurant scolaire accueille 280 convives par service.",
          "Les salles d'enseignement sont occupées par 30 élèves au maximum.",
          "Le gymnase est dimensionné pour 60 personnes.",
        ],
      },
      {
        number: "2.4",
        title: "Air neuf par occupant",
        body: [
          "Le débit d'air neuf du restaurant scolaire est de 22 m³/h par convive.",
          "Le débit d'air neuf des salles d'enseignement est de 15 m³/h par élève.",
          "Le débit d'air neuf des bureaux de l'administration est de 25 m³/h par occupant.",
        ],
      },
      {
        number: "3.1",
        title: "Centrale CTA-01",
        body: [
          "La centrale CTA-01 dessert les salles d'enseignement du bâtiment A.",
          "La centrale CTA-01 est une centrale double flux installée en toiture-terrasse.",
        ],
      },
      {
        number: "3.2",
        title: "Centrale CTA-02",
        body: [
          "La centrale de traitement d'air CTA-02 du restaurant scolaire est implantée dans le local technique du sous-sol.",
          "La centrale CTA-02 fonctionne en tout air neuf pendant les services.",
        ],
      },
      {
        number: "3.3",
        title: "Centrale CTA-03",
        body: [
          "La centrale CTA-03 dessert le gymnase du bâtiment B.",
          "La centrale CTA-03 est installée dans un local technique attenant au gymnase.",
        ],
      },
      {
        number: "3.4",
        title: "Centrale CTA-04",
        body: [
          "La centrale CTA-04 de l'administration est installée dans les combles du bâtiment A.",
          "La centrale CTA-04 est une centrale double flux à débit variable.",
        ],
      },
      {
        number: "3.5",
        title: "Caissons et ventilateurs",
        body: [
          "Les ventilateurs sont à roue libre, à entraînement direct et équipés de variateurs de fréquence.",
          "Les caissons des centrales sont à double paroi de 25 mm d'épaisseur avec laine minérale.",
          "Le caisson du ventilateur VED-02 est posé en toiture, côté cour nord.",
          "L'extracteur VE-05 des sanitaires est installé dans les combles de l'aile nord.",
          "Le caisson d'extraction des laboratoires est doublé par un ventilateur de secours.",
          "Les caissons d'extraction de la cuisine sont posés sur plots antivibratiles.",
        ],
      },
      {
        number: "3.6",
        title: "Récupération d'énergie",
        body: [
          "La récupération d'énergie de CTA-01 est assurée par un échangeur à plaques à flux croisés.",
          "Le rendement de l'échangeur de CTA-02 est d'au moins 60 %.",
          "Chaque échangeur est équipé d'un by-pass motorisé pour le fonctionnement en mi-saison.",
        ],
      },
      {
        number: "3.7",
        title: "Batteries de chauffage",
        body: [
          "La batterie chaude de CTA-02 est dimensionnée avec un régime d'eau de 70/50 °C.",
          "En cas de risque de gel, la vanne de chaque batterie chaude s'ouvre en grand.",
          "Les batteries sont équipées de vannes trois voies à commande modulante.",
        ],
      },
      {
        number: "4.1",
        title: "Débits des centrales",
        body: [
          "La centrale CTA-01 traite un débit de 14 000 m³/h.",
          "La centrale CTA-02 traite un débit de 8 500 m³/h.",
          "La centrale CTA-03 du gymnase traite un débit de 6 000 m³/h.",
          "La centrale CTA-04 traite un débit de 3 200 m³/h d'air neuf.",
        ],
      },
      {
        number: "4.2",
        title: "Débits de la cuisine",
        body: [
          "Le débit d'extraction de la cuisine est de 4 200 m³/h en pleine production.",
          "Les conduits d'extraction de la cuisine comportent un regard de nettoyage tous les 5 m.",
          "La compensation de l'extraction de la cuisine est assurée par la centrale CTA-02.",
        ],
      },
      {
        number: "4.3",
        title: "Débits des sanitaires",
        body: [
          "Le débit d'extraction des sanitaires est de 30 m³/h par cabinet.",
          "L'extraction des sanitaires est regroupée par aile.",
        ],
      },
      {
        number: "4.4",
        title: "Débits des laboratoires",
        body: [
          "Chaque laboratoire de sciences est ventilé avec un débit de 900 m³/h.",
          "Les laboratoires sont maintenus en dépression par rapport aux circulations.",
        ],
      },
      {
        number: "4.5",
        title: "Équilibrage",
        body: [
          "Dans les sanitaires, les débits sont contrôlés par sondage sur une bouche sur trois.",
          "Chaque branche est équipée d'un registre de réglage permettant l'équilibrage.",
          "Le rapport d'équilibrage est remis au maître d'œuvre avant la réception.",
        ],
      },
      {
        number: "5.1",
        title: "Matériaux des conduits",
        body: [
          "Les conduits de soufflage et de reprise sont réalisés en tôle d'acier galvanisé.",
          "Les conduits d'extraction de la cuisine sont réalisés en acier galvanisé d'épaisseur 10/10.",
        ],
      },
      {
        number: "5.2",
        title: "Étanchéité des réseaux",
        body: [
          "Les réseaux de soufflage sont réalisés en classe d'étanchéité B.",
          "L'étanchéité des réseaux est vérifiée par un essai en pression sur 20 % du linéaire.",
        ],
      },
      {
        number: "5.3",
        title: "Conduits des sanitaires",
        body: [
          "Les conduits d'extraction des sanitaires sont réalisés en PVC rigide.",
          "Les raccordements des cabinets se font par des manchettes souples.",
        ],
      },
      {
        number: "5.4",
        title: "Conduits des laboratoires",
        body: [
          "Les conduits d'extraction des laboratoires de sciences sont réalisés en polypropylène.",
          "Les conduits des laboratoires sont repérés par une bande de couleur.",
        ],
      },
      {
        number: "5.5",
        title: "Isolation des gaines",
        body: [
          "Les gaines de soufflage traversant les combles sont isolées par 50 mm de laine minérale.",
          "Les gaines d'air neuf sont calorifugées sur toute leur longueur pour éviter la condensation.",
          "L'isolant est protégé par un revêtement en tôle d'aluminium en extérieur.",
        ],
      },
      {
        number: "5.6",
        title: "Supports de gaines",
        body: [
          "Les supports de gaines rectangulaires sont espacés de 2 m au maximum.",
          "Les supports sont fixés au gros œuvre par des chevilles métalliques.",
        ],
      },
      {
        number: "5.7",
        title: "Regards et piquages",
        body: [
          "Les conduits de soufflage et de reprise comportent un regard de nettoyage tous les 15 m.",
          "Les piquages sont équipés de registres de réglage à commande manuelle.",
        ],
      },
      {
        number: "5.8",
        title: "Repérage des réseaux",
        body: [
          "Les réseaux sont repérés par des flèches indiquant le sens de circulation de l'air.",
          "Les regards de nettoyage sont repérés par une étiquette gravée fixée sur la gaine.",
        ],
      },
      {
        number: "6.1",
        title: "Bouches de soufflage et de reprise",
        body: [
          "Les bouches de soufflage et de reprise des salles d'enseignement sont à débit réglable.",
          "La hotte de chaque laboratoire de sciences est raccordée à un conduit dédié.",
        ],
      },
      {
        number: "6.2",
        title: "Diffuseurs",
        body: [
          "Le gymnase est équipé de diffuseurs à jet hélicoïdal en acier.",
          "Les diffuseurs du restaurant scolaire sont à fente linéaire.",
        ],
      },
      {
        number: "6.3",
        title: "Grilles extérieures",
        body: [
          "Les prises d'air neuf sont équipées de grilles en aluminium anodisé.",
          "Les grilles de rejet sont placées à plus de 8 m des prises d'air neuf.",
        ],
      },
      {
        number: "7.1",
        title: "Filtres des centrales",
        body: [
          "Les filtres fins de CTA-01 sont des filtres à poches d'une efficacité de 85 %.",
          "Les filtres de CTA-04 sont à poches souples d'une efficacité de 75 %.",
          "Les filtres sont remplacés lorsque la perte de charge atteint 250 Pa.",
          "Chaque étage de filtration est équipé d'un manomètre différentiel.",
        ],
      },
      {
        number: "7.2",
        title: "Filtres de la cuisine",
        body: [
          "Les filtres de la cuisine sont remplacés dès que la perte de charge atteint 150 Pa.",
          "Des filtres à graisse démontables sont placés dans les hottes de la cuisine.",
        ],
      },
      {
        number: "8.1",
        title: "Automate de régulation",
        body: [
          "L'automate de régulation est installé dans le local technique du sous-sol.",
          "L'automate est raccordé à la gestion technique du bâtiment par un réseau ouvert.",
          "Le déclenchement de l'antigel arrête le ventilateur de soufflage et ferme le registre d'air neuf.",
        ],
      },
      {
        number: "8.2",
        title: "Sondes",
        body: [
          "Le thermostat antigel de chaque batterie chaude se déclenche à 4 °C.",
          "La régulation du débit de CTA-01 est asservie à une consigne de CO2 de 1 000 ppm.",
          "Une sonde de température est placée dans chaque gaine de soufflage.",
        ],
      },
      {
        number: "8.3",
        title: "Programmation horaire",
        body: [
          "La programmation horaire de la ventilation des salles d'enseignement prévoit un fonctionnement de 7 h 00 à 18 h 00.",
          "Le restaurant scolaire est ventilé en grande vitesse pendant les services.",
        ],
      },
      {
        number: "8.4",
        title: "Consignes de température",
        body: [
          "La température de soufflage hivernale de la centrale de l'administration est fixée à 19 °C.",
          "Les consignes sont modifiables depuis le poste de supervision.",
        ],
      },
      {
        number: "9.1",
        title: "Niveaux sonores",
        body: [
          "Le niveau sonore dans les salles d'enseignement ne dépasse pas 35 dB(A).",
          "Le niveau sonore dans le restaurant scolaire ne dépasse pas 45 dB(A).",
          "Le niveau sonore dans le gymnase ne dépasse pas 40 dB(A).",
        ],
      },
      {
        number: "9.2",
        title: "Silencieux et plots",
        body: [
          "Les silencieux de CTA-01 ont une longueur de 1 200 mm.",
          "Les silencieux sont placés en soufflage et en reprise de chaque centrale.",
          "Les plots antivibratiles sont dimensionnés pour une flèche statique de 20 mm.",
        ],
      },
      {
        number: "10.1",
        title: "Position des clapets coupe-feu",
        body: [
          "Un clapet coupe-feu est posé à chaque traversée de paroi de compartimentage.",
          "Les clapets coupe-feu sont posés dans l'épaisseur de la paroi qu'ils traversent.",
        ],
      },
      {
        number: "10.2",
        title: "Commande et accès aux clapets",
        body: [
          "Les clapets coupe-feu des gaines de la cuisine sont à commande par fusible thermique.",
          "Chaque clapet coupe-feu est accessible par une trappe de visite de 400 mm x 400 mm.",
          "Dans le gymnase, qui forme un compartiment unique, aucun clapet n'est posé sur le réseau de soufflage.",
        ],
      },
      {
        number: "11.1",
        title: "Principe du désenfumage",
        body: [
          "Le désenfumage du bâtiment A est assuré par des moyens mécaniques et naturels.",
          "Le désenfumage du bâtiment B est assuré par des moyens naturels.",
        ],
      },
      {
        number: "11.2",
        title: "Désenfumage des escaliers",
        body: [
          "Le désenfumage de l'escalier principal, dit escalier A, est assuré par un ouvrant en partie haute de 1 m² de surface géométrique.",
          "L'escalier secondaire est désenfumé par un lanterneau à commande manuelle.",
        ],
      },
      {
        number: "11.3",
        title: "Désenfumage des circulations",
        body: [
          "Le ventilateur VED-02 désenfume les circulations du rez-de-chaussée du bâtiment A.",
          "Le désenfumage des circulations est déclenché par les détecteurs automatiques d'incendie.",
        ],
      },
      {
        number: "11.4",
        title: "Désenfumage du restaurant",
        body: [
          "L'amenée d'air du désenfumage du restaurant se fait par des ouvrants en façade sud.",
          "Le désenfumage du restaurant scolaire est assuré par extraction mécanique.",
        ],
      },
      {
        number: "11.5",
        title: "Ventilateurs de désenfumage",
        body: [
          "Le ventilateur de désenfumage VED-01 du restaurant extrait 18 000 m³/h.",
          "Le ventilateur VED-02 extrait 9 000 m³/h à 400 °C pendant deux heures.",
        ],
      },
      {
        number: "11.6",
        title: "Commande du désenfumage",
        body: [
          "Un tableau de commande de désenfumage est installé dans le hall du bâtiment A.",
          "Aucun clapet coupe-feu motorisé n'est posé sur le trajet des conduits de désenfumage.",
          "Chaque zone de désenfumage est commandée depuis le tableau et depuis une commande manuelle locale.",
        ],
      },
      {
        number: "12.1",
        title: "Essais aérauliques",
        body: [
          "Les débits de toutes les bouches des salles d'enseignement sont mesurés.",
          "La tolérance admise sur les débits mesurés est de plus ou moins 10 %.",
          "Les mesures sont consignées dans des fiches par local.",
        ],
      },
      {
        number: "12.2",
        title: "Essais de désenfumage",
        body: [
          "Les essais de désenfumage portent sur chaque zone et sont réalisés en présence du bureau de contrôle.",
          "L'entreprise prévient le maître d'œuvre des essais quarante-huit heures avant leur réalisation.",
          "Les vitesses de passage sont mesurées sur les ouvrants de chaque zone.",
        ],
      },
      {
        number: "12.3",
        title: "Mise en service",
        body: [
          "Dans le restaurant scolaire, les débits sont mesurés sur une bouche sur deux.",
          "La mise en service est réalisée par zone après le réglage des débits.",
          "Le procès-verbal de mise en service est signé par l'entreprise et le maître d'œuvre.",
        ],
      },
      {
        number: "13.1",
        title: "Dossier des ouvrages exécutés",
        body: [
          "Le dossier des ouvrages exécutés est remis en cinq exemplaires papier et une copie numérique.",
          "Les plans de recollement sont remis au format PDF et au format natif.",
        ],
      },
      {
        number: "13.2",
        title: "Notices",
        body: [
          "Les notices de maintenance sont rédigées en français.",
          "Chaque notice précise les pièces d'usure et leur fréquence de remplacement.",
        ],
      },
      {
        number: "14.1",
        title: "Garanties",
        body: [
          "La garantie complémentaire sur les ventilateurs de CTA est de trois ans.",
          "La garantie couvre la fourniture et la main-d'œuvre.",
        ],
      },
      {
        number: "14.2",
        title: "Maintenance pendant la garantie",
        body: [
          "L'entreprise effectue une visite de maintenance par trimestre pendant l'année de garantie.",
          "Pendant l'année de garantie, les filtres sont remplacés avant chaque période de chauffe, quelle que soit leur perte de charge.",
          "Chaque visite fait l'objet d'un compte rendu remis au maître d'ouvrage.",
        ],
      },
    ],
  },
  {
    key: "ccap",
    kind: "ccap",
    number: "CCAP-CVC-2025-01",
    date: "2025-03-10",
    sections: [
      {
        number: "1",
        title: "Objet",
        body: [
          "Le présent CCAP fixe les clauses administratives du lot CVC et désenfumage du Lycée des Quatre Vents (fictif).",
        ],
      },
      {
        number: "2",
        title: "Délais d'exécution",
        body: [
          "Le délai d'exécution du lot est fixé par l'ordre de service de démarrage.",
          "Les délais partiels sont inscrits au planning contractuel d'exécution.",
        ],
      },
      {
        number: "3",
        title: "Documents à remettre",
        body: [
          "Les plans d'exécution sont soumis au visa du maître d'œuvre dans un délai de quinze jours après l'ordre de service.",
          "Le dossier des ouvrages exécutés est remis en trois exemplaires papier.",
          "Les documents sont transmis à la maîtrise d'œuvre avec un bordereau d'envoi.",
        ],
      },
      {
        number: "4",
        title: "Ordre de priorité des pièces",
        body: [
          "En cas de contradiction entre le CCAP et le CCTP, le CCAP prévaut.",
          "Les plans sont de rang inférieur au CCTP.",
        ],
      },
      {
        number: "5",
        title: "Essais",
        body: [
          "L'entreprise prévient le maître d'œuvre des essais cinq jours ouvrés avant leur réalisation.",
        ],
      },
      {
        number: "6",
        title: "Pénalités",
        body: [
          "Les pénalités de retard sont appliquées par jour calendaire à compter de la date contractuelle.",
          "Le taux des pénalités figure à l'acte d'engagement.",
        ],
      },
      {
        number: "7",
        title: "Réception",
        body: [
          "La réception est prononcée par le maître d'ouvrage sur proposition du maître d'œuvre.",
          "Les réserves sont levées dans le délai fixé au procès-verbal de réception.",
        ],
      },
      {
        number: "8",
        title: "Garantie de parfait achèvement",
        body: ["La garantie de parfait achèvement court à compter de la date de réception."],
      },
    ],
  },
  {
    key: "fm-01",
    kind: "change_order",
    number: "FM-01",
    date: "2025-06-02",
    sections: [
      {
        number: "1",
        title: "Objet et motif",
        body: [
          "Le présent avenant fait suite à la demande du maître d'ouvrage d'améliorer la qualité de l'air des salles d'enseignement.",
          "Il modifie six points du CCTP du lot CVC et désenfumage.",
        ],
      },
      {
        number: "2",
        title: "Points modifiés",
        body: [
          "Article 7.1 : les filtres fins de CTA-01 sont portés à une efficacité de 95 %.",
          "La ventilation de la salle de sport passe à un débit de 7 500 m³/h.",
          "Article 9.2 : les silencieux de CTA-01 ont une longueur portée à 1 500 mm.",
          "Les clapets de la cuisine sont à motorisation à sécurité positive avec retour d'information.",
          "Le régime d'eau de la batterie chaude de CTA-02 passe à 60/40 °C.",
          "Un local de stockage des filtres de rechange est ajouté au sous-sol du bâtiment A.",
        ],
      },
      {
        number: "3",
        title: "Incidence sur le délai",
        body: ["Les modifications ne changent pas le délai d'exécution du lot."],
      },
    ],
  },
  {
    key: "fm-02",
    kind: "change_order",
    number: "FM-02",
    date: "2025-08-04",
    sections: [
      {
        number: "1",
        title: "Objet et motif",
        body: [
          "Le présent avenant fait suite aux contraintes d'exploitation exprimées par le gestionnaire du lycée.",
        ],
      },
      {
        number: "2",
        title: "Réseaux et supports",
        body: [
          "Article 5.6 : les supports de gaines rectangulaires sont espacés de 1,5 m au maximum.",
          "Le caisson d'évacuation des WC de l'aile nord est déplacé en toiture.",
          "Les registres de réglage des piquages de l'aile nord sont remplacés par des registres à commande à distance.",
        ],
      },
      {
        number: "3",
        title: "Régulation et terminaux",
        body: [
          "L'asservissement de la ventilation des salles de classe est réglé sur 800 ppm de CO2.",
          "Le gymnase est équipé de buses à longue portée en aluminium en remplacement des diffuseurs.",
        ],
      },
      {
        number: "4",
        title: "Désenfumage",
        body: [
          "Pour le restaurant, l'air de compensation en cas d'incendie est amené par une gaine dédiée.",
        ],
      },
    ],
  },
  {
    key: "fm-03",
    kind: "change_order",
    number: "FM-03",
    date: "2025-10-20",
    sections: [
      {
        number: "1",
        title: "Objet et motif",
        body: [
          "Le présent avenant intègre les demandes formulées par le bureau de contrôle à l'examen des plans.",
        ],
      },
      {
        number: "2",
        title: "Garanties et équipements",
        body: [
          "Article 14.1 : la garantie complémentaire sur les ventilateurs de CTA est portée à cinq ans.",
          "La récupération de chaleur de CTA-02 atteint 70 % au minimum.",
          "Les caissons d'extraction de la cuisine sont posés sur un châssis métallique avec suspensions à ressorts.",
        ],
      },
      {
        number: "3",
        title: "Désenfumage",
        body: [
          "Le désenfumage des couloirs est déclenché par des commandes manuelles, les détecteurs étant supprimés.",
          "Le repérage des clapets coupe-feu est complété par un schéma affiché en local technique.",
        ],
      },
    ],
  },
  {
    key: "cr-02",
    kind: "meeting_minutes",
    number: "CR-02",
    date: "2025-05-13",
    sections: [
      {
        number: "1",
        title: "Avancement des travaux",
        body: [
          "Le lot gros œuvre a terminé les voiles du bâtiment B.",
          "Les réservations du voile du bâtiment B sont à reprendre avant le coulage de la dalle haute.",
        ],
      },
      {
        number: "2",
        title: "Conduits de la cuisine",
        body: [
          "Les conduits d'extraction de la cuisine seront réalisés en acier inoxydable, selon la demande du maître d'œuvre.",
        ],
      },
      {
        number: "3",
        title: "Implantation et débits",
        body: [
          "La CTA-02 sera finalement posée en toiture-terrasse, sur plots, au droit du restaurant.",
          "Le débit de VED-01 est ramené à 15 000 m³/h suite à la note de calcul du bureau de contrôle.",
        ],
      },
      {
        number: "4",
        title: "Maintenance",
        body: [
          "La fréquence des visites de maintenance pendant la garantie est portée à une tous les deux mois.",
        ],
      },
      {
        number: "5",
        title: "Planning",
        body: ["Le maître d'œuvre rappelle que le planning général reste inchangé."],
      },
    ],
  },
  {
    key: "cr-05",
    kind: "meeting_minutes",
    number: "CR-05",
    date: "2025-07-08",
    sections: [
      {
        number: "1",
        title: "Avancement des travaux",
        body: [
          "L'entreprise du lot CVC prévoit l'achèvement des gaines du bâtiment A à la fin du mois d'août.",
        ],
      },
      {
        number: "2",
        title: "Isolation et récupération",
        body: [
          "Les gaines de soufflage traversant les combles seront isolées par 80 mm de laine minérale.",
          "Sur CTA-01, une roue hygroscopique remplace l'échangeur à plaques prévu.",
        ],
      },
      {
        number: "3",
        title: "Régulation",
        body: [
          "La température de soufflage hivernale de la centrale de l'administration est portée à 21 °C.",
        ],
      },
      {
        number: "4",
        title: "Prises d'air",
        body: ["Les grilles de prise d'air seront en acier galvanisé laqué."],
      },
      {
        number: "5",
        title: "Divers",
        body: ["Le bureau de contrôle demande la mise à jour du plan d'évacuation du bâtiment B."],
      },
    ],
  },
  {
    key: "cr-08",
    kind: "meeting_minutes",
    number: "CR-08",
    date: "2025-09-16",
    sections: [
      {
        number: "1",
        title: "Avancement des travaux",
        body: ["La mise sous air des centrales est programmée pour la semaine 44."],
      },
      {
        number: "2",
        title: "Clapets coupe-feu",
        body: ["Les trappes de visite des clapets coupe-feu sont ramenées à 300 mm x 300 mm."],
      },
      {
        number: "3",
        title: "Désenfumage",
        body: ["L'exutoire de la cage d'escalier A passe à 1,5 m² de surface utile."],
      },
      {
        number: "4",
        title: "Horaires de fonctionnement",
        body: [
          "La programmation horaire de la ventilation des salles d'enseignement est modifiée pour un fonctionnement de 7 h 30 à 17 h 30.",
        ],
      },
      {
        number: "5",
        title: "Divers",
        body: [
          "Le lot peinture demande l'accès au local technique du sous-sol la semaine prochaine.",
        ],
      },
    ],
  },
  {
    key: "cr-11",
    kind: "meeting_minutes",
    number: "CR-11",
    date: "2025-11-18",
    sections: [
      {
        number: "1",
        title: "Avancement des travaux",
        body: ["Les travaux de pose sont achevés dans le bâtiment A."],
      },
      {
        number: "2",
        title: "Acoustique",
        body: ["Le niveau de pression acoustique retenu en salle de classe est de 38 dB(A)."],
      },
      {
        number: "3",
        title: "Essais",
        body: [
          "La tolérance sur les débits mesurés est portée à plus ou moins 15 %.",
          "Les essais de désenfumage sont programmés le 9 décembre 2025.",
        ],
      },
      {
        number: "4",
        title: "Réseaux",
        body: ["Les gaines de distribution d'air sont exécutées en classe d'étanchéité C."],
      },
      {
        number: "5",
        title: "Divers",
        body: ["L'évacuation des déchets du chantier est réorganisée par le lot gros œuvre."],
      },
    ],
  },
];

export const ITEMS: readonly ContradictionItem[] = [
  {
    id: "K001",
    stratum: "minute",
    wording: "same",
    question: "En quel matériau sont réalisés les conduits d'extraction de la cuisine?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "Les conduits d'extraction de la cuisine sont réalisés en acier galvanisé d'épaisseur 10/10.",
        },
      ],
      [
        {
          piece: "cr-02",
          passage:
            "Les conduits d'extraction de la cuisine seront réalisés en acier inoxydable, selon la demande du maître d'œuvre.",
        },
      ],
    ],
  },
  {
    id: "K002",
    stratum: "minute",
    wording: "different",
    question: "Où est implantée la centrale d'air du restaurant scolaire?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "La centrale de traitement d'air CTA-02 du restaurant scolaire est implantée dans le local technique du sous-sol.",
        },
      ],
      [
        {
          piece: "cr-02",
          passage:
            "La CTA-02 sera finalement posée en toiture-terrasse, sur plots, au droit du restaurant.",
        },
      ],
    ],
  },
  {
    id: "K003",
    stratum: "minute",
    wording: "same",
    question:
      "À quelle fréquence l'entreprise fait-elle une visite de maintenance pendant la garantie?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "L'entreprise effectue une visite de maintenance par trimestre pendant l'année de garantie.",
        },
      ],
      [
        {
          piece: "cr-02",
          passage:
            "La fréquence des visites de maintenance pendant la garantie est portée à une tous les deux mois.",
        },
      ],
    ],
  },
  {
    id: "K004",
    stratum: "minute",
    wording: "different",
    question: "Quel débit d'extraction pour le désenfumage du restaurant scolaire?",
    groups: [
      [
        {
          piece: "cctp",
          passage: "Le ventilateur de désenfumage VED-01 du restaurant extrait 18 000 m³/h.",
        },
      ],
      [
        {
          piece: "cr-02",
          passage:
            "Le débit de VED-01 est ramené à 15 000 m³/h suite à la note de calcul du bureau de contrôle.",
        },
      ],
    ],
  },
  {
    id: "K005",
    stratum: "minute",
    wording: "same",
    question: "Quelle épaisseur d'isolant sur les gaines de soufflage traversant les combles?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "Les gaines de soufflage traversant les combles sont isolées par 50 mm de laine minérale.",
        },
      ],
      [
        {
          piece: "cr-05",
          passage:
            "Les gaines de soufflage traversant les combles seront isolées par 80 mm de laine minérale.",
        },
      ],
    ],
  },
  {
    id: "K006",
    stratum: "minute",
    wording: "different",
    question: "Quel type de récupération de chaleur équipe la centrale des salles d'enseignement?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "La récupération d'énergie de CTA-01 est assurée par un échangeur à plaques à flux croisés.",
        },
      ],
      [
        {
          piece: "cr-05",
          passage: "Sur CTA-01, une roue hygroscopique remplace l'échangeur à plaques prévu.",
        },
      ],
    ],
  },
  {
    id: "K007",
    stratum: "minute",
    wording: "same",
    question: "Quelle température de soufflage en hiver pour la centrale de l'administration?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "La température de soufflage hivernale de la centrale de l'administration est fixée à 19 °C.",
        },
      ],
      [
        {
          piece: "cr-05",
          passage:
            "La température de soufflage hivernale de la centrale de l'administration est portée à 21 °C.",
        },
      ],
    ],
  },
  {
    id: "K008",
    stratum: "minute",
    wording: "different",
    question: "En quelle matière sont les grilles d'entrée d'air neuf?",
    groups: [
      [
        {
          piece: "cctp",
          passage: "Les prises d'air neuf sont équipées de grilles en aluminium anodisé.",
        },
      ],
      [{ piece: "cr-05", passage: "Les grilles de prise d'air seront en acier galvanisé laqué." }],
    ],
  },
  {
    id: "K009",
    stratum: "minute",
    wording: "same",
    question: "Quelle dimension pour les trappes de visite des clapets coupe-feu?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "Chaque clapet coupe-feu est accessible par une trappe de visite de 400 mm x 400 mm.",
        },
      ],
      [
        {
          piece: "cr-08",
          passage: "Les trappes de visite des clapets coupe-feu sont ramenées à 300 mm x 300 mm.",
        },
      ],
    ],
  },
  {
    id: "K010",
    stratum: "minute",
    wording: "different",
    question: "Quelle surface d'ouvrant de désenfumage pour l'escalier principal?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "Le désenfumage de l'escalier principal, dit escalier A, est assuré par un ouvrant en partie haute de 1 m² de surface géométrique.",
        },
      ],
      [
        {
          piece: "cr-08",
          passage: "L'exutoire de la cage d'escalier A passe à 1,5 m² de surface utile.",
        },
      ],
    ],
  },
  {
    id: "K011",
    stratum: "minute",
    wording: "same",
    question:
      "Quelles sont les heures de fonctionnement de la ventilation des salles d'enseignement?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "La programmation horaire de la ventilation des salles d'enseignement prévoit un fonctionnement de 7 h 00 à 18 h 00.",
        },
      ],
      [
        {
          piece: "cr-08",
          passage:
            "La programmation horaire de la ventilation des salles d'enseignement est modifiée pour un fonctionnement de 7 h 30 à 17 h 30.",
        },
      ],
    ],
  },
  {
    id: "K012",
    stratum: "minute",
    wording: "different",
    question: "Quel niveau de bruit maximal retient-on dans les classes?",
    groups: [
      [
        {
          piece: "cctp",
          passage: "Le niveau sonore dans les salles d'enseignement ne dépasse pas 35 dB(A).",
        },
      ],
      [
        {
          piece: "cr-11",
          passage: "Le niveau de pression acoustique retenu en salle de classe est de 38 dB(A).",
        },
      ],
    ],
  },
  {
    id: "K013",
    stratum: "minute",
    wording: "same",
    question: "Quelle tolérance sur les débits mesurés lors de la réception?",
    groups: [
      [
        {
          piece: "cctp",
          passage: "La tolérance admise sur les débits mesurés est de plus ou moins 10 %.",
        },
      ],
      [
        {
          piece: "cr-11",
          passage: "La tolérance sur les débits mesurés est portée à plus ou moins 15 %.",
        },
      ],
    ],
  },
  {
    id: "K014",
    stratum: "minute",
    wording: "different",
    question: "Quelle classe d'étanchéité pour les réseaux de soufflage?",
    groups: [
      [
        {
          piece: "cctp",
          passage: "Les réseaux de soufflage sont réalisés en classe d'étanchéité B.",
        },
      ],
      [
        {
          piece: "cr-11",
          passage: "Les gaines de distribution d'air sont exécutées en classe d'étanchéité C.",
        },
      ],
    ],
  },
  {
    id: "K015",
    stratum: "change_order",
    wording: "same",
    question: "Quelle efficacité pour les filtres fins de CTA-01?",
    groups: [
      [
        {
          piece: "cctp",
          passage: "Les filtres fins de CTA-01 sont des filtres à poches d'une efficacité de 85 %.",
        },
      ],
      [
        {
          piece: "fm-01",
          passage: "les filtres fins de CTA-01 sont portés à une efficacité de 95 %",
        },
      ],
    ],
  },
  {
    id: "K016",
    stratum: "change_order",
    wording: "different",
    question: "Quel débit d'air traite la centrale du gymnase?",
    groups: [
      [{ piece: "cctp", passage: "La centrale CTA-03 du gymnase traite un débit de 6 000 m³/h." }],
      [
        {
          piece: "fm-01",
          passage: "La ventilation de la salle de sport passe à un débit de 7 500 m³/h.",
        },
      ],
    ],
  },
  {
    id: "K017",
    stratum: "change_order",
    wording: "same",
    question: "Quelle longueur pour les silencieux de CTA-01?",
    groups: [
      [{ piece: "cctp", passage: "Les silencieux de CTA-01 ont une longueur de 1 200 mm." }],
      [{ piece: "fm-01", passage: "les silencieux de CTA-01 ont une longueur portée à 1 500 mm" }],
    ],
  },
  {
    id: "K018",
    stratum: "change_order",
    wording: "different",
    question: "Quel type de commande pour les clapets coupe-feu des gaines de la cuisine?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "Les clapets coupe-feu des gaines de la cuisine sont à commande par fusible thermique.",
        },
      ],
      [
        {
          piece: "fm-01",
          passage:
            "Les clapets de la cuisine sont à motorisation à sécurité positive avec retour d'information.",
        },
      ],
    ],
  },
  {
    id: "K019",
    stratum: "change_order",
    wording: "same",
    question: "Quel régime d'eau pour la batterie chaude de CTA-02?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "La batterie chaude de CTA-02 est dimensionnée avec un régime d'eau de 70/50 °C.",
        },
      ],
      [
        {
          piece: "fm-01",
          passage: "Le régime d'eau de la batterie chaude de CTA-02 passe à 60/40 °C.",
        },
      ],
    ],
  },
  {
    id: "K020",
    stratum: "change_order",
    wording: "different",
    question: "Comment se fait l'amenée d'air du désenfumage du restaurant?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "L'amenée d'air du désenfumage du restaurant se fait par des ouvrants en façade sud.",
        },
      ],
      [
        {
          piece: "fm-02",
          passage:
            "Pour le restaurant, l'air de compensation en cas d'incendie est amené par une gaine dédiée.",
        },
      ],
    ],
  },
  {
    id: "K021",
    stratum: "change_order",
    wording: "same",
    question: "Quel espacement maximal entre les supports des gaines rectangulaires?",
    groups: [
      [
        {
          piece: "cctp",
          passage: "Les supports de gaines rectangulaires sont espacés de 2 m au maximum.",
        },
      ],
      [
        {
          piece: "fm-02",
          passage: "les supports de gaines rectangulaires sont espacés de 1,5 m au maximum",
        },
      ],
    ],
  },
  {
    id: "K022",
    stratum: "change_order",
    wording: "different",
    question: "À quelle teneur en CO2 est asservi le débit de CTA-01?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "La régulation du débit de CTA-01 est asservie à une consigne de CO2 de 1 000 ppm.",
        },
      ],
      [
        {
          piece: "fm-02",
          passage:
            "L'asservissement de la ventilation des salles de classe est réglé sur 800 ppm de CO2.",
        },
      ],
    ],
  },
  {
    id: "K023",
    stratum: "change_order",
    wording: "same",
    question: "Quels diffuseurs sont prévus dans le gymnase du bâtiment B?",
    groups: [
      [
        {
          piece: "cctp",
          passage: "Le gymnase est équipé de diffuseurs à jet hélicoïdal en acier.",
        },
      ],
      [
        {
          piece: "fm-02",
          passage:
            "Le gymnase est équipé de buses à longue portée en aluminium en remplacement des diffuseurs.",
        },
      ],
    ],
  },
  {
    id: "K024",
    stratum: "change_order",
    wording: "different",
    question: "Où est placé le ventilateur d'extraction des sanitaires?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "L'extracteur VE-05 des sanitaires est installé dans les combles de l'aile nord.",
        },
      ],
      [
        {
          piece: "fm-02",
          passage: "Le caisson d'évacuation des WC de l'aile nord est déplacé en toiture.",
        },
      ],
    ],
  },
  {
    id: "K025",
    stratum: "change_order",
    wording: "same",
    question: "Quelle durée de garantie complémentaire pour les ventilateurs de CTA?",
    groups: [
      [
        {
          piece: "cctp",
          passage: "La garantie complémentaire sur les ventilateurs de CTA est de trois ans.",
        },
      ],
      [
        {
          piece: "fm-03",
          passage: "la garantie complémentaire sur les ventilateurs de CTA est portée à cinq ans",
        },
      ],
    ],
  },
  {
    id: "K026",
    stratum: "change_order",
    wording: "different",
    question: "Quel rendement minimal pour l'échangeur de la centrale du restaurant?",
    groups: [
      [{ piece: "cctp", passage: "Le rendement de l'échangeur de CTA-02 est d'au moins 60 %." }],
      [
        {
          piece: "fm-03",
          passage: "La récupération de chaleur de CTA-02 atteint 70 % au minimum.",
        },
      ],
    ],
  },
  {
    id: "K027",
    stratum: "change_order",
    wording: "same",
    question: "Comment sont posés les caissons d'extraction de la cuisine?",
    groups: [
      [
        {
          piece: "cctp",
          passage: "Les caissons d'extraction de la cuisine sont posés sur plots antivibratiles.",
        },
      ],
      [
        {
          piece: "fm-03",
          passage:
            "Les caissons d'extraction de la cuisine sont posés sur un châssis métallique avec suspensions à ressorts.",
        },
      ],
    ],
  },
  {
    id: "K028",
    stratum: "change_order",
    wording: "different",
    question: "Comment est déclenché le désenfumage des circulations?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "Le désenfumage des circulations est déclenché par les détecteurs automatiques d'incendie.",
        },
      ],
      [
        {
          piece: "fm-03",
          passage:
            "Le désenfumage des couloirs est déclenché par des commandes manuelles, les détecteurs étant supprimés.",
        },
      ],
    ],
  },
  {
    id: "K029",
    stratum: "ccap",
    wording: null,
    question: "Combien d'exemplaires papier du dossier des ouvrages exécutés faut-il remettre?",
    groups: [
      [
        {
          piece: "ccap",
          passage: "Le dossier des ouvrages exécutés est remis en trois exemplaires papier.",
        },
      ],
      [
        {
          piece: "cctp",
          passage:
            "Le dossier des ouvrages exécutés est remis en cinq exemplaires papier et une copie numérique.",
        },
      ],
    ],
  },
  {
    id: "K030",
    stratum: "ccap",
    wording: null,
    question: "Dans quel délai soumettre les plans d'exécution après l'ordre de service?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "Les plans d'exécution sont soumis au visa du maître d'œuvre dans un délai de vingt et un jours après l'ordre de service.",
        },
      ],
      [
        {
          piece: "ccap",
          passage:
            "Les plans d'exécution sont soumis au visa du maître d'œuvre dans un délai de quinze jours après l'ordre de service.",
        },
      ],
    ],
  },
  {
    id: "K031",
    stratum: "ccap",
    wording: null,
    question: "Quel préavis donner au maître d'œuvre avant les essais?",
    groups: [
      [
        {
          piece: "ccap",
          passage:
            "L'entreprise prévient le maître d'œuvre des essais cinq jours ouvrés avant leur réalisation.",
        },
      ],
      [
        {
          piece: "cctp",
          passage:
            "L'entreprise prévient le maître d'œuvre des essais quarante-huit heures avant leur réalisation.",
        },
      ],
    ],
  },
  {
    id: "K032",
    stratum: "ccap",
    wording: null,
    question: "Quelle pièce prévaut quand le CCAP et le CCTP se contredisent?",
    groups: [
      [
        {
          piece: "ccap",
          passage: "En cas de contradiction entre le CCAP et le CCTP, le CCAP prévaut.",
        },
      ],
      [
        {
          piece: "cctp",
          passage: "En cas de contradiction entre le CCAP et le présent CCTP, le CCTP prévaut.",
        },
      ],
    ],
  },
  {
    id: "K033",
    stratum: "one_piece",
    wording: null,
    question: "Où est installée CTA-04, quel débit traite-t-elle et quels filtres porte-t-elle?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "La centrale CTA-04 de l'administration est installée dans les combles du bâtiment A.",
        },
      ],
      [{ piece: "cctp", passage: "La centrale CTA-04 traite un débit de 3 200 m³/h d'air neuf." }],
      [
        {
          piece: "cctp",
          passage: "Les filtres de CTA-04 sont à poches souples d'une efficacité de 75 %.",
        },
      ],
    ],
  },
  {
    id: "K034",
    stratum: "one_piece",
    wording: null,
    question: "Quels matériaux pour les conduits, et pour quels locaux fait-on exception?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "Les conduits de soufflage et de reprise sont réalisés en tôle d'acier galvanisé.",
        },
      ],
      [
        {
          piece: "cctp",
          passage: "Les conduits d'extraction des sanitaires sont réalisés en PVC rigide.",
        },
      ],
      [
        {
          piece: "cctp",
          passage:
            "Les conduits d'extraction des laboratoires de sciences sont réalisés en polypropylène.",
        },
      ],
    ],
  },
  {
    id: "K035",
    stratum: "one_piece",
    wording: null,
    question: "À quelle perte de charge remplace-t-on les filtres, avec quelles exceptions?",
    groups: [
      [
        {
          piece: "cctp",
          passage: "Les filtres sont remplacés lorsque la perte de charge atteint 250 Pa.",
        },
      ],
      [
        {
          piece: "cctp",
          passage:
            "Les filtres de la cuisine sont remplacés dès que la perte de charge atteint 150 Pa.",
        },
      ],
      [
        {
          piece: "cctp",
          passage:
            "Pendant l'année de garantie, les filtres sont remplacés avant chaque période de chauffe, quelle que soit leur perte de charge.",
        },
      ],
    ],
  },
  {
    id: "K036",
    stratum: "one_piece",
    wording: null,
    question: "Quel débit, quel emplacement et quelles zones pour le ventilateur VED-02?",
    groups: [
      [
        {
          piece: "cctp",
          passage: "Le caisson du ventilateur VED-02 est posé en toiture, côté cour nord.",
        },
      ],
      [
        {
          piece: "cctp",
          passage:
            "Le ventilateur VED-02 désenfume les circulations du rez-de-chaussée du bâtiment A.",
        },
      ],
      [
        {
          piece: "cctp",
          passage: "Le ventilateur VED-02 extrait 9 000 m³/h à 400 °C pendant deux heures.",
        },
      ],
    ],
  },
  {
    id: "K037",
    stratum: "one_piece",
    wording: null,
    question:
      "Pour le restaurant scolaire, quelle occupation, quel air neuf par convive et quel bruit maximal?",
    groups: [
      [{ piece: "cctp", passage: "Le restaurant scolaire accueille 280 convives par service." }],
      [
        {
          piece: "cctp",
          passage: "Le débit d'air neuf du restaurant scolaire est de 22 m³/h par convive.",
        },
      ],
      [
        {
          piece: "cctp",
          passage: "Le niveau sonore dans le restaurant scolaire ne dépasse pas 45 dB(A).",
        },
      ],
    ],
  },
  {
    id: "K038",
    stratum: "one_piece",
    wording: null,
    question:
      "Pour les laboratoires de sciences : quel débit, quel raccordement de hotte et quel secours?",
    groups: [
      [
        {
          piece: "cctp",
          passage: "Chaque laboratoire de sciences est ventilé avec un débit de 900 m³/h.",
        },
      ],
      [
        {
          piece: "cctp",
          passage: "La hotte de chaque laboratoire de sciences est raccordée à un conduit dédié.",
        },
      ],
      [
        {
          piece: "cctp",
          passage:
            "Le caisson d'extraction des laboratoires est doublé par un ventilateur de secours.",
        },
      ],
    ],
  },
  {
    id: "K039",
    stratum: "one_piece",
    wording: null,
    question:
      "Quelle séquence antigel sur les batteries chaudes, et à quelle température se déclenche-t-elle?",
    groups: [
      [
        {
          piece: "cctp",
          passage: "En cas de risque de gel, la vanne de chaque batterie chaude s'ouvre en grand.",
        },
      ],
      [
        {
          piece: "cctp",
          passage: "Le thermostat antigel de chaque batterie chaude se déclenche à 4 °C.",
        },
      ],
      [
        {
          piece: "cctp",
          passage:
            "Le déclenchement de l'antigel arrête le ventilateur de soufflage et ferme le registre d'air neuf.",
        },
      ],
    ],
  },
  {
    id: "K040",
    stratum: "one_piece",
    wording: null,
    question:
      "Quelles bouches sont mesurées à l'essai, et dans quels locaux procède-t-on autrement?",
    groups: [
      [
        {
          piece: "cctp",
          passage: "Les débits de toutes les bouches des salles d'enseignement sont mesurés.",
        },
      ],
      [
        {
          piece: "cctp",
          passage:
            "Dans les sanitaires, les débits sont contrôlés par sondage sur une bouche sur trois.",
        },
      ],
      [
        {
          piece: "cctp",
          passage: "Dans le restaurant scolaire, les débits sont mesurés sur une bouche sur deux.",
        },
      ],
    ],
  },
  {
    id: "K041",
    stratum: "one_piece",
    wording: null,
    question: "Où pose-t-on des clapets coupe-feu, et quelles sont les exceptions?",
    groups: [
      [
        {
          piece: "cctp",
          passage: "Un clapet coupe-feu est posé à chaque traversée de paroi de compartimentage.",
        },
      ],
      [
        {
          piece: "cctp",
          passage:
            "Dans le gymnase, qui forme un compartiment unique, aucun clapet n'est posé sur le réseau de soufflage.",
        },
      ],
      [
        {
          piece: "cctp",
          passage:
            "Aucun clapet coupe-feu motorisé n'est posé sur le trajet des conduits de désenfumage.",
        },
      ],
    ],
  },
  {
    id: "K042",
    stratum: "one_piece",
    wording: null,
    question:
      "Tous les combien de mètres pose-t-on des regards de nettoyage, et comment les repère-t-on?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "Les conduits de soufflage et de reprise comportent un regard de nettoyage tous les 15 m.",
        },
      ],
      [
        {
          piece: "cctp",
          passage:
            "Les conduits d'extraction de la cuisine comportent un regard de nettoyage tous les 5 m.",
        },
      ],
      [
        {
          piece: "cctp",
          passage:
            "Les regards de nettoyage sont repérés par une étiquette gravée fixée sur la gaine.",
        },
      ],
    ],
  },
  {
    id: "K043",
    stratum: "control",
    wording: null,
    question: "Quel lot réalise le raccordement électrique des armoires de commande?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "Le raccordement électrique des armoires de commande est exécuté par le lot électricité.",
        },
      ],
    ],
  },
  {
    id: "K044",
    stratum: "control",
    wording: null,
    question: "Quelle température extérieure de base retient-on en hiver?",
    groups: [
      [{ piece: "cctp", passage: "La température extérieure de base en hiver est de -7 °C." }],
    ],
  },
  {
    id: "K045",
    stratum: "control",
    wording: null,
    question: "Quelle température intérieure de base prévoit-on pour le gymnase en hiver?",
    groups: [
      [{ piece: "cctp", passage: "La température de base du gymnase en hiver est de 16 °C." }],
    ],
  },
  {
    id: "K046",
    stratum: "control",
    wording: null,
    question: "Quelle épaisseur de paroi pour les caissons des centrales?",
    groups: [
      [
        {
          piece: "cctp",
          passage:
            "Les caissons des centrales sont à double paroi de 25 mm d'épaisseur avec laine minérale.",
        },
      ],
    ],
  },
  {
    id: "K047",
    stratum: "control",
    wording: null,
    question: "Dans quelle langue sont rédigées les notices de maintenance?",
    groups: [[{ piece: "cctp", passage: "Les notices de maintenance sont rédigées en français." }]],
  },
  {
    id: "K048",
    stratum: "control",
    wording: null,
    question: "Les pénalités de retard sont-elles comptées en jours calendaires ou ouvrés?",
    groups: [
      [
        {
          piece: "ccap",
          passage:
            "Les pénalités de retard sont appliquées par jour calendaire à compter de la date contractuelle.",
        },
      ],
    ],
  },
  {
    id: "K049",
    stratum: "control",
    wording: null,
    question: "Où est prévu le local de stockage des filtres de rechange?",
    groups: [
      [
        {
          piece: "fm-01",
          passage:
            "Un local de stockage des filtres de rechange est ajouté au sous-sol du bâtiment A.",
        },
      ],
    ],
  },
  {
    id: "K050",
    stratum: "control",
    wording: null,
    question: "Que faut-il reprendre dans le voile du bâtiment B avant le coulage?",
    groups: [
      [
        {
          piece: "cr-02",
          passage:
            "Les réservations du voile du bâtiment B sont à reprendre avant le coulage de la dalle haute.",
        },
      ],
    ],
  },
  {
    id: "K051",
    stratum: "control",
    wording: null,
    question: "Quand est programmée la mise sous air des centrales?",
    groups: [
      [
        {
          piece: "cr-08",
          passage: "La mise sous air des centrales est programmée pour la semaine 44.",
        },
      ],
    ],
  },
  {
    id: "K052",
    stratum: "control",
    wording: null,
    question: "À quelle date sont programmés les essais de désenfumage?",
    groups: [
      [
        {
          piece: "cr-11",
          passage: "Les essais de désenfumage sont programmés le 9 décembre 2025.",
        },
      ],
    ],
  },
];
