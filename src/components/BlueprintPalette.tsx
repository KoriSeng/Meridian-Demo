import { useMemo, useState, type DragEvent } from "react";
import {
  ChevronDown,
  ChevronRight,
  FileInput,
  Search,
  Zap,
} from "lucide-react";
import type { ActivityDescriptor } from "../meridian";
import { classNames } from "../lib/format";

export const PALETTE_DRAG_MIME = "application/meridian-blueprint-node";

export interface BlueprintPaletteItem {
  id: string;
  kind: "human.form" | "activity";
  label: string;
  subtitle: string;
  category: string;
  formKey?: string;
  formVersion?: number;
  activityKey?: string;
}

const HUMAN_FORM_TEMPLATES: Array<
  Omit<BlueprintPaletteItem, "kind" | "category"> & {
    category?: string;
  }
> = [
  {
    id: "human-vendor-profile",
    label: "Vendor Profile",
    subtitle: "vendor-profile@v1",
    formKey: "vendor-profile",
    formVersion: 1,
  },
  {
    id: "human-risk-signoff",
    label: "Risk Sign-Off",
    subtitle: "risk-signoff@v1",
    formKey: "risk-signoff",
    formVersion: 1,
  },
  {
    id: "human-compliance-review",
    label: "Compliance Review",
    subtitle: "compliance-review@v1",
    formKey: "compliance-review",
    formVersion: 1,
  },
  {
    id: "human-custom",
    label: "Custom Human Form",
    subtitle: "custom-form@v1 · edit in Details",
    formKey: "custom-form",
    formVersion: 1,
  },
];

export function buildHumanFormPaletteItems(): BlueprintPaletteItem[] {
  return HUMAN_FORM_TEMPLATES.map((template) => ({
    ...template,
    kind: "human.form",
    category: "Human Forms",
  }));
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

export function buildPaletteItems(
  activities: ActivityDescriptor[],
): BlueprintPaletteItem[] {
  return [
    ...buildHumanFormPaletteItems(),
    ...buildActivityPaletteItems(activities),
  ];
}

interface BlueprintPaletteProps {
  activities: ActivityDescriptor[];
  onSpawn: (item: BlueprintPaletteItem) => void;
}

export function BlueprintPalette({
  activities,
  onSpawn,
}: BlueprintPaletteProps) {
  const [search, setSearch] = useState("");
  const [humanOpen, setHumanOpen] = useState(true);
  const [activitiesOpen, setActivitiesOpen] = useState(true);

  const query = search.trim().toLowerCase();
  const humanItems = useMemo(() => {
    const items = buildHumanFormPaletteItems();
    if (query.length === 0) {
      return items;
    }
    return items.filter((item) =>
      `${item.label} ${item.subtitle} ${item.category}`
        .toLowerCase()
        .includes(query),
    );
  }, [query]);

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

  const handleDragStart = (
    event: DragEvent<HTMLButtonElement>,
    item: BlueprintPaletteItem,
  ) => {
    event.dataTransfer.setData(PALETTE_DRAG_MIME, JSON.stringify(item));
    event.dataTransfer.setData("text/plain", item.label);
    event.dataTransfer.effectAllowed = "move";
  };

  const renderItem = (item: BlueprintPaletteItem) => {
    const Icon = item.kind === "human.form" ? FileInput : Zap;
    return (
      <button
        key={item.id}
        type="button"
        draggable
        className={classNames(
          "palette-item",
          item.kind === "human.form"
            ? "palette-item-human"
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