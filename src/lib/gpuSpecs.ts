import type { SearchNodeItem } from "../api/types";

/**
 * GPU facts the reference API doesn't provide yet. The inspector only sees PCI
 * IDs, so VRAM and compute capability aren't in the node data. This table fills
 * the gap until the API serves them. If the API sends `gpu_memory`, that wins.
 *
 * Keys are the exact `gpu.gpu_model` strings the API returns (pci.ids names).
 * When the reference data adds a new GPU, add it here too; tests/lib/gpuSpecs.test.ts
 * lists the live model names so a missing entry fails a test.
 *
 * Sources (checked 2026-12-08):
 * - Compute capability: https://developer.nvidia.com/cuda-gpus and
 *   https://developer.nvidia.com/cuda-legacy-gpus (K80, M40, P100, V100).
 * - VRAM: the model name where it includes a size; otherwise the vendor datasheet
 *   noted on the entry.
 */
export interface GpuSpec {
  /** VRAM per GPU, in GiB. Undefined when the hardware hasn't been checked. */
  memoryGib?: number;
  /** NVIDIA compute capability, e.g. "8.0". Undefined for non-NVIDIA GPUs. */
  computeCapability?: string;
}

export const GPU_SPECS: Record<string, GpuSpec> = {
  "GK210GL [Tesla K80]": { memoryGib: 12, computeCapability: "3.7" }, // board = 2 GPUs × 12 GB (NVIDIA K80 board spec BD-07317-001)
  // Sold as 12 GB and 24 GB with the same PCI ID. nvidia-smi on a CHI@TACC gpu_m40 node
  // (2026-12-08) showed 11520 MiB, which is 12 GiB less the 6.25% ECC reserve.
  "GM200GL [Tesla M40]": { memoryGib: 12, computeCapability: "5.2" },
  "GP100GL [Tesla P100 PCIe 16GB]": { memoryGib: 16, computeCapability: "6.0" },
  "GP100GL [Tesla P100 SXM2 16GB]": { memoryGib: 16, computeCapability: "6.0" },
  "GV100GL [Tesla V100 PCIe 16GB]": { memoryGib: 16, computeCapability: "7.0" },
  "GV100GL [Tesla V100 PCIe 32GB]": { memoryGib: 32, computeCapability: "7.0" },
  "GV100GL [Tesla V100 SXM2 32GB]": { memoryGib: 32, computeCapability: "7.0" },
  // pci.ids can't tell the 6000 (24 GB) from the 8000 (48 GB). nvidia-smi on a CHI@UC
  // gpu_rtx_6000 node (2026-12-08) showed "Quadro RTX 6000" with 24576 MiB.
  "TU102GL [Quadro RTX 6000/8000]": { memoryGib: 24, computeCapability: "7.5" },
  "GA100 [A100 PCIe 40GB]": { memoryGib: 40, computeCapability: "8.0" },
  "GA100 [A100 PCIe 80GB]": { memoryGib: 80, computeCapability: "8.0" },
  "GA100 [A100 SXM4 80GB]": { memoryGib: 80, computeCapability: "8.0" },
  "GA100GL [A30 PCIe]": { memoryGib: 24, computeCapability: "8.0" }, // NVIDIA A30 datasheet
  // 10de:2339 in pci.ids, distinct from the 80 GB SXM5 (10de:2330). No public NVIDIA datasheet
  // lists this SKU, so 94 GB rests on the PCI ID name. Unconfirmed on the hardware.
  "GH100 [H100 SXM5 94GB]": { memoryGib: 94, computeCapability: "9.0" },
  "GH200 96GB HBM3": { memoryGib: 96, computeCapability: "9.0" },
  "Arcturus GL-XL [Instinct MI100]": { memoryGib: 32 }, // AMD MI100 product page; ROCm, not CUDA
  "Ponte Vecchio XT (2 Tile) [Data Center GPU Max 1550]": { memoryGib: 128 }, // Intel Max 1550 spec page; oneAPI, not CUDA
};

/**
 * CUDA toolkit major versions and the compute capabilities each can build for, per NVIDIA's
 * release notes: 11.0 dropped 3.0/3.2 and 11.8 added 9.0 (Hopper); 12.0 dropped 3.5/3.7;
 * 13.0 dropped everything below 7.5 (Maxwell, Pascal, Volta).
 */
export const CUDA_MAJOR_VERSIONS: { major: number; minCc: number; maxCc: number }[] = [
  { major: 11, minCc: 3.5, maxCc: 9.0 },
  { major: 12, minCc: 5.0, maxCc: Infinity },
  { major: 13, minCc: 7.5, maxCc: Infinity },
];

const GiB = 1024 ** 3;

export function gpuSpec(n: SearchNodeItem): GpuSpec | undefined {
  if (!n.gpu?.gpu || !n.gpu.gpu_model) return undefined;
  return GPU_SPECS[n.gpu.gpu_model];
}

/** VRAM per GPU in bytes: the API's value if present, else the lookup table. */
export function gpuMemoryBytes(n: SearchNodeItem): number | undefined {
  if (!n.gpu?.gpu) return undefined;
  if (n.gpu.gpu_memory != null) return n.gpu.gpu_memory;
  const gib = gpuSpec(n)?.memoryGib;
  return gib != null ? gib * GiB : undefined;
}

export function gpuComputeCapability(n: SearchNodeItem): string | undefined {
  return gpuSpec(n)?.computeCapability;
}

/** CUDA major versions that can target this node's GPU; empty for non-NVIDIA or unknown GPUs. */
export function supportedCudaMajors(n: SearchNodeItem): number[] {
  const cc = gpuComputeCapability(n);
  if (!cc) return [];
  const v = Number(cc);
  return CUDA_MAJOR_VERSIONS.filter((c) => v >= c.minCc && v <= c.maxCc).map((c) => c.major);
}

export const GPU_MEMORY_TIERS: { label: string; bytes: number }[] = [
  { label: "16 GB+", bytes: 16 * GiB },
  { label: "24 GB+", bytes: 24 * GiB },
  { label: "32 GB+", bytes: 32 * GiB },
  { label: "40 GB+", bytes: 40 * GiB },
  { label: "80 GB+", bytes: 80 * GiB },
];
