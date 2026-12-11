import { describe, it, expect } from "vitest";
import type { SearchNodeItem } from "../../src/api/types";
import { GPU_SPECS, gpuMemoryBytes, gpuComputeCapability, supportedCudaMajors } from "../../src/lib/gpuSpecs";
import { applyFilters, computeFacetCount, getActiveFilterChips, DEFAULT_FILTERS } from "../../src/lib/filters";

const GiB = 1024 ** 3;

// Every bare metal gpu_model string returned by api.chameleoncloud.org/nodes/search (2026-12-08).
const LIVE_GPU_MODELS = [
  "Arcturus GL-XL [Instinct MI100]",
  "GA100 [A100 PCIe 40GB]",
  "GA100 [A100 PCIe 80GB]",
  "GA100 [A100 SXM4 80GB]",
  "GA100GL [A30 PCIe]",
  "GH100 [H100 SXM5 94GB]",
  "GH200 96GB HBM3",
  "GK210GL [Tesla K80]",
  "GM200GL [Tesla M40]",
  "GP100GL [Tesla P100 PCIe 16GB]",
  "GP100GL [Tesla P100 SXM2 16GB]",
  "GV100GL [Tesla V100 PCIe 16GB]",
  "GV100GL [Tesla V100 PCIe 32GB]",
  "GV100GL [Tesla V100 SXM2 32GB]",
  "Ponte Vecchio XT (2 Tile) [Data Center GPU Max 1550]",
  "TU102GL [Quadro RTX 6000/8000]",
];

function gpuNode(uid: string, gpu_model: string, extra: Partial<SearchNodeItem["gpu"]> = {}): SearchNodeItem {
  return {
    uid,
    node_type: "gpu_test",
    site_id: "uc",
    cluster_id: "chameleon",
    availability: "available",
    gpu: { gpu: true, gpu_model, gpu_count: 1, ...extra },
  };
}

const NO_GPU: SearchNodeItem = { ...gpuNode("cpu", ""), gpu: { gpu: false } };

describe("GPU_SPECS", () => {
  it("has an entry for every GPU model the live API returns", () => {
    expect(LIVE_GPU_MODELS.filter((m) => !(m in GPU_SPECS))).toEqual([]);
  });

  it("gives a compute capability for every NVIDIA model", () => {
    const missing = Object.entries(GPU_SPECS)
      .filter(([m]) => !m.includes("MI100") && !m.includes("Max 1550"))
      .filter(([, s]) => !s.computeCapability)
      .map(([m]) => m);
    expect(missing).toEqual([]);
  });
});

describe("gpuMemoryBytes", () => {
  it("uses the lookup table", () => {
    expect(gpuMemoryBytes(gpuNode("a", "GA100 [A100 PCIe 80GB]"))).toBe(80 * GiB);
  });

  it("prefers the API value when present", () => {
    expect(gpuMemoryBytes(gpuNode("a", "GA100 [A100 PCIe 80GB]", { gpu_memory: 1234 }))).toBe(1234);
  });

  it("is undefined for unknown models and nodes without a GPU", () => {
    expect(gpuMemoryBytes(gpuNode("a", "Some Future GPU"))).toBeUndefined();
    expect(gpuMemoryBytes(NO_GPU)).toBeUndefined();
  });
});

describe("supportedCudaMajors", () => {
  it.each([
    ["GK210GL [Tesla K80]", [11]],
    ["GV100GL [Tesla V100 SXM2 32GB]", [11, 12]],
    ["TU102GL [Quadro RTX 6000/8000]", [11, 12, 13]],
    ["GH100 [H100 SXM5 94GB]", [11, 12, 13]],
    ["Arcturus GL-XL [Instinct MI100]", []],
  ])("%s supports CUDA %j", (model, expected) => {
    expect(supportedCudaMajors(gpuNode("a", model))).toEqual(expected);
  });

  it("exposes the compute capability", () => {
    expect(gpuComputeCapability(gpuNode("a", "GA100GL [A30 PCIe]"))).toBe("8.0");
  });
});

describe("VRAM and CUDA filters", () => {
  const nodes = [
    gpuNode("k80", "GK210GL [Tesla K80]"),
    gpuNode("v100", "GV100GL [Tesla V100 SXM2 32GB]"),
    gpuNode("a100", "GA100 [A100 PCIe 80GB]"),
    gpuNode("mi100", "Arcturus GL-XL [Instinct MI100]"),
    NO_GPU,
  ];
  // VRAM and CUDA filters only take effect with Has GPU on.
  const GPU_ON = { ...DEFAULT_FILTERS, hasGpu: true };

  it("filters by minimum VRAM per GPU", () => {
    const f = { ...GPU_ON, minGpuMemory: 32 * GiB };
    expect(applyFilters(nodes, f).map((n) => n.uid)).toEqual(["v100", "a100", "mi100"]);
  });

  it("filters by CUDA version, matching any selected", () => {
    expect(applyFilters(nodes, { ...GPU_ON, cudaVersions: new Set([13]) }).map((n) => n.uid)).toEqual(["a100"]);
    expect(applyFilters(nodes, { ...GPU_ON, cudaVersions: new Set([11]) }).map((n) => n.uid)).toEqual(["k80", "v100", "a100"]);
  });

  it("counts facets ignoring the facet's own selection", () => {
    const f = { ...GPU_ON, cudaVersions: new Set([13]) };
    expect(computeFacetCount(nodes, f, "cuda", 12)).toBe(2);
    expect(computeFacetCount(nodes, f, "gpuMemory", 16 * GiB)).toBe(1);
  });

  it("shows chips for both filters", () => {
    const chips = getActiveFilterChips({ ...GPU_ON, minGpuMemory: 40 * GiB, cudaVersions: new Set([12]) });
    expect(chips.map((c) => c.label)).toEqual(["Has GPU", "VRAM: 40 GB+", "CUDA: 12.x"]);
  });

  it("ignores VRAM and CUDA selections while Has GPU is off", () => {
    const f = { ...DEFAULT_FILTERS, minGpuMemory: 80 * GiB, cudaVersions: new Set([13]) };
    expect(applyFilters(nodes, f)).toHaveLength(nodes.length);
    expect(getActiveFilterChips(f)).toEqual([]);
  });

  it("clears VRAM and CUDA when the Has GPU chip is removed", () => {
    const f = { ...GPU_ON, minGpuMemory: 80 * GiB, cudaVersions: new Set([13]) };
    const hasGpuChip = getActiveFilterChips(f).find((c) => c.id === "hasGpu")!;
    const cleared = hasGpuChip.clear(f);
    expect(cleared.hasGpu).toBeNull();
    expect(cleared.minGpuMemory).toBeNull();
    expect(cleared.cudaVersions.size).toBe(0);
  });

  it("feeds the advanced GPU Memory facet from the table", () => {
    const f = { ...DEFAULT_FILTERS, gpuMemories: new Set([80 * GiB]) };
    expect(applyFilters(nodes, f).map((n) => n.uid)).toEqual(["a100"]);
  });
});
