import { describe, it, expect } from "vitest";
import type { SearchNodeItem } from "../../src/api/types";
import { GPU_SPECS, deviceMemoryBytes, gpuMemoryBytes, gpuComputeCapability, supportedCudaMajors } from "../../src/lib/gpuSpecs";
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

describe("nodes with more than one GPU model", () => {
  const P100 = "GP100GL [Tesla P100 PCIe 16GB]"; // 16 GB, CC 6.0: CUDA 11, 12
  const A100 = "GA100 [A100 PCIe 80GB]"; // 80 GB, CC 8.0: CUDA 11, 12, 13

  function mixedNode(uid: string, models: string[], extra: Partial<SearchNodeItem["gpu"]> = {}): SearchNodeItem {
    return {
      ...gpuNode(uid, models.join(", ")),
      gpu: {
        gpu: true,
        gpu_model: models.join(", "),
        gpu_count: models.length,
        devices: models.map((model) => ({ model, vendor: "NVIDIA", count: 1 })),
        ...extra,
      },
    };
  }

  const mixed = mixedNode("mixed", [P100, A100]);
  const GPU_ON = { ...DEFAULT_FILTERS, hasGpu: true };

  it("looks up each model's VRAM and reports the smallest", () => {
    expect(deviceMemoryBytes(mixed)).toEqual([16 * GiB, 80 * GiB]);
    expect(gpuMemoryBytes(mixed)).toBe(16 * GiB);
  });

  it("ignores the node-level gpu_memory, which can't describe two models", () => {
    expect(deviceMemoryBytes(mixedNode("m", [P100, A100], { gpu_memory: 1234 }))).toEqual([16 * GiB, 80 * GiB]);
  });

  it("supports only the CUDA versions every GPU supports", () => {
    expect(supportedCudaMajors(mixed)).toEqual([11, 12]);
    expect(gpuComputeCapability(mixed)).toBe("6.0");
  });

  it("knows nothing when one model is unknown", () => {
    const partly = mixedNode("partly", [A100, "Some Future GPU"]);
    expect(gpuMemoryBytes(partly)).toBeUndefined();
    expect(supportedCudaMajors(partly)).toEqual([]);
  });

  it("matches the VRAM filter only when every GPU meets it", () => {
    const nodes = [mixed, gpuNode("a100", A100)];
    expect(applyFilters(nodes, { ...GPU_ON, minGpuMemory: 16 * GiB }).map((n) => n.uid)).toEqual(["mixed", "a100"]);
    expect(applyFilters(nodes, { ...GPU_ON, minGpuMemory: 32 * GiB }).map((n) => n.uid)).toEqual(["a100"]);
  });

  it("matches the CUDA filter only when every GPU supports it", () => {
    const nodes = [mixed, gpuNode("a100", A100)];
    expect(applyFilters(nodes, { ...GPU_ON, cudaVersions: new Set([12]) }).map((n) => n.uid)).toEqual(["mixed", "a100"]);
    expect(applyFilters(nodes, { ...GPU_ON, cudaVersions: new Set([13]) }).map((n) => n.uid)).toEqual(["a100"]);
  });

  it("matches the advanced GPU Memory facet only when every GPU's VRAM is selected", () => {
    const nodes = [mixed, gpuNode("a100", A100)];
    expect(applyFilters(nodes, { ...DEFAULT_FILTERS, gpuMemories: new Set([80 * GiB]) }).map((n) => n.uid)).toEqual(["a100"]);
    expect(applyFilters(nodes, { ...DEFAULT_FILTERS, gpuMemories: new Set([16 * GiB, 80 * GiB]) }).map((n) => n.uid)).toEqual(["mixed", "a100"]);
  });
});
