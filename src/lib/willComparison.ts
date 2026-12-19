export interface WillVersionSnapshot {
  version: number;
  fields: Record<string, string | number>;
}

export interface WillFieldDiff {
  field: string;
  left: string | number | undefined;
  right: string | number | undefined;
  status: "unchanged" | "modified" | "added" | "removed";
}

export function compareWillVersions(
  left: WillVersionSnapshot,
  right: WillVersionSnapshot,
): WillFieldDiff[] {
  const keys = Array.from(new Set([...Object.keys(left.fields), ...Object.keys(right.fields)])).sort();
  return keys.map((field) => {
    const l = left.fields[field];
    const r = right.fields[field];
    let status: WillFieldDiff["status"] = "unchanged";
    if (l === undefined && r !== undefined) status = "added";
    else if (l !== undefined && r === undefined) status = "removed";
    else if (l !== r) status = "modified";
    return { field, left: l, right: r, status };
  });
}

export function mergeWillVersions(
  left: WillVersionSnapshot,
  right: WillVersionSnapshot,
  preferRightFields: string[],
): Record<string, string | number> {
  const merged: Record<string, string | number> = { ...left.fields };
  for (const field of preferRightFields) {
    if (right.fields[field] !== undefined) {
      merged[field] = right.fields[field];
    }
  }
  return merged;
}
