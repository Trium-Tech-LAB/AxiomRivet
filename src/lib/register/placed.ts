import type { MessageKey } from "../../i18n";
import type { Placed } from "./rank";

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

/** What placed a row in the ranking, in words: the screen and the export say the same. */
export function placedLabel(t: Translate, placed: Placed) {
  if (placed.criterion !== 3)
    return t(`register.criteria.c${placed.criterion}`, { value: placed.value });
  const text = t("register.criteria.c3", {
    value: placed.on,
    needed: placed.neededOn,
    review: placed.reviewDays,
    reviewLevel: t(`register.calibration.levels.${placed.reviewLevel}`),
    margin: placed.marginDays,
    marginLevel: t(`register.calibration.levels.${placed.marginLevel}`),
  });
  return placed.missing.length === 0
    ? text
    : `${text} ${t("register.criteria.c3Missing", {
        durations: placed.missing.map((d) => t(`register.durations.${d}`)).join(", "),
      })}`;
}
