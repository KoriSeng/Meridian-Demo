import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { copyToClipboard, formatJson } from "../lib/format";

interface JsonPanelProps {
  title: string;
  value: unknown;
  subtitle?: string;
  emptyMessage?: string;
  maxHeight?: number;
}

export function JsonPanel({
  title,
  value,
  subtitle,
  emptyMessage = "No data available.",
  maxHeight = 420,
}: JsonPanelProps) {
  const [copied, setCopied] = useState(false);
  const text =
    value === null || value === undefined
      ? ""
      : formatJson(value);

  const handleCopy = async () => {
    if (text.length === 0) {
      return;
    }
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    }
  };

  return (
    <section className="json-panel">
      <header className="json-panel-header">
        <div>
          <h3>{title}</h3>
          {subtitle !== undefined && <p>{subtitle}</p>}
        </div>
        <button
          type="button"
          className="icon-button"
          onClick={handleCopy}
          disabled={text.length === 0}
          title="Copy JSON"
        >
          {copied ? <Check size={15} /> : <Copy size={15} />}
        </button>
      </header>
      {text.length === 0 ? (
        <div className="empty-state compact">{emptyMessage}</div>
      ) : (
        <pre className="json-code" style={{ maxHeight }}>
          <code>{text}</code>
        </pre>
      )}
    </section>
  );
}