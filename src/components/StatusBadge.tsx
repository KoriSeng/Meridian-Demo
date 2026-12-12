import { classNames } from "../lib/format";

const STATUS_CLASS: Record<string, string> = {
  pending: "status-pending",
  running: "status-running",
  suspended: "status-suspended",
  succeeded: "status-succeeded",
  completed: "status-succeeded",
  failed: "status-failed",
  draft: "status-draft",
  published: "status-published",
  ok: "status-succeeded",
  error: "status-failed",
  checking: "status-running",
  unknown: "status-pending",
};

interface StatusBadgeProps {
  status: string;
  compact?: boolean;
}

export function StatusBadge({ status, compact = false }: StatusBadgeProps) {
  const normalized = status.toLowerCase();
  return (
    <span
      className={classNames(
        "status-badge",
        STATUS_CLASS[normalized] ?? "status-pending",
        compact && "status-badge-compact",
      )}
    >
      <span className="status-dot" aria-hidden="true" />
      {status}
    </span>
  );
}