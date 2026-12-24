import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { SearchNodeItem, Site, VmFlavor } from "../../src/api/types";
import type { CartItem } from "../../src/hooks/useCart";
import { DiscoveryPage } from "../../src/pages/DiscoveryPage";
import { parseLocalHour } from "../../src/lib/urlState";
import { fetchNodeAvailability, fetchNodeSearch, fetchSiteFlavors, fetchSites } from "../../src/api/client";

vi.mock("../../src/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/api/client")>()),
  fetchSites: vi.fn(),
  fetchNodeSearch: vi.fn(),
  fetchNodeAvailability: vi.fn(),
  fetchSiteFlavors: vi.fn(),
  fetchSiteAvailabilityStatus: vi.fn(() => new Promise(() => {})),
  fetchFlavorAvailability: vi.fn(() => new Promise(() => {})),
}));

vi.mock("../../src/components/FlavorCalendar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/components/FlavorCalendar")>();
  type Props = import("react").ComponentProps<typeof actual.FlavorCalendar>;
  return {
    ...actual,
    FlavorCalendar: ({ siteId, window, onWindowChange, flavorId, onFlavorChange }: Props) => (
      <div>
        <div>Flavor calendar for {siteId}</div>
        <output aria-label="Flavor calendar state">
          {JSON.stringify({ preset: window?.preset, start: window?.start.toISOString(), end: window?.end.toISOString(), flavorId })}
        </output>
        <button onClick={() => onWindowChange?.(actual.flavorPresetWindow(30))}>Calendar: 30 days</button>
        <button onClick={() => onWindowChange?.({ preset: null, start: new Date(2026, 11, 20, 8), end: new Date(2026, 11, 22, 18) })}>
          Calendar: custom range
        </button>
        <button onClick={() => onFlavorChange?.("m1.large")}>Calendar: pick m1.large</button>
      </div>
    ),
  };
});

function site(uid: string, name: string, site_class: string): Site {
  return { uid, name, site_class, description: "", location: "", web: "", latitude: 0, longitude: 0 };
}

function node(site_id: string, node_name: string, lease_mode: SearchNodeItem["lease_mode"]): SearchNodeItem {
  return {
    uid: `${site_id}-${node_name}`,
    node_name,
    node_type: "compute_skylake",
    site_id,
    cluster_id: "chameleon",
    availability: "available",
    lease_mode,
  };
}

function flavor(uid: string): VmFlavor {
  return {
    uid,
    name: uid,
    vcpus: 1,
    ram_size: 2147483648,
    humanized_ram_size: "2 GiB",
    disk_size: 21474836480,
    humanized_disk_size: "20 GiB",
    gpu: { gpu: false },
    openstack_properties: {},
    su_cost_per_hour: 0.95,
  };
}

const SITES = [site("uc", "CHI@UC", "baremetal"), site("tacc", "CHI@TACC", "baremetal"), site("kvm", "KVM@TACC", "kvm")];
const NODES = [
  node("uc", "uc-bm01", "baremetal"),
  node("tacc", "tacc-bm01", "baremetal"),
  node("tacc", "tacc-vm01", "flavor"),
  node("kvm", "kvmgpu01", "flavor"),
];

function mockApi(flavorsBySite: Record<string, VmFlavor[]>) {
  vi.mocked(fetchSites).mockResolvedValue({ total: SITES.length, offset: 0, items: SITES });
  vi.mocked(fetchNodeSearch).mockImplementation(async ({ site_id }) => {
    const items = NODES.filter((n) => !site_id || n.site_id === site_id);
    return { total: items.length, offset: 0, items };
  });
  vi.mocked(fetchSiteFlavors).mockImplementation(async (siteId) => {
    const items = flavorsBySite[siteId] ?? [];
    return { total: items.length, offset: 0, items };
  });
}

function mockNodeTypes() {
  mockApi({});
  const items = [node("uc", "uc-bm01", "baremetal"), { ...node("tacc", "tacc-bm01", "baremetal"), node_type: "compute_haswell" }];
  vi.mocked(fetchNodeSearch).mockResolvedValue({ total: items.length, offset: 0, items });
}

function mockNodesInUuidOrder() {
  mockApi({});
  // The API returns nodes in uuid order, which has nothing to do with their names.
  const items = ["uc-bm10", "uc-bm02", "uc-bm01"].map((name, i) => ({ ...node("uc", name, "baremetal"), uid: `${i}-uuid` }));
  vi.mocked(fetchNodeSearch).mockResolvedValue({ total: items.length, offset: 0, items });
  vi.mocked(fetchNodeAvailability).mockImplementation(async (site_id, cluster_id, node_id) => ({
    node_id, cluster_id, site_id, last_updated: "", reservations: [],
  }));
}

function CurrentUrl() {
  const { pathname, search } = useLocation();
  return <output aria-label="Current URL">{pathname + search}</output>;
}

function currentUrl(): URL {
  return new URL(screen.getByLabelText("Current URL").textContent!, "http://localhost");
}

function renderPage(cart: CartItem[] = [], query = "", url = "/") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const page = (
    <DiscoveryPage
      cart={cart}
      query={query}
      onQueryChange={vi.fn()}
      onCartChange={vi.fn()}
      onFlavorCountChange={vi.fn()}
      onClearCart={vi.fn()}
    />
  );
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/" element={page}>
            <Route path="nodes/:siteId/:clusterId/:uid" element={null} />
            <Route path="flavors/:siteId/:uid" element={null} />
          </Route>
        </Routes>
        <CurrentUrl />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("DiscoveryPage", () => {
  it("leaves flavor-leased nodes out of the bare-metal view", async () => {
    mockApi({ kvm: [flavor("m1.small")], tacc: [flavor("m1.small")] });
    renderPage();

    expect(await screen.findByRole("button", { name: "tacc-bm01 at CHI@TACC" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "tacc-vm01 at CHI@TACC" })).not.toBeInTheDocument();
  });

  it("shows a tab per site with flavors, each with its own flavors and hardware", async () => {
    mockApi({ kvm: [flavor("g1.h100.vgpu.1g.12gb")], tacc: [flavor("m1.tiny")] });
    renderPage();
    await userEvent.click(screen.getByRole("button", { name: "Virtual Machines" }));

    const tabs = await screen.findByRole("tablist", { name: "Virtual machine sites" });
    expect(within(tabs).getAllByRole("tab").map((t) => t.textContent)).toEqual(["CHI@TACC", "KVM@TACC"]);

    expect(await screen.findByRole("button", { name: "m1.tiny details" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "tacc-vm01 at CHI@TACC" })).toBeInTheDocument();
    expect(screen.getByText("Flavor calendar for tacc")).toBeInTheDocument();

    await userEvent.click(within(tabs).getByRole("tab", { name: "KVM@TACC" }));
    expect(await screen.findByRole("button", { name: "g1.h100.vgpu.1g.12gb details" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "kvmgpu01 at KVM@TACC" })).toBeInTheDocument();
    expect(screen.getByText("Flavor calendar for kvm")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "m1.tiny details" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "tacc-vm01 at CHI@TACC" })).not.toBeInTheDocument();
  });

  it("shows no site tabs when only one site has flavors", async () => {
    mockApi({ kvm: [flavor("m1.small")] });
    renderPage();
    await userEvent.click(screen.getByRole("button", { name: "Virtual Machines" }));

    expect(await screen.findByRole("button", { name: "m1.small details" })).toBeInTheDocument();
    expect(screen.queryByRole("tablist", { name: "Virtual machine sites" })).not.toBeInTheDocument();
  });

  it("counts a flavor in the cart only at its own site", async () => {
    mockApi({ kvm: [flavor("m1.small")], tacc: [flavor("m1.small")] });
    renderPage([{ kind: "flavor", siteId: "tacc", flavor: flavor("m1.small"), count: 2 }]);
    await userEvent.click(screen.getByRole("button", { name: "Virtual Machines" }));

    expect(await screen.findByRole("spinbutton", { name: "m1.small quantity" })).toHaveValue(2);

    const tabs = screen.getByRole("tablist", { name: "Virtual machine sites" });
    await userEvent.click(within(tabs).getByRole("tab", { name: "KVM@TACC" }));
    expect(await screen.findByRole("spinbutton", { name: "m1.small quantity" })).toHaveValue(0);
  });

  it("switches from bare metal to the first VM site whose flavors match", async () => {
    mockApi({ kvm: [flavor("g1.h100.vgpu.1g.12gb"), flavor("m1.small")], tacc: [flavor("m1.tiny")] });
    renderPage([], "g1");

    expect(await screen.findByText("1 VM flavor match your search.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Switch to Virtual Machines →" }));

    expect(await screen.findByRole("tab", { name: "KVM@TACC", selected: true })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "g1.h100.vgpu.1g.12gb details" })).toBeInTheDocument();
  });

  it("offers a switch to each other VM site whose flavors match", async () => {
    mockApi({ kvm: [flavor("m1.small")], tacc: [flavor("m1.tiny")] });
    renderPage([], "m1");

    expect(await screen.findByText("2 VM flavors match your search.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Switch to Virtual Machines →" }));

    expect(await screen.findByRole("tab", { name: "CHI@TACC", selected: true })).toBeInTheDocument();
    expect(screen.getByText("1 VM flavor at KVM@TACC match your search.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Switch to KVM@TACC →" }));

    expect(await screen.findByRole("tab", { name: "KVM@TACC", selected: true })).toBeInTheDocument();
    expect(screen.getByText("1 VM flavor at CHI@TACC match your search.")).toBeInTheDocument();
    expect(screen.queryByText("1 VM flavor at KVM@TACC match your search.")).not.toBeInTheDocument();
  });

  it("lists node types only for checked sites", async () => {
    mockNodeTypes();
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: /Any node type/ }));
    expect(screen.getByRole("checkbox", { name: /compute_haswell/ })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("checkbox", { name: "CHI@TACC" }));
    await userEvent.click(screen.getByRole("button", { name: /Any node type/ }));
    expect(screen.getByRole("checkbox", { name: /compute_skylake/ })).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: /compute_haswell/ })).not.toBeInTheDocument();
  });

  it("shows only nodes of the checked node types", async () => {
    mockNodeTypes();
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: /Any node type/ }));
    await userEvent.click(screen.getByRole("checkbox", { name: /compute_haswell/ }));

    expect(screen.getByRole("button", { name: "tacc-bm01 at CHI@TACC" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "uc-bm01 at CHI@UC" })).not.toBeInTheDocument();
  });

  it("keeps a picked node type at sites whose nodes were hidden when it was picked", async () => {
    mockApi({});
    vi.mocked(fetchNodeSearch).mockImplementation(async ({ start }) => {
      const items = NODES.filter((n) => n.lease_mode === "baremetal" && (!start || n.site_id === "uc"));
      return { total: items.length, offset: 0, items };
    });
    vi.mocked(fetchNodeAvailability).mockImplementation(async (site_id, cluster_id, node_id) => ({
      node_id, cluster_id, site_id, last_updated: "", reservations: [],
    }));
    renderPage();
    await screen.findByRole("button", { name: "tacc-bm01 at CHI@TACC" });
    await userEvent.selectOptions(screen.getByDisplayValue("Any availability"), "now");
    await userEvent.selectOptions(screen.getByDisplayValue("any duration"), "6");
    await waitFor(() => expect(screen.queryByRole("button", { name: "tacc-bm01 at CHI@TACC" })).not.toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: /Any node type/ }));
    await userEvent.click(screen.getByRole("checkbox", { name: /compute_skylake/ }));
    await userEvent.selectOptions(screen.getByDisplayValue("Available starting now"), "any");

    expect(await screen.findByRole("button", { name: "tacc-bm01 at CHI@TACC" })).toBeInTheDocument();
  });

  it("opens no node panel when a node type card is clicked", async () => {
    mockApi({});
    renderPage();
    await screen.findByRole("button", { name: "uc-bm01 at CHI@UC" });
    await userEvent.click(screen.getByLabelText("By node type"));
    await userEvent.click(screen.getByLabelText("compute_skylake at CHI@UC"));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows nodes that free up within 7 days", async () => {
    mockApi({});
    const day = 24 * 3600 * 1000;
    const reservedFor = (days: number) => [{ start: new Date(Date.now() - day).toISOString(), end: new Date(Date.now() + days * day).toISOString() }];
    vi.mocked(fetchNodeAvailability).mockImplementation(async (site_id, cluster_id, node_id) => ({
      node_id, cluster_id, site_id, last_updated: "", reservations: reservedFor(site_id === "uc" ? 2 : 10),
    }));
    renderPage();
    await screen.findByRole("button", { name: "uc-bm01 at CHI@UC" });
    await userEvent.selectOptions(screen.getByDisplayValue("Any availability"), "7d");

    expect(await screen.findByRole("button", { name: "uc-bm01 at CHI@UC" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "tacc-bm01 at CHI@TACC" })).not.toBeInTheDocument();
  });

  it("lists node cards by name", async () => {
    mockNodesInUuidOrder();
    renderPage();
    await screen.findByRole("button", { name: "uc-bm10 at CHI@UC" });

    const cards = screen.getAllByRole("button", { name: /^uc-bm\d+ at CHI@UC$/ });
    expect(cards.map((c) => c.getAttribute("aria-label"))).toEqual(["uc-bm01 at CHI@UC", "uc-bm02 at CHI@UC", "uc-bm10 at CHI@UC"]);
  });

  it("lists nodes by name in the reservation calendar", async () => {
    mockNodesInUuidOrder();
    renderPage();
    await screen.findByRole("button", { name: "uc-bm10 at CHI@UC" });
    await userEvent.click(screen.getByRole("button", { name: "Reservation Calendar" }));

    const rows = await screen.findAllByTitle(/^uc-bm\d+$/);
    expect(rows.map((r) => r.getAttribute("title"))).toEqual(["uc-bm01", "uc-bm02", "uc-bm10"]);
  });

  it("offers the switch when the current VM site has no matching flavors", async () => {
    mockApi({ kvm: [flavor("g1.h100.vgpu.1g.12gb")], tacc: [flavor("m1.tiny")] });
    renderPage([], "g1");
    await userEvent.click(screen.getByRole("button", { name: "Virtual Machines" }));

    expect(await screen.findByRole("tab", { name: "CHI@TACC", selected: true })).toBeInTheDocument();
    expect(await screen.findByText("No flavors found")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Switch to KVM@TACC →" })).toBeInTheDocument();
  });
});

describe("DiscoveryPage URL state", () => {
  it("restores the VM view and site from the URL", async () => {
    mockApi({ kvm: [flavor("g1.h100.vgpu.1g.12gb")], tacc: [flavor("m1.tiny")] });
    renderPage([], "", "/?view=vms&vmSite=kvm");

    expect(await screen.findByRole("tab", { name: "KVM@TACC", selected: true })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "g1.h100.vgpu.1g.12gb details" })).toBeInTheDocument();
  });

  it("writes the view and VM site to the URL", async () => {
    mockApi({ kvm: [flavor("m1.small")], tacc: [flavor("m1.tiny")] });
    renderPage();
    await userEvent.click(screen.getByRole("button", { name: "Virtual Machines" }));
    await userEvent.click(within(await screen.findByRole("tablist", { name: "Virtual machine sites" })).getByRole("tab", { name: "KVM@TACC" }));

    expect(currentUrl().searchParams.get("view")).toBe("vms");
    expect(currentUrl().searchParams.get("vmSite")).toBe("kvm");
  });

  it("restores selected sites and node types from the URL", async () => {
    mockNodeTypes();
    renderPage([], "", "/?sites=tacc");

    expect(await screen.findByRole("button", { name: "tacc-bm01 at CHI@TACC" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "uc-bm01 at CHI@UC" })).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "CHI@UC" })).not.toBeChecked();
  });

  it("writes site and node type choices to the URL, and drops them on reset", async () => {
    mockNodeTypes();
    renderPage();
    await userEvent.click(await screen.findByRole("checkbox", { name: "CHI@TACC" }));
    await userEvent.click(screen.getByRole("button", { name: /Any node type/ }));
    await userEvent.click(screen.getByRole("checkbox", { name: /compute_skylake/ }));

    expect(currentUrl().searchParams.getAll("sites")).toEqual(["uc"]);
    expect(currentUrl().searchParams.getAll("types")).toContain("uc:compute_skylake");

    await userEvent.click(screen.getByRole("button", { name: "Clear all" }));
    expect(currentUrl().search).toBe("");
  });

  it("restores bare-metal filters, grouping and sort from the URL", async () => {
    mockNodeTypes();
    renderPage([], "", "/?availabilityWindow=now&group=type&sort=alphabetical");

    expect(await screen.findByDisplayValue("Available starting now")).toBeInTheDocument();
    expect(screen.getByLabelText("By node type")).toBeChecked();
    expect(screen.getByRole("combobox", { name: "Sort by" })).toHaveValue("alphabetical");
  });

  it("keeps the list's query string when opening and closing a node", async () => {
    mockApi({});
    renderPage([], "", "/?group=individual&sort=alphabetical");
    await userEvent.click(await screen.findByRole("button", { name: "uc-bm01 at CHI@UC" }));

    expect(currentUrl().pathname).toBe("/nodes/uc/chameleon/uc-uc-bm01");
    expect(currentUrl().searchParams.get("sort")).toBe("alphabetical");

    await userEvent.click(await screen.findByRole("button", { name: "Reserve Node" }));
    expect(currentUrl().searchParams.get("tab")).toBe("reserve");

    await userEvent.keyboard("{Escape}");
    expect(currentUrl().pathname).toBe("/");
    expect(currentUrl().searchParams.get("sort")).toBe("alphabetical");
    expect(currentUrl().searchParams.has("tab")).toBe(false);
  });

  it("restores the reservation calendar's view and range from the URL", async () => {
    mockApi({});
    renderPage([], "", "/?avail=timeline&cal=day&calStart=2026-12-20T08:00&calEnd=2026-12-21T08:00");

    expect(await screen.findByLabelText("Start date")).toHaveValue("2026-12-20");
    expect(screen.getByLabelText("Start hour")).toHaveValue(8);
    expect(screen.getByLabelText("End date")).toHaveValue("2026-12-21");
    expect(screen.getByRole("button", { name: "day" })).toHaveClass("bg-brand-info");
  });

  it("writes the calendar range once it leaves today, and drops it on Today", async () => {
    mockApi({});
    renderPage([], "", "/?avail=timeline");
    await userEvent.click(await screen.findByRole("button", { name: "day" }));
    expect(currentUrl().searchParams.get("cal")).toBe("day");
    expect(currentUrl().searchParams.has("calStart")).toBe(false);

    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(parseLocalHour(currentUrl().searchParams.get("calStart"))).not.toBeNull();
    expect(screen.getByLabelText("Start date")).toHaveValue(currentUrl().searchParams.get("calStart")!.slice(0, 10));

    await userEvent.click(screen.getByRole("button", { name: "Today" }));
    expect(currentUrl().searchParams.has("calStart")).toBe(false);
    expect(currentUrl().searchParams.get("cal")).toBe("day");
  });

  it("restores the flavor calendar's range and flavor from the URL", async () => {
    mockApi({ tacc: [flavor("m1.tiny"), flavor("m1.large")] });
    renderPage([], "", "/?view=vms&vm.calStart=2026-12-20T08&vm.calEnd=2026-12-22T18&vm.calFlavor=m1.large");

    const state = JSON.parse((await screen.findByLabelText("Flavor calendar state")).textContent!);
    expect(state).toEqual({
      preset: null,
      start: new Date(2026, 11, 20, 8).toISOString(),
      end: new Date(2026, 11, 22, 18).toISOString(),
      flavorId: "m1.large",
    });
  });

  it("writes flavor calendar changes to the URL", async () => {
    mockApi({ tacc: [flavor("m1.tiny"), flavor("m1.large")] });
    renderPage([], "", "/?view=vms");
    await userEvent.click(await screen.findByRole("button", { name: "Calendar: pick m1.large" }));
    expect(currentUrl().searchParams.get("vm.calFlavor")).toBe("m1.large");

    await userEvent.click(screen.getByRole("button", { name: "Calendar: custom range" }));
    expect(currentUrl().searchParams.get("vm.calStart")).toBe("2026-12-20T08");
    expect(currentUrl().searchParams.get("vm.calEnd")).toBe("2026-12-22T18");

    await userEvent.click(screen.getByRole("button", { name: "Calendar: 30 days" }));
    expect(currentUrl().searchParams.get("vm.calDays")).toBe("30");
    expect(currentUrl().searchParams.has("vm.calStart")).toBe(false);
  });

  it("drops the flavor calendar's flavor when switching VM sites", async () => {
    mockApi({ kvm: [flavor("m1.small")], tacc: [flavor("m1.large")] });
    renderPage([], "", "/?view=vms&vmSite=tacc&vm.calFlavor=m1.large");
    await userEvent.click(within(await screen.findByRole("tablist", { name: "Virtual machine sites" })).getByRole("tab", { name: "KVM@TACC" }));

    expect(currentUrl().searchParams.get("vmSite")).toBe("kvm");
    expect(currentUrl().searchParams.has("vm.calFlavor")).toBe(false);
  });

  it("collapses the sidebar by dragging and keeps it in the URL", async () => {
    mockApi({});
    renderPage();
    fireEvent.mouseDown(screen.getByTitle(/Drag to resize or collapse/), { clientX: 256 });
    fireEvent.mouseMove(document, { clientX: 10 });
    fireEvent.mouseUp(document);

    expect(currentUrl().searchParams.get("sidebar")).toBe("0");
    expect(screen.queryByRole("button", { name: "Virtual Machines" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Show sidebar" }));
    expect(currentUrl().search).toBe("");
    expect(screen.getByRole("button", { name: "Virtual Machines" })).toBeInTheDocument();
  });

  it("hides the cards and sidebar in simplified view and keeps it in the URL", async () => {
    mockApi({});
    renderPage();
    await screen.findByRole("button", { name: "uc-bm01 at CHI@UC" });
    await userEvent.click(screen.getByRole("switch", { name: "Simplified view" }));

    expect(currentUrl().search).toBe("?cards=0&sidebar=0");
    expect(screen.getByRole("button", { name: "Show sidebar" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Sort by" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "uc-bm01 at CHI@UC" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("switch", { name: "Simplified view" }));
    expect(currentUrl().search).toBe("");
    expect(screen.getByRole("button", { name: "uc-bm01 at CHI@UC" })).toBeInTheDocument();
  });

  it("restores collapsed VM cards from the URL", async () => {
    mockApi({ kvm: [flavor("m1.small")] });
    renderPage([], "", "/?view=vms&sidebar=0&cards=0");

    expect(await screen.findByRole("switch", { name: "Simplified view", checked: true })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show sidebar" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "m1.small details" })).not.toBeInTheDocument();
  });
});
