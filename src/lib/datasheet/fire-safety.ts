// R28: which datasheets follow the fire safety exception. A datasheet of a smoke control package,
// or of no package in a project that has one; and, by the maintainer's prudent default
// (2026-12-05), a fire or smoke damper datasheet in any package, emergency lighting (R54) and
// fire alarm equipment (R62): marked so by a person, or, when no person decided, naming one of
// their terms. A false positive only hides "within" rows.

export type FireSafetyReason = "package" | "person" | "term";

// Damper wordings, folded as fold() writes them (review M2): with or without "de", the French
// abbreviations of a fire damper, and in English "fire" or "smoke" up to two words before
// "damper" (fire/smoke damper, fire-resisting damper, smoke control damper, smoke extract damper).
const DAMPER_TERMS = [
  "coupe feu",
  "pare flamme",
  "clapet cf",
  "ccf",
  "clapet desenfumage",
  "clapet de desenfumage",
  "volet desenfumage",
  "volet de desenfumage",
];
const ENGLISH_DAMPER = / (?:fire|smoke)(?: [a-z0-9]+){0,2} damper /;

/**
 * Lower case, compatibility forms and accents folded (ligatures such as "ﬁ" included), punctuation
 * as a single space, and each word without a plural ending ("clapets", "volets", "dampers",
 * "coupe-feux"): a missed damper would show what fire safety hides, so the reading leans towards
 * finding one.
 */
const fold = (text: string) =>
  ` ${text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .map((word) => (word.length > 3 ? word.replace(/[sx]$/, "") : word))
    .join(" ")} `;

/** Whether a text names a fire or smoke damper, in French or English. */
export function namesDamper(text: string): boolean {
  const folded = fold(text);
  return DAMPER_TERMS.some((term) => folded.includes(fold(term))) || ENGLISH_DAMPER.test(folded);
}

// Emergency lighting (maintainer's decision, 2026-12-07: treated as fire safety), folded as fold()
// writes them: an emergency lighting unit (BAES, BAEH), a safety, evacuation or anti-panic
// lighting, and in English emergency, escape, exit or safety up to two words before a light, a
// luminaire or a sign.
const EMERGENCY_LIGHTING_TERMS = [
  "baes",
  "baeh",
  "bloc autonome",
  "eclairage de securite",
  "eclairage securite",
  "eclairage d evacuation",
  "eclairage evacuation",
  "anti panique",
  "antipanique",
];
const ENGLISH_EMERGENCY_LIGHTING =
  / (?:emergency|escape|exit|safety)(?: [a-z0-9]+){0,2} (?:light|lighting|luminaire|sign) /;

/** Whether a text names emergency lighting equipment, in French or English. */
export function namesEmergencyLighting(text: string): boolean {
  const folded = fold(text);
  return (
    EMERGENCY_LIGHTING_TERMS.some((term) => folded.includes(fold(term))) ||
    ENGLISH_EMERGENCY_LIGHTING.test(folded)
  );
}

// Fire detection and alarm equipment (R62; fire detection is a fire safety rule, CLAUDE.md): a fire
// alarm control panel, a fire detection or alarm system, the fire safety system (SSI) and its
// centralised smoke control unit (CMSI), folded as fold() writes them. The bare "ECS" is left out
// on purpose: it is also the French domestic hot water (eau chaude sanitaire) of HVAC datasheets.
// In English "fire" or "smoke" up to two words before alarm, detection or detector. A false
// positive only hides "within" rows, and a person may mark a datasheet either way.
const FIRE_ALARM_TERMS = [
  "equipement de controle et de signalisation",
  "centrale d alarme incendie",
  "centrale de detection incendie",
  "alarme incendie",
  "detection incendie",
  "detecteur incendie",
  "detecteur de fumee",
  "systeme de securite incendie",
  "ssi",
  "cmsi",
  "centralisateur de mise en securite incendie",
];
const ENGLISH_FIRE_ALARM = / (?:fire|smoke)(?: [a-z0-9]+){0,2} (?:alarm|detection|detector) /;

/** Whether a text names fire detection or fire alarm equipment, in French or English. */
export function namesFireAlarm(text: string): boolean {
  const folded = fold(text);
  return (
    FIRE_ALARM_TERMS.some((term) => folded.includes(fold(term))) || ENGLISH_FIRE_ALARM.test(folded)
  );
}

// The database's reading of an emergency lighting requirement
// (is_emergency_lighting_version, migration 20270111101400), term for term.
const EMERGENCY_REQUIREMENT =
  /(s[ée]curit[ée]|secours|\bbaes\b|\bbaeh\b|balisage|[ée]vacuation|anti[- ]?pani|emergency|escape|egress|evacuation|safety|\bexit\b)/u;

/**
 * Whether a requirement version is an emergency lighting one, as the database reads it: an
 * illuminance, by its kind or its unit, whose text or passage names emergency lighting.
 */
export function emergencyLightingVersion(v: {
  text: string | null;
  passage: string | null;
  quantity_kind: string | null;
  unit: string | null;
}): boolean {
  const unit = (v.unit ?? "").replace(/\s/g, "").toLowerCase();
  if (v.quantity_kind !== "illuminance" && unit !== "lx" && unit !== "lux") return false;
  return EMERGENCY_REQUIREMENT.test(
    `${v.text ?? ""} ${v.passage ?? ""}`.normalize("NFC").toLowerCase(),
  );
}

/** Why a datasheet follows the fire safety exception, or null when it does not. */
export function fireSafetyReason(datasheet: {
  workPackageId: string | null;
  smokePackages: ReadonlySet<string>;
  /** A person's choice; null when nobody decided. */
  marked: boolean | null;
  /** Title, file name and extracted text. */
  text: string;
}): FireSafetyReason | null {
  const { workPackageId, smokePackages, marked, text } = datasheet;
  if (workPackageId ? smokePackages.has(workPackageId) : smokePackages.size > 0) return "package";
  if (marked !== null) return marked ? "person" : null;
  return namesDamper(text) || namesEmergencyLighting(text) || namesFireAlarm(text) ? "term" : null;
}
