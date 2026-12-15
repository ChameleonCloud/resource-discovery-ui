import type { GpuDevice, GpuInfo } from "../api/types";

/**
 * The node's GPU models, each with its count. Empty when the node has no GPU.
 *
 * Reference data written before `devices` existed has one model in the
 * deprecated `gpu_model`, `gpu_vendor` and `gpu_count` fields; that becomes
 * a single entry.
 */
export function gpuDevices(gpu: GpuInfo | undefined): GpuDevice[] {
  if (!gpu?.gpu) return [];
  if (gpu.devices && gpu.devices.length > 0) return gpu.devices;
  return [{ model: gpu.gpu_model, vendor: gpu.gpu_vendor, count: gpu.gpu_count }];
}

/**
 * One line naming the node's GPUs, such as "1× NVIDIA Tesla P100 + 1× NVIDIA Tesla V100".
 * A model the data doesn't name shows as "Yes". "No" when the node has no GPU.
 */
export function formatGpus(
  gpu: GpuInfo | undefined,
  { count = false, vendor = false }: { count?: boolean; vendor?: boolean } = {},
): string {
  const devices = gpuDevices(gpu);
  if (devices.length === 0) return "No";
  return devices
    .map((d) =>
      [count && d.count ? `${d.count}×` : null, vendor ? d.vendor : null, d.model ?? "Yes"]
        .filter(Boolean)
        .join(" "),
    )
    .join(" + ");
}
