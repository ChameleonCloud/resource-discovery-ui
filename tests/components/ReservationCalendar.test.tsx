import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { SearchNodeItem } from "../../src/api/types";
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

// Wednesday, mid-week and mid-month, so a calendar-week or calendar-month
// window would start well before now.
const NOW = new Date(2026, 11, 16, 13, 25);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.mocked(fetchNodeAvailability).mockResolvedValue({
    node_id: "n1",
    cluster_id: "chameleon",
    site_id: "uc",
    last_updated: NOW.toISOString(),
    reservations: [],
  });
});

afterEach(() => {
  vi.useRealTimers();
});

const NODE: SearchNodeItem = {
  uid: "n1",
  node_type: "compute_skylake",
  node_name: "c01",
  site_id: "uc",
  cluster_id: "chameleon",
  availability: "available",
};

function renderCalendar(node = NODE, groupBy: "individual" | "type" = "individual") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ReservationCalendar nodes={[node]} siteMap={new Map([["uc", { name: "CHI@UC" }]])} groupBy={groupBy} />
    </QueryClientProvider>,
  );
}

function range() {
  return {
    start: (screen.getByLabelText("Start date") as HTMLInputElement).value,
    startHour: (screen.getByLabelText("Start hour") as HTMLInputElement).value,
    end: (screen.getByLabelText("End date") as HTMLInputElement).value,
    endHour: (screen.getByLabelText("End hour") as HTMLInputElement).value,
  };
}

const TODAY_WEEK = { start: "2026-12-16", startHour: "0", end: "2026-12-23", endHour: "0" };

describe("ReservationCalendar", () => {
  it.each(["individual", "type"] as const)("grays out a restricted node and explains why on hover (%s)", (groupBy) => {
    renderCalendar({ ...NODE, restricted: true, restricted_reason: "Class use" }, groupBy);
    fireEvent.mouseMove(screen.getByTestId("node-warning"));
    expect(screen.getByText(/authorized projects\. Reason: Class use/)).toBeInTheDocument();
  });

  it("does not gray out an open node", () => {
    renderCalendar();
    expect(screen.queryByTestId("node-warning")).not.toBeInTheDocument();
  });

  it("starts the week view at the beginning of today and runs 7 days", () => {
    renderCalendar();
    expect(range()).toEqual(TODAY_WEEK);
  });

  it("draws the now line inside the first day column", () => {
    renderCalendar();
    const left = parseFloat(screen.getByTestId("now-line").style.left);
    // 13:25 into a 7-day window on a 600px track is about 48px; one day is about 86px.
    expect(left).toBeCloseTo(((13 * 60 + 25) / (7 * 24 * 60)) * 600, 0);
  });

  it("starts the month view at the beginning of today and runs 30 days", () => {
    renderCalendar();
    fireEvent.click(screen.getByRole("button", { name: "month" }));
    expect(range()).toEqual({ start: "2026-12-16", startHour: "0", end: "2027-01-15", endHour: "0" });
  });

  it("keeps the same start when switching week, month, and back to week", () => {
    renderCalendar();
    fireEvent.click(screen.getByRole("button", { name: "month" }));
    fireEvent.click(screen.getByRole("button", { name: "week" }));
    expect(range()).toEqual(TODAY_WEEK);
  });

  it("starts the day view at the current hour, not midnight", () => {
    renderCalendar();
    fireEvent.click(screen.getByRole("button", { name: "day" }));
    expect(range()).toEqual({ start: "2026-12-16", startHour: "13", end: "2026-12-17", endHour: "13" });
  });

  it("goes back to the beginning of today when switching from day to week", () => {
    renderCalendar();
    fireEvent.click(screen.getByRole("button", { name: "day" }));
    fireEvent.click(screen.getByRole("button", { name: "week" }));
    expect(range()).toEqual(TODAY_WEEK);
  });

  it("stays on a later week when switching views after moving forward", () => {
    renderCalendar();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "day" }));
    expect(range()).toEqual({ start: "2026-12-23", startHour: "0", end: "2026-12-24", endHour: "0" });
    fireEvent.click(screen.getByRole("button", { name: "month" }));
    expect(range()).toEqual({ start: "2026-12-23", startHour: "0", end: "2027-01-22", endHour: "0" });
  });

  it("shifts by the view length and returns to today with Today", () => {
    renderCalendar();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(range().start).toBe("2026-12-23");
    expect(screen.queryByTestId("now-line")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    expect(range()).toEqual(TODAY_WEEK);
  });
});
