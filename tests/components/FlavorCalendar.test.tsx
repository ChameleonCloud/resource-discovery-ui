import { describe, it, expect, vi, beforeAll } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { VmFlavor } from "../../src/api/types";
import { FlavorCalendar } from "../../src/components/FlavorCalendar";
import type { FlavorCalendarWindow } from "../../src/components/FlavorCalendar";
import { ApiError, fetchFlavorAvailability } from "../../src/api/client";

vi.mock("../../src/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/api/client")>()),
  fetchFlavorAvailability: vi.fn(),
}));

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
});

const FLAVOR: VmFlavor = {
  uid: "m1.small",
  name: "m1.small",
  vcpus: 1,
  ram_size: 2147483648,
  humanized_ram_size: "2 GiB",
  disk_size: 21474836480,
  humanized_disk_size: "20 GiB",
  gpu: { gpu: false },
  openstack_properties: {},
  su_cost_per_hour: 0.95,
};

function renderCalendar() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <FlavorCalendar siteId="tacc" flavors={[FLAVOR]} />
    </QueryClientProvider>,
  );
}

describe("FlavorCalendar", () => {
  it("says availability isn't published when the site returns 404", async () => {
    vi.mocked(fetchFlavorAvailability).mockRejectedValue(new ApiError(404, "/sites/tacc/flavors/m1.small/availability"));
    renderCalendar();
    expect(await screen.findByText("Availability isn't published for this site.")).toBeInTheDocument();
  });

  it("reports other errors as a failed load", async () => {
    vi.mocked(fetchFlavorAvailability).mockRejectedValue(new ApiError(503, "/sites/tacc/flavors/m1.small/availability"));
    renderCalendar();
    expect(await screen.findByText("Could not load availability data.")).toBeInTheDocument();
  });

  it("shows and reports a controlled range and flavor", async () => {
    vi.mocked(fetchFlavorAvailability).mockReturnValue(new Promise(() => {}));
    const onWindowChange = vi.fn();
    const onFlavorChange = vi.fn();
    const window: FlavorCalendarWindow = { preset: null, start: new Date(2026, 11, 20, 8), end: new Date(2026, 11, 22, 18) };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <FlavorCalendar
          siteId="tacc"
          flavors={[FLAVOR, { ...FLAVOR, uid: "m1.large", name: "m1.large" }]}
          window={window}
          onWindowChange={onWindowChange}
          flavorId="m1.large"
          onFlavorChange={onFlavorChange}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByLabelText("Start date")).toHaveValue("2026-12-20");
    expect(screen.getByLabelText("Start hour")).toHaveValue(8);
    expect(screen.getByLabelText("End date")).toHaveValue("2026-12-22");
    expect(screen.getByLabelText("End hour")).toHaveValue(18);
    expect(screen.getByLabelText("Flavor")).toHaveValue("m1.large");
    expect(fetchFlavorAvailability).toHaveBeenCalledWith("tacc", "m1.large", window.start, window.end);

    await userEvent.selectOptions(screen.getByLabelText("Flavor"), "m1.small");
    expect(onFlavorChange).toHaveBeenCalledWith("m1.small");

    await userEvent.click(screen.getByRole("button", { name: "30 days" }));
    expect(onWindowChange).toHaveBeenCalledWith(expect.objectContaining({ preset: 30 }));
  });

  it("falls back to the first flavor when the chosen one isn't listed", () => {
    vi.mocked(fetchFlavorAvailability).mockReturnValue(new Promise(() => {}));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <FlavorCalendar siteId="tacc" flavors={[FLAVOR]} flavorId="gone" onFlavorChange={vi.fn()} />
      </QueryClientProvider>,
    );
    expect(screen.getByLabelText("Flavor")).toHaveValue("m1.small");
  });
});
