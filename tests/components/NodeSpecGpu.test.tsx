import { describe, it, expect } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { GpuInfo, SearchNodeItem } from "../../src/api/types";
import { NodeSpecDetails, NodeSpecSummary } from "../../src/components/ReservationSnippets";

const P100 = "GP100GL [Tesla P100 PCIe 16GB]";
const V100 = "GV100GL [Tesla V100 PCIe 16GB]";

function makeNode(gpu: GpuInfo): SearchNodeItem {
  return {
    uid: "6812eb99-66ef-409b-a554-ba20e4000185",
    node_name: "c11-14",
    node_type: "gpu_p100_v100",
    site_id: "tacc",
    cluster_id: "chameleon",
    availability: "available",
    gpu,
  };
}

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

async function openGpuSection() {
  await userEvent.setup().click(screen.getByRole("button", { name: /^\W*GPU$/ }));
}

describe("node GPU specs", () => {
  it("names both GPU models in the summary", () => {
    render(<NodeSpecSummary node={makeNode(MIXED)} />);
    expect(screen.getByText(`NVIDIA ${P100} + NVIDIA ${V100}`)).toBeInTheDocument();
  });

  it("lists each GPU model with its count in the details", async () => {
    render(<NodeSpecDetails node={makeNode(MIXED)} />);
    await openGpuSection();
    const models = screen.getByText("Models").nextElementSibling as HTMLElement;
    expect(within(models).getByText(`1× NVIDIA ${P100}`)).toBeInTheDocument();
    expect(within(models).getByText(`1× NVIDIA ${V100}`)).toBeInTheDocument();
    expect(screen.getByText("Count").nextElementSibling).toHaveTextContent("2");
  });

  it("shows a shared value once and differing values per model", async () => {
    render(<NodeSpecDetails node={makeNode(MIXED)} />);
    await openGpuSection();
    expect(screen.getByText("Memory per GPU").nextElementSibling).toHaveTextContent(/^16(\.0)? GB$/);
    const cc = screen.getByText("Compute capability").nextElementSibling as HTMLElement;
    expect(Array.from(cc.children).map((el) => el.textContent)).toEqual(["6.0", "7.0"]);
    expect(screen.getByText("CUDA").nextElementSibling).toHaveTextContent("11.x, 12.x");
  });

  it("keeps the Vendor and Model rows for a single GPU model", async () => {
    render(<NodeSpecDetails node={makeNode({ gpu: true, gpu_count: 2, gpu_model: V100, gpu_vendor: "NVIDIA" })} />);
    await openGpuSection();
    expect(screen.getByText("Vendor").nextElementSibling).toHaveTextContent("NVIDIA");
    expect(screen.getByText("Model").nextElementSibling).toHaveTextContent(V100);
    expect(screen.queryByText("Models")).not.toBeInTheDocument();
  });
});
