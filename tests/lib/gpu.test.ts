import { describe, it, expect } from "vitest";
import type { GpuInfo } from "../../src/api/types";
import { formatGpus, gpuDevices } from "../../src/lib/gpu";

const P100 = "GP100GL [Tesla P100 PCIe 16GB]";
const V100 = "GV100GL [Tesla V100 PCIe 16GB]";

const MIXED: GpuInfo = {
  gpu: true,
  gpu_count: 2,
  gpu_model: `${P100}, ${V100}`,
  gpu_vendor: "NVIDIA",
  devices: [
    { model: P100, vendor: "NVIDIA", count: 1 },
    { model: V100, vendor: "NVIDIA", count: 1 },
  ],
};

describe("gpuDevices", () => {
  it("returns nothing for a node without a GPU", () => {
    expect(gpuDevices(undefined)).toEqual([]);
    expect(gpuDevices({ gpu: false })).toEqual([]);
  });

  it("returns devices when the data has them", () => {
    expect(gpuDevices(MIXED)).toEqual(MIXED.devices);
  });

  it("builds one device from the old fields when devices is missing", () => {
    expect(gpuDevices({ gpu: true, gpu_count: 4, gpu_model: "GA100 [A100 PCIe 80GB]", gpu_vendor: "NVIDIA" })).toEqual([
      { model: "GA100 [A100 PCIe 80GB]", vendor: "NVIDIA", count: 4 },
    ]);
  });

  it("falls back to the old fields when devices is empty", () => {
    expect(gpuDevices({ gpu: true, gpu_count: 1, gpu_model: "A30", devices: [] })).toEqual([
      { model: "A30", vendor: undefined, count: 1 },
    ]);
  });
});

describe("formatGpus", () => {
  it("joins each model with its count and vendor", () => {
    expect(formatGpus(MIXED, { count: true, vendor: true })).toBe(`1× NVIDIA ${P100} + 1× NVIDIA ${V100}`);
  });

  it("leaves out counts and vendors unless asked", () => {
    expect(formatGpus(MIXED)).toBe(`${P100} + ${V100}`);
    expect(formatGpus(MIXED, { vendor: true })).toBe(`NVIDIA ${P100} + NVIDIA ${V100}`);
  });

  it("formats a single model the way the node card always has", () => {
    expect(formatGpus({ gpu: true, gpu_count: 2, gpu_model: V100, gpu_vendor: "NVIDIA" }, { count: true, vendor: true }))
      .toBe(`2× NVIDIA ${V100}`);
  });

  it("says Yes when no model is named, and No without a GPU", () => {
    expect(formatGpus({ gpu: true })).toBe("Yes");
    expect(formatGpus({ gpu: false })).toBe("No");
    expect(formatGpus(undefined)).toBe("No");
  });
});
