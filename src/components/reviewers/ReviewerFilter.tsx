// R99: the filter by reviewer of the remarks, the register, the steering view and the register of
// refusals. A reviewer's id, or the returned files whose reviewer is not recorded.
import { useNavigate } from "@tanstack/react-router";
import { useId } from "react";
import { useT } from "@/i18n";
import { NOT_RECORDED, type Reviewer } from "@/lib/reviewers/reviewers";
import { selectClass } from "@/lib/utils";

export function ReviewerFilter({
  reviewers,
  value,
}: {
  reviewers: Reviewer[];
  value: string | undefined;
}) {
  const t = useT();
  const id = useId();
  const navigate = useNavigate();
  if (reviewers.length === 0) return null;
  return (
    <span className="inline-flex items-center gap-2 text-sm">
      <label htmlFor={id}>{t("reviewers.filter")}</label>
      <select
        id={id}
        className={selectClass}
        value={value ?? ""}
        onChange={(e) =>
          navigate({
            to: ".",
            search: (s: Record<string, unknown>) => ({
              ...s,
              reviewer: e.target.value || undefined,
            }),
          })
        }
      >
        <option value="">{t("reviewers.all")}</option>
        {reviewers.map((r) => (
          <option key={r.id} value={r.id}>
            {r.label}
          </option>
        ))}
        <option value={NOT_RECORDED}>{t("reviewers.notRecorded")}</option>
      </select>
    </span>
  );
}
