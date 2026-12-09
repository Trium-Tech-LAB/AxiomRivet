// R105: the settings a person may take from an earlier project when creating one, each by its
// own choice. The database writes each in the new project as an inserted row by that person.

export const PROJECT_SETTINGS = [
  "review_codes",
  "review_sheet_mapping",
  "reply_sheet_template",
  "tag_pattern",
  "durations",
  "remark_due_rule",
  "steering_windows",
  "calibration",
] as const;

export type ProjectSetting = (typeof PROJECT_SETTINGS)[number];

/** Rows written per setting chosen; 0 when the source project has none in force. */
export type SettingsTaken = Partial<Record<ProjectSetting, number>>;
