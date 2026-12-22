import type { SearchNodeItem } from "../api/types";

export function nodeWarnings(node: SearchNodeItem): string[] {
  const warnings: string[] = [];
  if (node.availability === "maintenance") {
    warnings.push(
      node.disabled
        ? "An operator has disabled this node for maintenance."
        : "This node was automatically marked for maintenance.",
    );
  }
  if (node.restricted) {
    const reason = node.restricted_reason ? ` Reason: ${node.restricted_reason}` : "";
    warnings.push(`This node can only be reserved by authorized projects.${reason}`);
  }
  return warnings;
}
