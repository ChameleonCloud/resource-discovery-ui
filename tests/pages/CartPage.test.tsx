import { describe, it, expect, vi, beforeAll } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import type { SearchNodeItem } from "../../src/api/types";
import { CartPage } from "../../src/pages/CartPage";

vi.mock("../../src/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/api/client")>()),
  fetchSites: vi.fn().mockResolvedValue({ items: [] }),
  fetchNodeAvailability: vi.fn().mockResolvedValue({ reservations: [] }),
}));

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
});

const MIXED_GPU_NODE: SearchNodeItem = {
  uid: "6812eb99-66ef-409b-a554-ba20e4000185",
  node_type: "gpu_p100_v100",
  site_id: "tacc",
  cluster_id: "chameleon",
  availability: "available",
  main_memory: { ram_size: 128 * 1024 ** 3 },
  architecture: { platform_type: "x86_64" },
  infiniband: false,
  gpu: {
    gpu: true,
    gpu_count: 3,
    gpu_model: "GP100GL [Tesla P100 PCIe 16GB], GV100GL [Tesla V100 PCIe 16GB]",
    gpu_vendor: "NVIDIA",
    devices: [
      { model: "GP100GL [Tesla P100 PCIe 16GB]", vendor: "NVIDIA", count: 2 },
      { model: "GV100GL [Tesla V100 PCIe 16GB]", vendor: "NVIDIA", count: 1 },
    ],
  },
};

describe("CartPage", () => {
  it("shows how many of each GPU model a node has", () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <CartPage
            cart={[{ kind: "node", node: MIXED_GPU_NODE }]}
            onRemoveNode={vi.fn()}
            onFlavorCountChange={vi.fn()}
            onClear={vi.fn()}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(
      screen.getByText(/GPU: 2× GP100GL \[Tesla P100 PCIe 16GB\] \+ 1× GV100GL \[Tesla V100 PCIe 16GB\]/),
    ).toBeInTheDocument();
  });
});
