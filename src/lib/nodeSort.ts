import type { SearchNodeItem } from "../api/types";

const nameCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/**
 * Orders nodes by node_name, case-insensitively and with numbers compared by
 * value ("nc2" before "nc10"). Nodes without a name go after named ones, and
 * uid breaks ties so the result never depends on the order the API returned.
 */
export function compareNodeNames(
  a: Pick<SearchNodeItem, "node_name" | "uid">,
  b: Pick<SearchNodeItem, "node_name" | "uid">,
): number {
  if (a.node_name && b.node_name) {
    const byName = nameCollator.compare(a.node_name, b.node_name);
    if (byName !== 0) return byName;
  } else if (a.node_name || b.node_name) {
    return a.node_name ? -1 : 1;
  }
  return a.uid.localeCompare(b.uid);
}
