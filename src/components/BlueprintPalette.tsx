import { useMemo, useState, type DragEvent } from "react";
import {
  ChevronDown,
  ChevronRight,
  FileInput,
  Search,
  Sparkles,
  Zap,
} from "lucide-react";
import type { ActivityDescriptor } from "../meridian";
import type { FormVersionPayload, JsonSchemaObject } from "../api/types";
import { classNames } from "../lib/format";

export const PALETTE_DRAG_MIME = "application/meridian-blueprint-node";

export interface BlueprintPaletteItem {
  id: string;
  kind: "human.form" | "activity" | "transform";
  label: string;
  subtitle: string;
  category: string;
  formKey?: string;
  formVersion?: number;
  activityKey?: string;
  outputMap?: Record<string, string>;
  suggestedId?: string;
}

const CUSTOM_HUMAN_FORM_TEMPLATE: BlueprintPaletteItem = {
  id: "human-custom",
  kind: "human.form",
  label: "Custom Human Form",
  subtitle: "custom-form@v1 · edit in Details",
  category: "Human Forms",
  formKey: "custom-form",
  formVersion: 1,
};

const TRANSFORM_PALETTE_TEMPLATES: BlueprintPaletteItem[] = [
  {
    id: "transform-blank",
    kind: "transform",
    label: "Pure Transform",
    subtitle: "Jint field shaper · immutable output",
    category: "Logic / Transform",
    suggestedId: "transform_fields",
    outputMap: {
      summary: "steps.intake_form.output.companyName",
    },
  },
  {
    id: "transform-normalize-vendor",
    kind: "transform",
    label: "Normalize Vendor Fields",
    subtitle: "uppercase + trimmed vendor tag",
    category: "Logic / Transform",
    suggestedId: "normalize_vendor",
    outputMap: {
      normalizedCompany:
        "steps.intake_form.output.companyName.trim().toUpperCase()",
      countryUpper: "steps.intake_form.output.countryCode.trim().toUpperCase()",
      auditTag:
        "steps.intake_form.output.countryCode.trim().toUpperCase() + '-' + steps.intake_form.output.companyName.trim().length",
    },
  },
];

function humanizeFormKeyOrKey(formKey: string): string {
  const words = formKey
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[-_\s]+/)
    .filter((word) => word.length > 0);
  if (words.length === 0) {
    return formKey;
  }
  return words
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function formFieldCount(form: FormVersionPayload): number {
  const schema = form.jsonSchema as JsonSchemaObject;
  return Object.keys(schema.properties ?? {}).length;
}

export function buildHumanFormPaletteItems(
  forms: FormVersionPayload[],
): BlueprintPaletteItem[] {
  const seen = new Set<string>();
  const items: BlueprintPaletteItem[] = [];

  for (const form of forms) {
    const key = `${form.formKey}@${form.version}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    items.push({
      id: `human-${key}`,
      kind: "human.form",
      label: humanizeFormKeyOrKey(form.formKey),
      subtitle: `${form.formKey}@v${form.version} · ${formFieldCount(
        form,
      )} fields`,
      category: "Human Forms",
      formKey: form.formKey,
      formVersion: form.version,
    });
  }

  items.push({ ...CUSTOM_HUMAN_FORM_TEMPLATE });
  return items;
}

export function buildActivityPaletteItems(
  activities: ActivityDescriptor[],
): BlueprintPaletteItem[] {
  return activities.map((activity) => ({
    id: `activity-${activity.key}`,
    kind: "activity",
    label: activity.displayName,
    subtitle: activity.key,
    category: activity.category,
    activityKey: activity.key,
  }));
}

export function buildTransformPaletteItems(): BlueprintPaletteItem[] {
  return TRANSFORM_PALETTE_TEMPLATES.map((item) => ({
    ...item,
    outputMap:
      item.outputMap === undefined ? undefined : { ...item.outputMap },
  }));
}

export function buildPaletteItems(
  activities: ActivityDescriptor[],
  forms: FormVersionPayload[],
): BlueprintPaletteItem[] {
  return [
    ...buildHumanFormPaletteItems(forms),
    ...buildTransformPaletteItems(),
    ...buildActivityPaletteItems(activities),
  ];
}

interface BlueprintPaletteProps {
  activities: ActivityDescriptor[];
  forms: FormVersionPayload[];
  onSpawn: (item: BlueprintPaletteItem) => void;
}

export function BlueprintPalette({
  activities,
  forms,
  onSpawn,
}: BlueprintPaletteProps) {
  const [search, setSearch] = useState("");
  const [humanOpen, setHumanOpen] = useState(true);
  const [transformOpen, setTransformOpen] = useState(true);
  const [activitiesOpen, setActivitiesOpen] = useState(true);

  const query = search.trim().toLowerCase();
  const humanItems = useMemo(() => {
    const items = buildHumanFormPaletteItems(forms);
    if (query.length === 0) {
      return items;
    }
    return items.filter((item) =>
      `${item.label} ${item.subtitle} ${item.category}`
        .toLowerCase()
        .includes(query),
    );
  }, [forms, query]);

  const activityItems = useMemo(() => {
    const items = buildActivityPaletteItems(activities);
    if (query.length === 0) {
      return items;
    }
    return items.filter((item) =>
      `${item.label} ${item.subtitle} ${item.category}`
        .toLowerCase()
        .includes(query),
    );
  }, [activities, query]);

  const transformItems = useMemo(() => {
    const items = buildTransformPaletteItems();
    if (query.length === 0) {
      return items;
    }
    return items.filter((item) =>
      `${item.label} ${item.subtitle} ${item.category}`
        .toLowerCase()
        .includes(query),
    );
  }, [query]);

  const handleDragStart = (
    event: DragEvent<HTMLButtonElement>,
    item: BlueprintPaletteItem,
  ) => {
    event.dataTransfer.setData(PALETTE_DRAG_MIME, JSON.stringify(item));
    event.dataTransfer.setData("text/plain", item.label);
    event.dataTransfer.effectAllowed = "move";
  };

  const renderItem = (item: BlueprintPaletteItem) => {
    const Icon =
      item.kind === "human.form"
        ? FileInput
        : item.kind === "transform"
          ? Sparkles
          : Zap;
    return (
      <button
        key={item.id}
        type="button"
        draggable
        className={classNames(
          "palette-item",
          item.kind === "human.form"
            ? "palette-item-human"
            : item.kind === "transform"
              ? "palette-item-transform"
              : "palette-item-activity",
        )}
        onDragStart={(event) => handleDragStart(event, item)}
        onClick={() => onSpawn(item)}
        title={`Drag onto the canvas or click to spawn ${item.label}`}
      >
        <span className="palette-item-icon">
          <Icon size={14} />
        </span>
        <span className="palette-item-copy">
          <strong>{item.label}</strong>
          <code>{item.subtitle}</code>
        </span>
      </button>
    );
  };

  return (
    <aside className="blueprint-palette">
      <div className="palette-heading">
        <h3>Blueprint Palette</h3>
        <p>Drag to canvas or click to spawn.</p>
      </div>
      <label className="palette-search">
        <Search size={13} />
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search nodes…"
          aria-label="Search blueprint nodes"
        />
      </label>

      <section className="palette-section">
        <button
          type="button"
          className="palette-section-header"
          onClick={() => setHumanOpen((open) => !open)}
        >
          {humanOpen ? (
            <ChevronDown size={13} />
          ) : (
            <ChevronRight size={13} />
          )}
          <span>Human Forms</span>
          <code>human.form · {humanItems.length}</code>
        </button>
        {humanOpen && (
          <div className="palette-section-body">
            {humanItems.length === 0 ? (
              <p className="palette-empty">No matching forms.</p>
            ) : (
              humanItems.map(renderItem)
            )}
          </div>
        )}
      </section>

      <section className="palette-section">
        <button
          type="button"
          className="palette-section-header"
          onClick={() => setTransformOpen((open) => !open)}
        >
          {transformOpen ? (
            <ChevronDown size={13} />
          ) : (
            <ChevronRight size={13} />
          )}
          <span>Logic / Transform</span>
          <code>transform · {transformItems.length}</code>
        </button>
        {transformOpen && (
          <div className="palette-section-body">
            {transformItems.length === 0 ? (
              <p className="palette-empty">No matching transforms.</p>
            ) : (
              transformItems.map(renderItem)
            )}
          </div>
        )}
      </section>

      <section className="palette-section">
        <button
          type="button"
          className="palette-section-header"
          onClick={() => setActivitiesOpen((open) => !open)}
        >
          {activitiesOpen ? (
            <ChevronDown size={13} />
          ) : (
            <ChevronRight size={13} />
          )}
          <span>Activities</span>
          <code>activity · {activityItems.length}</code>
        </button>
        {activitiesOpen && (
          <div className="palette-section-body">
            {activityItems.length === 0 ? (
              <p className="palette-empty">No matching activities.</p>
            ) : (
              activityItems.map(renderItem)
            )}
          </div>
        )}
      </section>
    </aside>
  );
}