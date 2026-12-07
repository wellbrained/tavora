// What the Overlay page's Sources panel lists, worked out from the page's view: what the setup holds, the rest by
// workspace, and a search across workspaces.
import type { LayoutSourceView, LayoutView } from "../../../shared/layout-view";
import { normalize } from "../../lib/search";

export interface SourceRow {
  key: string;
  name: string;
  /** A group of linked things shown as one line. */
  group: boolean;
  moduleId: string;
  module: string;
  /** The panel's own name; the module's where the panel isn't known. */
  panel: string;
  /** The panel's name where it is needed to tell things apart: two panels of the module list things in the workspace. */
  tag: string | null;
  workspaceId: string;
  workspace: string;
  /** A panel added as a whole, not a thing it listed. */
  whole: boolean;
  /** The item of the setup this row is, else null. */
  item: string | null;
  /** What a click adds: the panel's id and, for a thing, its key; null when it is in the setup. */
  add: { id: string; key?: string } | null;
}

/** In a workspace's section: a whole panel on its own row, or a module's things under its name. */
export type SourceEntry = { key: string; module: null; row: SourceRow } | { key: string; module: string; moduleId: string; rows: SourceRow[] };

export interface SourceSection {
  id: string;
  name: string;
  entries: SourceEntry[];
}

type View = Pick<LayoutView, "sources" | "items">;
type ModuleName = (moduleId: string) => string | undefined;

/** The setup's item that shows a panel as a whole, by the panel's id. */
const wholeItems = (view: View) => new Map(view.items.flatMap((item) => (item.target.kind === "panel" ? [[item.target.instanceId, item.id] as const] : [])));

/**
 * Every row that is in the setup or can be added, in the order the main process lists the panels and each panel its
 * things. A panel that lists things is never added as a whole; panels that can't go in aren't listed.
 */
export function sourceRows(view: View, moduleName: ModuleName): SourceRow[] {
  const inSetup = wholeItems(view);
  const listed = (source: LayoutSourceView) => source.children?.some((child) => child.item !== null || child.block === null) ?? false;
  const twins = (source: LayoutSourceView) => view.sources.some((other) => other.id !== source.id && other.workspaceId === source.workspaceId && other.moduleId === source.moduleId && listed(other));
  return view.sources.flatMap((source): SourceRow[] => {
    const module = moduleName(source.moduleId) ?? source.name;
    const tag = source.children && source.name !== module && twins(source) ? source.name : null;
    const shared = { moduleId: source.moduleId, module, panel: source.name, tag, workspaceId: source.workspaceId, workspace: source.from };
    if (source.children) {
      return source.children
        .filter((child) => child.item !== null || child.block === null)
        .map((child) => ({ ...shared, key: `${source.id}:${child.key}`, name: child.name, group: child.group, whole: false, item: child.item, add: child.item ? null : { id: source.id, key: child.key } }));
    }
    const item = inSetup.get(source.id) ?? null;
    if (!item && source.block !== null) return [];
    return [{ ...shared, key: source.id, name: source.name, group: false, whole: true, item, add: item ? null : { id: source.id } }];
  });
}

/**
 * What the setup holds, in its own order, so a new one comes last. An item no row stands for (its panel isn't running, the
 * thing is gone from it, or it is a whole panel from before its panel listed things) is still here.
 */
export function addedRows(view: View, rows: readonly SourceRow[], moduleName: ModuleName): SourceRow[] {
  return view.items.map((item) => {
    const row = rows.find((one) => one.item === item.id);
    if (row) return row;
    const { target } = item;
    const source: LayoutSourceView | undefined = target.kind === "panel" ? view.sources.find((one) => one.id === target.instanceId) : undefined;
    const module = moduleName(item.moduleId) ?? item.name;
    return {
      key: item.id,
      name: item.name,
      group: false,
      moduleId: item.moduleId,
      module,
      panel: source?.name ?? module,
      tag: null,
      workspaceId: item.keyTarget.workspaceId,
      workspace: item.from,
      whole: target.kind === "panel",
      item: item.id,
      add: null,
    };
  });
}

/** "Workspace › Module", with the panel named too where it tells two apart. */
export function whereLine(row: SourceRow): string {
  return `${row.workspace} › ${row.tag ? `${row.module}: ${row.tag}` : row.module}`;
}

/** The rows by workspace, and in each a module's things together under its name, in the rows' order. */
export function sourceSections(rows: readonly SourceRow[]): SourceSection[] {
  const sections = new Map<string, SourceSection>();
  for (const row of rows) {
    let section = sections.get(row.workspaceId);
    if (!section) sections.set(row.workspaceId, (section = { id: row.workspaceId, name: row.workspace, entries: [] }));
    if (row.whole) {
      section.entries.push({ key: row.key, module: null, row });
      continue;
    }
    const entry = section.entries.find((one) => one.module !== null && one.moduleId === row.moduleId);
    if (entry && entry.module !== null) entry.rows.push(row);
    else section.entries.push({ key: `${row.workspaceId}:${row.moduleId}`, module: row.module, moduleId: row.moduleId, rows: [row] });
  }
  return [...sections.values()];
}

/** The rows a search keeps: it matches the name, the panel, the module, the workspace and, for a group, the word for one. */
export function searchRows(rows: readonly SourceRow[], query: string, groupWord: string): SourceRow[] {
  const text = normalize(query.trim());
  return rows.filter((row) => normalize(`${row.name} ${row.panel} ${row.module} ${row.workspace} ${row.group ? groupWord : ""}`).includes(text));
}
