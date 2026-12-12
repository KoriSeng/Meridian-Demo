import { useMemo, useState } from "react";
import {
  ChevronDown,
  ExternalLink,
  KeyRound,
  ShieldCheck,
  Wifi,
  WifiOff,
  Workflow,
  X,
} from "lucide-react";
import type {
  AuthSession,
  ClientMode,
  PersonaDescriptor,
} from "../api/types";
import { classNames, copyToClipboard, formatJson, shortId } from "../lib/format";
import { StatusBadge } from "./StatusBadge";

export type LiveHealth = "unknown" | "checking" | "ok" | "error";

interface TopStudioHeaderProps {
  mode: ClientMode;
  onModeChange: (mode: ClientMode) => void;
  personas: readonly PersonaDescriptor[];
  persona: PersonaDescriptor;
  onPersonaChange: (name: string) => void;
  session: AuthSession | null;
  health: LiveHealth;
  onNotify: (title: string, message: string) => void;
}

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length < 2) {
    return null;
  }

  try {
    const normalized = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(
      normalized.length + ((4 - (normalized.length % 4)) % 4),
      "=",
    );
    const bytes = Uint8Array.from(atob(padded), (char) =>
      char.charCodeAt(0),
    );
    const json = new TextDecoder().decode(bytes);
    const parsed: unknown = JSON.parse(json);
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function TopStudioHeader({
  mode,
  onModeChange,
  personas,
  persona,
  onPersonaChange,
  session,
  health,
  onNotify,
}: TopStudioHeaderProps) {
  const [claimsOpen, setClaimsOpen] = useState(false);
  const claims = useMemo(
    () =>
      session === null
        ? null
        : decodeJwtPayload(session.accessToken),
    [session],
  );

  const handleCopyToken = async () => {
    if (session === null) {
      return;
    }
    const ok = await copyToClipboard(session.accessToken);
    onNotify(
      ok ? "Token copied" : "Copy failed",
      ok
        ? "The current bearer token is on your clipboard."
        : "Clipboard access was denied by the browser.",
    );
  };

  return (
    <header className="studio-header">
      <div className="studio-header-main">
        <div className="brand-block">
          <div className="brand-mark" aria-hidden="true">
            <Workflow size={23} />
          </div>
          <div>
            <div className="brand-title-row">
              <h1>Meridian Studio</h1>
              <span className="brand-tag">Interactive Demo</span>
            </div>
            <p className="brand-subtitle">
              Workflow DAG · Dual-Schema Forms · RBAC/RLS · Audit Trace
            </p>
          </div>
        </div>

        <div className="header-actions">
          <div className="mode-switch" role="group" aria-label="API mode">
            <button
              type="button"
              className={classNames(
                "mode-option",
                mode === "offline" && "active",
              )}
              onClick={() => onModeChange("offline")}
            >
              <WifiOff size={14} />
              Offline Demo
            </button>
            <button
              type="button"
              className={classNames(
                "mode-option",
                mode === "live" && "active",
              )}
              onClick={() => onModeChange("live")}
            >
              <Wifi size={14} />
              Live API
            </button>
          </div>

          {mode === "live" && (
            <div
              className={classNames(
                "health-pill",
                `health-${health}`,
              )}
              title="GET /health"
            >
              <span className="status-dot" aria-hidden="true" />
              {health === "checking" && "Checking /health…"}
              {health === "ok" && "API healthy"}
              {health === "error" && "API unreachable"}
              {health === "unknown" && "Live API"}
            </div>
          )}

          <a
            className="repo-link"
            href="https://github.com/KoriSeng/Meridian"
            target="_blank"
            rel="noreferrer"
          >
            <ShieldCheck size={15} />
            KoriSeng/Meridian
            <ExternalLink size={13} />
          </a>
        </div>
      </div>

      <div className="studio-header-context">
        <div className="persona-picker">
          <label htmlFor="persona-select">Active persona</label>
          <div className="select-wrap">
            <select
              id="persona-select"
              value={persona.name}
              onChange={(event) => onPersonaChange(event.target.value)}
            >
              {personas.map((option) => (
                <option key={option.name} value={option.name}>
                  {option.name}
                </option>
              ))}
            </select>
            <ChevronDown size={14} aria-hidden="true" />
          </div>
        </div>

        <div className="persona-meta">
          <div className="persona-meta-row">
            <span className="meta-label">tenant</span>
            <code>{session?.tenantId ?? persona.tenantId}</code>
          </div>
          <div className="persona-meta-row">
            <span className="meta-label">subject</span>
            <code>{session?.subject ?? persona.subject}</code>
          </div>
        </div>

        <div className="role-badges" aria-label="Active roles">
          {(session?.roles ?? persona.roles).map((role) => (
            <span key={role} className="role-badge">
              {role}
            </span>
          ))}
        </div>

        <p className="persona-description">{persona.description}</p>

        <button
          type="button"
          className="claims-button"
          onClick={() => setClaimsOpen((open) => !open)}
          disabled={session === null}
        >
          <KeyRound size={14} />
          JWT claims
        </button>
      </div>

      {claimsOpen && session !== null && (
        <div className="claims-popover" role="dialog" aria-label="JWT claims">
          <div className="claims-popover-header">
            <div>
              <h3>Decoded JWT claims</h3>
              <p>
                {mode === "offline"
                  ? "Synthetic offline token (unsigned demo claims)"
                  : "Bearer token minted by POST /dev/token"}
              </p>
            </div>
            <button
              type="button"
              className="icon-button"
              onClick={() => setClaimsOpen(false)}
              aria-label="Close claims"
            >
              <X size={16} />
            </button>
          </div>
          <div className="claims-token-row">
            <code>{shortId(session.accessToken, 52)}</code>
            <button
              type="button"
              className="secondary-button small"
              onClick={handleCopyToken}
            >
              Copy token
            </button>
          </div>
          <div className="claims-grid">
            <div>
              <span className="meta-label">tenantId</span>
              <code>{session.tenantId}</code>
            </div>
            <div>
              <span className="meta-label">subject</span>
              <code>{session.subject}</code>
            </div>
            <div>
              <span className="meta-label">displayName</span>
              <code>{session.displayName}</code>
            </div>
            <div>
              <span className="meta-label">persona</span>
              <code>{session.persona}</code>
            </div>
          </div>
          <pre className="json-code claims-json">
            <code>{formatJson(claims ?? {})}</code>
          </pre>
          <div className="claims-footer">
            <StatusBadge status={mode === "offline" ? "offline" : "live"} />
            <span>
              Roles are asserted by the dev stub issuer and mapped by Meridian
              OIDC.
            </span>
          </div>
        </div>
      )}
    </header>
  );
}