import { Link } from "@tanstack/react-router";
import type { ItemKind } from "@/lib/steering/build";

// The screen a steering line (R41), a deadline (R46) or an alert opens, at its item.

/** The screen a line opens, at its item. */
export function ItemLink({
  item,
  projectId,
  children,
}: {
  item: { kind: ItemKind | "question" | "tender_quote"; id: string };
  projectId: string;
  children: React.ReactNode;
}) {
  const className = "text-link hover:underline";
  const hash = `item-${item.id}`;
  const params = { projectId };
  switch (item.kind) {
    case "document":
      return (
        <Link
          to="/projects/$projectId/register"
          params={params}
          search={{ entry: item.id }}
          className={className}
        >
          {children}
        </Link>
      );
    case "remark":
      return (
        <Link to="/projects/$projectId/follow-up" params={params} hash={hash} className={className}>
          {children}
        </Link>
      );
    case "change_order":
      return (
        <Link
          to="/projects/$projectId/change-orders"
          params={params}
          hash={hash}
          className={className}
        >
          {children}
        </Link>
      );
    case "check":
      return (
        <Link
          to="/projects/$projectId/checks"
          params={params}
          search={{ full: true }}
          hash={hash}
          className={className}
        >
          {children}
        </Link>
      );
    case "interface":
      return (
        <Link
          to="/projects/$projectId/interfaces"
          params={params}
          hash={hash}
          className={className}
        >
          {children}
        </Link>
      );
    case "pm_question":
      return (
        <Link
          to="/projects/$projectId/pm-questions"
          params={params}
          hash={hash}
          className={className}
        >
          {children}
        </Link>
      );
    case "equipment":
      return (
        <Link
          to="/projects/$projectId/equipment"
          params={params}
          search={{ full: true }}
          hash={hash}
          className={className}
        >
          {children}
        </Link>
      );
    case "snag":
      return (
        <Link
          to="/projects/$projectId/snags"
          params={params}
          search={{ full: true }}
          hash={hash}
          className={className}
        >
          {children}
        </Link>
      );
    case "question":
      return (
        <Link to="/projects/$projectId/questions" params={params} hash={hash} className={className}>
          {children}
        </Link>
      );
    case "tender_quote":
      return (
        <Link
          to="/projects/$projectId/tender-quotes"
          params={params}
          hash={hash}
          className={className}
        >
          {children}
        </Link>
      );
  }
}
