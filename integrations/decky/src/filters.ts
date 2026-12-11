export const filterValues = ["all", "locked", "unlocked", "pinned"] as const;
export type AchievementFilter = typeof filterValues[number];

// Keep the view selection while Steam unmounts/reopens the Quick Access panel.
// Invalid callbacks must not replace the current selection with undefined/All.
let current: AchievementFilter = "all";
export function getFilter(): AchievementFilter { return current; }
export function selectFilter(selection: unknown): AchievementFilter | undefined {
  const value = selection && typeof selection === "object" && "data" in selection ? selection.data : selection;
  if (typeof value !== "string" || !filterValues.includes(value as AchievementFilter)) return undefined;
  current = value as AchievementFilter;
  return current;
}
