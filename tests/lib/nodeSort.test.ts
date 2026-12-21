import { describe, it, expect } from "vitest";
import { compareNodeNames } from "../../src/lib/nodeSort";

const byName = (node_name: string | undefined, uid = `uid-${node_name}`) => ({ node_name, uid });
const sortNames = (...names: (string | undefined)[]) =>
  names.map((n) => byName(n)).sort(compareNodeNames).map((n) => n.node_name);

describe("compareNodeNames", () => {
  it("orders by name, not uid", () => {
    const nodes = [byName("nc03", "a"), byName("nc01", "c"), byName("nc02", "b")];
    expect(nodes.sort(compareNodeNames).map((n) => n.node_name)).toEqual(["nc01", "nc02", "nc03"]);
  });

  it("compares numbers inside names by value", () => {
    expect(sortNames("nc10", "nc2", "nc1")).toEqual(["nc1", "nc2", "nc10"]);
  });

  it("ignores case", () => {
    expect(sortNames("p3-cpu-010", "P3-CPU-002")).toEqual(["P3-CPU-002", "p3-cpu-010"]);
  });

  it("puts nodes without a name last", () => {
    expect(sortNames(undefined, "nc02", "nc01")).toEqual(["nc01", "nc02", undefined]);
    expect(sortNames("", "nc01")).toEqual(["nc01", ""]);
  });

  it("breaks ties by uid", () => {
    const nodes = [byName("nc01", "b"), byName("nc01", "a"), byName(undefined, "d"), byName(undefined, "c")];
    expect(nodes.sort(compareNodeNames).map((n) => n.uid)).toEqual(["a", "b", "c", "d"]);
  });
});
