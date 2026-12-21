import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Reservation, SearchNodeItem } from "../../src/api/types";
import { ReservationCalendar } from "../../src/components/ReservationCalendar";
import { fetchNodeAvailability } from "../../src/api/client";

vi.mock("../../src/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/api/client")>()),
  fetchNodeAvailability: vi.fn(),
}));

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
});

const NOW = new Date(2026, 11, 16, 13, 25);
const at = (day: number) => new Date(2026, 11, day).toISOString();
const RED = "rgb(255, 0, 0)";

function node(uid: string, name: string): SearchNodeItem {
  return { uid, node_type: "compute_skylake", node_name: name, site_id: "uc", cluster_id: "chameleon", availability: "reserved" };
}

function mockReservations(byNode: Record<string, Reservation[]>) {
  vi.mocked(fetchNodeAvailability).mockImplementation(async (_site, _cluster, nodeId) => ({
    node_id: nodeId,
    cluster_id: "chameleon",
    site_id: "uc",
    last_updated: NOW.toISOString(),
    reservations: byNode[nodeId] ?? [],
  }));
}

function renderCalendar(nodes: SearchNodeItem[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ReservationCalendar nodes={nodes} siteMap={new Map([["uc", { name: "CHI@UC" }]])} groupBy="individual" />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ReservationCalendar colors", () => {
  it("colors neighboring reservations differently, and none red", async () => {
    // n1: two back-to-back reservations. n2: one overlapping the first of them.
    mockReservations({
      n1: [{ start: at(17), end: at(18) }, { start: at(18), end: at(19) }],
      n2: [{ start: at(17), end: at(18) }],
    });
    renderCalendar([node("n1", "c01"), node("n2", "c02")]);
    const [n1First, n1Second, n2Bar] = await screen.findAllByTestId("reservation-bar");
    expect(n1First.style.backgroundColor).not.toBe(n1Second.style.backgroundColor);
    expect(n1First.style.backgroundColor).not.toBe(n2Bar.style.backgroundColor);
    for (const bar of [n1First, n1Second, n2Bar]) expect(bar.style.backgroundColor).not.toBe(RED);
  });
});
