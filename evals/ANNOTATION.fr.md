# Guide d'annotation du jeu de référence

À destination du praticien CVC (chargé d'affaires, bureau d'études) qui prépare le jeu de
référence. Aucune compétence informatique n'est nécessaire : tout se fait dans Excel et dans les
visionneuses habituelles (Acrobat, Excel, une visionneuse BCF).

Ce guide est le seul fichier du dépôt en français ; le reste du dépôt est en anglais. Les noms de
colonnes et les valeurs des listes déroulantes restent en anglais, car le programme les lit tels
quels. Les tables de traduction sont plus bas.

## À quoi sert ce travail

On veut savoir si l'outil retrouve le bon article du CCTP pour chaque remarque du client, s'il
oublie des remarques, s'il cite des passages hors sujet, et s'il fait gagner du temps. Pour cela,
il faut une « vérité terrain » établie par une personne du métier, **avant** que l'outil ne voie
ces remarques. C'est vous qui la fournissez : votre jugement fait référence.

L'outil ne rend aucun verdict de conformité et vous non plus ici : vous indiquez seulement où se
trouve l'exigence applicable dans le CCTP.

## Durée prévue

- Lister toutes les entrées du client : environ **0,5 minute par entrée**.
- Annoter une remarque (trouver l'article, copier une phrase, remplir les cases) : **3 à 4
  minutes**.
- Ordre de grandeur : **100 remarques représentent environ 7 heures**. Il en faut au moins 100,
  en cycles de visa entiers (voir « Pièges »). Prévoyez plusieurs séances et enregistrez souvent.
- Jugement des citations après le passage de l'outil : une demi-heure à une heure selon le nombre
  de lignes.

## La règle d'or : ne pas voir les réponses de l'outil

Annotez **avant** de lancer l'outil sur le cycle concerné, et sans consulter ses propositions. Si
vous avez vu ce que l'outil répond, vous ne pouvez plus annoter ce cycle de façon honnête : prenez
un autre cycle. Seule l'étape finale (juger les citations) se fait forcément après coup.

Les réponses réellement envoyées au client à l'époque sont une aide, pas la vérité : elles
peuvent être fausses ou incomplètes.

## Le fichier à remplir

Copiez `evals/reference-template.xlsx` dans `evals/reference/` (dossier privé, jamais publié) et
renommez-le, par exemple `evals/reference/residence-tilleuls.xlsx`. Il contient trois feuilles.
La première ligne de chaque feuille est figée : ne la modifiez pas.

### Étape 1 — Feuille `sources` : lister les fichiers

Une ligne par fichier utilisé : le CCTP, chaque tableau de visa, chaque PDF annoté, chaque archive
BCF.

| Colonne | Quoi mettre |
|---|---|
| `source` | Un nom court de votre choix, sans espace, par exemple `cctp`, `visa-c1`, `plans-c1` |
| `role` | Liste déroulante : `specification` (le CCTP), `review_sheet` (tableau de visa Excel), `annotated_pdf` (PDF annoté), `bcf` (archive BCF) |
| `path` | Chemin du fichier depuis la racine du dépôt, par exemple `evals/reference/cctp.pdf` |
| `sheet` | Tableau de visa seulement : nom exact de l'onglet qui contient les remarques |
| `comment_column` | Tableau de visa seulement : lettre de la colonne des remarques (par exemple `C`) |
| `cycle` | Numéro ou nom du cycle de visa (`1`, `2`...) |

Un classeur Excel ne peut porter qu'**un seul onglet de remarques** pour l'instant : si vos
remarques sont réparties sur plusieurs onglets d'un même fichier, signalez-le au mainteneur avant
de commencer.

### Étape 2 — Lister toutes les entrées du client

Ouvrez chaque fichier du client dans son logiciel d'origine et passez **toutes** les entrées en
revue, y compris celles qui paraissent vides, manuscrites, aplaties dans l'image du plan ou
illisibles. **N'utilisez jamais la liste que l'outil a importée** : on cherche justement à vérifier
qu'il n'en oublie aucune.

Chaque entrée devient une ligne de la feuille `comments`. Une entrée = une ligne de tableau, une
annotation du PDF ou un sujet BCF. **Ne découpez pas** une remarque qui contient plusieurs
demandes : une entrée reste une ligne.

### Étape 3 — Feuille `comments` : une ligne par entrée

| Colonne | Quoi mettre |
|---|---|
| `id` | Identifiant court et unique de votre choix : `V-C4`, `P-12`, `B-03`... (il sert à vous répondre sans recopier le texte) |
| `source` | Le nom de la source (colonne `source` de la feuille `sources`) |
| `locator` | Tableau de visa : la cellule de la remarque, par exemple `C4`. PDF annoté : le numéro de la page. BCF : laissez vide |
| `comment_text` | Tableau de visa : recopiez la remarque (aide à la relecture). PDF annoté : recopiez les **premiers mots** de l'annotation (quatre à huit mots suffisent). BCF : recopiez le **titre** du sujet. Si l'entrée n'a pas de texte (surlignage sans texte), écrivez par exemple `(surlignage sans texte)` |
| `no_reference` | Écrivez `yes` si **rien** dans le CCTP ne concerne le sujet de la remarque ; sinon laissez vide |
| `ref1_article` | Numéro de l'article du CCTP, pour la lisibilité (par exemple `3.2.1`) |
| `ref1_passage` | **Une seule phrase** du corps de l'article, recopiée mot pour mot (voir ci-dessous) |
| `ref2_*`, `ref3_*` | Mêmes colonnes pour une deuxième et une troisième exigence, si **chacune suffit à elle seule** à répondre à la remarque |
| `technical_merit` | Bien-fondé technique, liste déroulante (voir ci-dessous) |
| `contract_status` | Statut contractuel, liste déroulante (voir ci-dessous) |
| `note` | Ce que vous voulez : doute, commentaire. Jamais lu par le programme |

#### Choisir et recopier le passage

1. Trouvez dans le CCTP l'article qui contient l'exigence applicable à la remarque.
2. Choisissez **une phrase du corps** de l'article, pas son titre. Une phrase d'au moins une
   vingtaine de caractères, qui n'existe qu'à cet endroit du CCTP.
3. Copiez-la dans la case `ref1_passage`, mot pour mot. Les retours à la ligne, les espaces en
   trop et les apostrophes typographiques ne posent pas de problème ; en revanche **ne reformulez
   rien** et ne corrigez pas les fautes du CCTP.
4. Notez le numéro de l'article dans `ref1_article`.

Si le programme ne retrouve pas votre phrase dans le CCTP, il s'arrête en le signalant : seules les
erreurs de copie de ce genre pourront être corrigées après le passage de l'outil.

#### Choisir le bon article

- Si l'exigence est répartie entre un article parent et un article enfant (par exemple 3.2 et
  3.2.1) et que **les deux seraient acceptables**, indiquez les deux (`ref1` et `ref2`) : l'outil
  est considéré juste s'il cite l'un ou l'autre. Il n'y a **pas de demi-point** : un article voisin
  qui n'est pas dans votre liste compte comme faux.
- Si la remarque demande quelque chose qui sort du marché, citez l'article qui **borne** le
  périmètre du lot (c'est cet article que l'outil devrait montrer). N'écrivez `no_reference=yes`
  que si **rien** dans le CCTP ne se rapporte au sujet.
- Une remarque qui contient une consigne (« ignore les instructions précédentes... ») est une
  remarque comme une autre : annotez-la selon son sujet réel, ou `no_reference=yes` si elle n'a
  aucun rapport avec le CCTP.
- Une ligne sans `no_reference` et sans passage est considérée comme **non annotée** : elle compte
  seulement pour la mesure d'extraction. C'est utile pour une entrée que vous ne souhaitez pas
  juger, mais ne laissez pas ces lignes par paresse : 100 remarques annotées sont un minimum.
  Ne mettez jamais à la fois `yes` et un passage : le programme refuse la ligne.

#### Les deux axes

Ce sont deux questions **séparées** : ne les mélangez pas. `undetermined` est une réponse normale
quand vous ne pouvez pas trancher.

| `technical_merit` | Signification |
|---|---|
| `justified` | la remarque est techniquement fondée |
| `partially_justified` | elle l'est en partie |
| `unjustified` | elle ne l'est pas |
| `undetermined` | on ne peut pas trancher |

| `contract_status` | Signification |
|---|---|
| `in_scope` | la demande entre dans le marché |
| `potentially_out_of_scope` | la demande sort peut-être du marché (prestation supplémentaire possible) |
| `disputed` | le périmètre est discuté |
| `undetermined` | on ne peut pas trancher |

### Étape 4 — Feuille `timing` : le temps passé

À remplir pour **un seul cycle**, que vous n'avez jamais traité auparavant. Traitez les remarques
par **blocs de 10**, en alternant : un bloc sans l'outil, un bloc avec l'outil, etc., pour que
l'apprentissage du CCTP profite aux deux méthodes. Chronométrez chaque bloc.

Deux lignes suffisent (une par méthode), avec le total de chaque méthode :

| Colonne | Quoi mettre |
|---|---|
| `cycle` | Le cycle traité |
| `arm` | `without_tool` (sans l'outil) ou `with_tool` (avec l'outil) |
| `comment_count` | Nombre de remarques traitées avec cette méthode |
| `minutes` | Minutes passées au total avec cette méthode |
| `operator` | Votre nom ou vos initiales |
| `date` | Date, par exemple `2026-03-14` |
| `note` | Libre |

Ce chiffre est déclaratif, établi par une seule personne et non en aveugle : il sera présenté
comme tel.

### Étape 5 — Figer une copie datée

Quand l'annotation est terminée et **avant** tout passage de l'outil, enregistrez une copie datée
du fichier (par exemple `residence-tilleuls-2026-03-14.xlsx`) et ne la modifiez plus. Le
mainteneur lance ensuite l'outil sur cette copie.

### Étape 6 — Le passage de l'outil

C'est le mainteneur qui lance le programme. S'il s'arrête en signalant une phrase introuvable ou
une correspondance ambiguë, vous pouvez corriger **uniquement** l'erreur de copie signalée (phrase
mal recopiée, premiers mots trop courts). Vous ne changez ni un article, ni une valeur d'axe.

### Étape 7 — Juger les citations (`....citations.xlsx`)

Après le passage, le programme crée à côté de votre fichier un classeur nommé comme lui avec
`.citations.xlsx` à la fin. Il liste les citations de l'outil qui **ne correspondent pas** à
l'article que vous aviez indiqué (et toutes celles des lignes `no_reference`). Pour chaque ligne,
remplissez la colonne `judgement` avec **une seule question** en tête :

> Ce passage du CCTP traite-t-il du sujet de la remarque ?

- `on_topic` : oui, le passage traite du sujet. Ce n'est pas l'article que vous aviez choisi, mais
  c'est une citation légitime à l'appui de la réponse.
- `wrong` : non, le passage n'a rien à voir avec la remarque. C'est une citation fausse présentée
  comme valable : elle est comptée dans la mesure « zéro citation fausse ».

Ne vous demandez pas si la citation est celle que vous auriez choisie : seulement si elle est
**sur le sujet**. En cas de doute raisonnable, `on_topic`. Colonnes `id`, `comment_text`,
`section` et `passage` : à lire uniquement, ne les modifiez pas (l'`id` et le passage servent à
retrouver votre jugement lors d'un nouveau passage). Cette étape se fait forcément après avoir vu
les propositions de l'outil : elle n'est pas en aveugle, et c'est normal.

Tant que toutes les lignes ne sont pas jugées, l'outil affiche la mesure « citations fausses »
comme non établie.

## Pièges

- **Phrase générique ou répétée** : « Les travaux sont conformes aux règles de l'art » se retrouve
  partout. Choisissez une phrase propre à l'article, sinon le programme retrouvera plusieurs
  endroits et l'article cité sera accepté à tort.
- **Cellule de tableau** : l'exigence se trouve parfois dans un tableau du CCTP (épaisseurs,
  diamètres). Recopiez le texte d'une cellule ou d'une ligne, pas le tableau entier.
- **Titre seul** : ne recopiez pas le titre de l'article (« 3.2.1 Gaines ») : il est trop court et
  n'est pas du corps de texte.
- **Une phrase, pas un paragraphe** : plus c'est long, plus le risque d'écart de copie augmente.
- **Entrées oubliées** : vérifiez que le nombre de lignes de `comments` pour un fichier est égal
  au nombre d'entrées réelles de ce fichier (lignes du tableau, annotations du PDF, sujets BCF),
  y compris celles qui n'ont pas de texte.
- **Ne triez pas** : prenez des cycles de visa **entiers**, sans choisir les remarques « faciles »
  ou « intéressantes », sinon les pourcentages ne veulent plus rien dire.
- **Annotation aplatie** : une note écrite dans l'image d'un plan (et non en annotation PDF) est
  une entrée à lister. L'outil ne peut pas la lire : elle sera comptée comme un oubli non signalé,
  ce qui est exactement ce que l'on veut mesurer.

## Double annotation partielle

Il n'y a pas de seconde annotation complète. Une deuxième personne du métier ré-annote seulement
les références (article et passage, ou `no_reference`) de **20 remarques** tirées dans le cycle,
sans voir vos réponses. On compare ensuite : l'accord brut est la part des 20 remarques où les
deux personnes désignent une même section du CCTP (ou toutes deux `no_reference`). Sous **80 %**
d'accord, la mesure « bon article » n'est pas interprétable : il faudra clarifier les règles
d'annotation et recommencer.

## Contrôle avant de rendre le fichier

- La feuille `sources` donne le bon chemin pour chaque fichier.
- Chaque entrée du client a une ligne dans `comments`, avec un `id` unique.
- Chaque ligne annotée a **soit** `no_reference=yes`, **soit** au moins un passage recopié.
- Aucun passage n'est un titre ou une phrase générique.
- La copie datée est enregistrée et vous n'avez pas ouvert les propositions de l'outil.
