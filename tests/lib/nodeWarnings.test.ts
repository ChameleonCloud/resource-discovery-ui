import { describe, it, expect } from "vitest";
import type { SearchNodeItem } from "../../src/api/types";
import { nodeWarnings } from "../../src/lib/nodeWarnings";

const node = (overrides: Partial<SearchNodeItem>): SearchNodeItem => ({
  uid: "n1",
  node_type: "compute_skylake",
  site_id: "uc",
  cluster_id: "chameleon",
  availability: "available",
  ...overrides,
});

const DISABLED = "An operator has disabled this node for maintenance.";
const AUTOMATIC = "This node was automatically marked for maintenance.";
const RESTRICTED = "This node can only be reserved by authorized projects.";

describe("nodeWarnings", () => {
  it.each([
    ["an open node", {}, []],
    ["a disabled node", { availability: "maintenance", disabled: true }, [DISABLED]],
    ["an unreservable node", { availability: "maintenance", disabled: false }, [AUTOMATIC]],
    ["a restricted node", { restricted: true }, [RESTRICTED]],
    ["a restricted node with a reason", { restricted: true, restricted_reason: "Class use" }, [`${RESTRICTED} Reason: Class use`]],
    ["a disabled and restricted node", { availability: "maintenance", disabled: true, restricted: true }, [DISABLED, RESTRICTED]],
  ] as [string, Partial<SearchNodeItem>, string[]][])("describes %s", (_, overrides, expected) => {
    expect(nodeWarnings(node(overrides))).toEqual(expected);
  });
});
