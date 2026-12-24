import { useState, useMemo, useCallback, useEffect } from "react";
import { Link, useLocation, useMatch, useNavigate } from "react-router-dom";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import type { SearchNodeItem, VmFlavor } from "../api/types";
import type { CartItem } from "../hooks/useCart";
import { cartItemCount } from "../hooks/useCart";
import type { FilterState } from "../lib/filters";
import { DEFAULT_FILTERS, applyFilters, applyTextQuery, getActiveFilterChips } from "../lib/filters";
import type { FlavorFilterState } from "../lib/flavorFilters";
import { DEFAULT_FLAVOR_FILTERS, applyFlavorFilters, getActiveFlavorFilterChips } from "../lib/flavorFilters";
import type { AvailTab, CardView, DetailTab, DiscoveryView, SortKey } from "../lib/urlState";
import {
  PARAM, formatLocalHour, parseLocalHour, readEnum, readFilters, readFlavorFilters, writeFilters, writeFlavorFilters, writeSet, writeValue,
} from "../lib/urlState";
import { useUrlParams } from "../hooks/useUrlParams";
import { rememberDiscoverySearch } from "../lib/discoveryReturn";
import { useNodeSearch } from "../hooks/useNodeSearch";
import { useSelectedNode, nodePath } from "../hooks/useSelectedNode";
import { useSelectedFlavor, flavorPath, FLAVOR_ROUTE } from "../hooks/useSelectedFlavor";
import { useSites, useSiteMap } from "../hooks/useSites";
import { FLAVOR_AVAILABILITY_STALE_MS, flavorAvailabilityKey } from "../hooks/useFlavorAvailability";
import { truncateToHour } from "../lib/dateUtils";
import { isCoreSite, KVM_ENABLED } from "../lib/sites";
import { fetchSiteAvailabilityStatus, fetchNodeAvailability, fetchFlavorAvailability, fetchSiteFlavors } from "../api/client";
import { findNextAvailableWindow } from "../lib/availability";
import { compareNodeNames } from "../lib/nodeSort";
import { FilterSidebar } from "../components/FilterSidebar";
import { NodeCard } from "../components/NodeCard";
import { NodeTypeCard } from "../components/NodeTypeCard";
import { NodeDetail } from "../components/NodeDetail";
import type { FlavorCalendarPreset, FlavorCalendarWindow } from "../components/FlavorCalendar";
import { FlavorCalendar, flavorPresetWindow } from "../components/FlavorCalendar";
import { FlavorCard } from "../components/FlavorCard";
import { FlavorDetail } from "../components/FlavorDetail";
import { VmOnlyNodeCard } from "../components/VmOnlyNodeCard";
import { NoticeBar } from "../components/NoticeBar";
import { SiteAvailabilityBars } from "../components/SiteAvailabilityBars";
import type { CalendarWindow, ViewMode as CalendarViewMode } from "../components/ReservationCalendar";
import { ReservationCalendar, defaultCalendarWindow, isDefaultCalendarWindow } from "../components/ReservationCalendar";

const SEVEN_DAYS_MS = 7 * 24 * 3600 * 1000;

function buildAvailabilityParams(f: Pick<FilterState, "availabilityWindow" | "customStart" | "customDuration" | "duration">) {
  const now = new Date();
  if (f.availabilityWindow === "custom") {
    const hours = Number(f.customDuration) || 0;
    if (!hours) return {};
    const start = f.customStart ? new Date(f.customStart) : now;
    const end = new Date(start.getTime() + hours * 3600 * 1000);
    return { start: start.toISOString(), end: end.toISOString() };
  }
  if (f.duration === "any") return {};
  // "7d" duration is enforced by the per-node slot check below, not the server.
  if (f.availabilityWindow === "7d") return {};
  // "now"
  const hours = Number(f.duration);
  const end = new Date(now.getTime() + hours * 3600 * 1000);
  return { start: now.toISOString(), end: end.toISOString() };
}

function sameSet<T>(a: Set<T>, b: Set<T>): boolean {
  return a.size === b.size && [...a].every((v) => b.has(v));
}

const MAX_ID_IN_MESSAGE = 64;

/** Quotes an identifier from the URL for display, clipped to a readable length. */
function quoteId(id: string): string {
  return `"${id.length > MAX_ID_IN_MESSAGE ? `${id.slice(0, MAX_ID_IN_MESSAGE)}…` : id}"`;
}

interface Props {
  cart: CartItem[];
  query: string;
  onQueryChange: (query: string) => void;
  onCartChange: (node: SearchNodeItem, add: boolean) => void;
  onFlavorCountChange: (flavor: VmFlavor, siteId: string, count: number) => void;
  onClearCart: () => void;
  onFiltersSummaryChange?: (summary: string) => void;
  searchEnterSignal?: number;
}

export function DiscoveryPage({ cart, query, onQueryChange, onCartChange, onFlavorCountChange, onClearCart, onFiltersSummaryChange, searchEnterSignal }: Props) {
  const [params, updateParams] = useUrlParams();
  const location = useLocation();
  const flavorRouteSiteId = useMatch(FLAVOR_ROUTE)?.params.siteId;

  const filters = useMemo(() => readFilters(params), [params]);
  const setFilters = useCallback((f: FilterState) => updateParams((p) => writeFilters(p, f)), [updateParams]);
  const flavorFilters = useMemo(() => readFlavorFilters(params), [params]);
  const setFlavorFilters = useCallback(
    (f: FlavorFilterState) => updateParams((p) => writeFlavorFilters(p, f)),
    [updateParams],
  );
  const chipSelectionsKey = params.getAll(PARAM.nodeTypes).join("\n");
  const chipSelections = useMemo(
    () => new Set(chipSelectionsKey.split("\n").filter(Boolean)),
    [chipSelectionsKey],
  );
  const setChipSelections = useCallback(
    (next: Set<string>) => updateParams((p) => writeSet(p, PARAM.nodeTypes, next.size ? next : undefined)),
    [updateParams],
  );
  const sortKey = readEnum<SortKey>(params, PARAM.sort, ["default", "ram-asc", "ram-desc", "alphabetical"], "default");
  const setSortKey = useCallback((s: SortKey) => updateParams((p) => writeValue(p, PARAM.sort, s, "default")), [updateParams]);
  const availTab = readEnum<AvailTab>(params, PARAM.availTab, ["now", "timeline"], "now");
  const setAvailTab = useCallback((t: AvailTab) => updateParams((p) => writeValue(p, PARAM.availTab, t, "now")), [updateParams]);
  // A flavor link opened without `view` (e.g. bookmarked) still shows the VM view behind the panel.
  const activeView = readEnum<DiscoveryView>(
    params, PARAM.view, ["bare-metal", "vms"], KVM_ENABLED && flavorRouteSiteId ? "vms" : "bare-metal",
  );
  const vmSiteChoice = params.get(PARAM.vmSite) ?? flavorRouteSiteId;
  const setVmSiteChoice = useCallback(
    (siteId: string) => updateParams((p) => {
      writeValue(p, PARAM.vmSite, siteId);
      // Flavors belong to a site, so the calendar's flavor choice doesn't carry over.
      p.delete(PARAM.flavorCalFlavor);
    }, { push: true }),
    [updateParams],
  );
  const cardView = readEnum<CardView>(params, PARAM.cardView, ["individual", "type"], "individual");
  const setCardView = useCallback(
    (v: CardView) => updateParams((p) => writeValue(p, PARAM.cardView, v, "individual")),
    [updateParams],
  );
  const detailTab = readEnum<DetailTab>(params, PARAM.detailTab, ["info", "reserve"], "info");
  const setDetailTab = useCallback(
    (t: DetailTab) => updateParams((p) => writeValue(p, PARAM.detailTab, t, "info")),
    [updateParams],
  );
  const sidebarCollapsed = params.get(PARAM.sidebar) === "0";
  const setSidebarCollapsed = useCallback(
    (collapsed: boolean) => updateParams((p) => writeValue(p, PARAM.sidebar, collapsed ? "0" : null)),
    [updateParams],
  );
  const cardsCollapsed = params.get(PARAM.cards) === "0";
  const toggleSimplified = useCallback(
    () => updateParams((p) => {
      writeValue(p, PARAM.cards, cardsCollapsed ? null : "0");
      writeValue(p, PARAM.sidebar, cardsCollapsed ? null : "0");
    }),
    [updateParams, cardsCollapsed],
  );
  // The calendar's range is only written once it moves off the default, so a bookmark
  // without one keeps sliding with the current time.
  const calMode = readEnum<CalendarViewMode>(params, PARAM.calView, ["month", "week", "day"], "week");
  const calStartParam = params.get(PARAM.calStart);
  const calEndParam = params.get(PARAM.calEnd);
  const calendarWindow = useMemo<CalendarWindow>(() => {
    const start = parseLocalHour(calStartParam);
    const end = parseLocalHour(calEndParam);
    return start && end ? { mode: calMode, start, end } : defaultCalendarWindow(calMode);
  }, [calMode, calStartParam, calEndParam]);
  const setCalendarWindow = useCallback((w: CalendarWindow) => updateParams((p) => {
    writeValue(p, PARAM.calView, w.mode, "week");
    const isDefault = isDefaultCalendarWindow(w);
    writeValue(p, PARAM.calStart, isDefault ? null : formatLocalHour(w.start));
    writeValue(p, PARAM.calEnd, isDefault ? null : formatLocalHour(w.end));
  }), [updateParams]);
  // Flavor calendar: a preset slides with the current time (7 days is the default and stays
  // out of the URL); a hand-picked range is written as fixed start and end hours.
  const flavorCalDays = readEnum(params, PARAM.flavorCalDays, ["1", "7", "30"], "7");
  const flavorCalStartParam = params.get(PARAM.flavorCalStart);
  const flavorCalEndParam = params.get(PARAM.flavorCalEnd);
  const flavorCalendarWindow = useMemo<FlavorCalendarWindow>(() => {
    const start = parseLocalHour(flavorCalStartParam);
    const end = parseLocalHour(flavorCalEndParam);
    return start && end
      ? { preset: null, start, end }
      : flavorPresetWindow(Number(flavorCalDays) as FlavorCalendarPreset);
  }, [flavorCalDays, flavorCalStartParam, flavorCalEndParam]);
  const setFlavorCalendarWindow = useCallback((w: FlavorCalendarWindow) => updateParams((p) => {
    writeValue(p, PARAM.flavorCalDays, w.preset === null ? null : String(w.preset), "7");
    writeValue(p, PARAM.flavorCalStart, w.preset === null ? formatLocalHour(w.start) : null);
    writeValue(p, PARAM.flavorCalEnd, w.preset === null ? formatLocalHour(w.end) : null);
  }), [updateParams]);
  const flavorCalFlavorId = params.get(PARAM.flavorCalFlavor);
  const setFlavorCalFlavorId = useCallback(
    (id: string) => updateParams((p) => writeValue(p, PARAM.flavorCalFlavor, id)),
    [updateParams],
  );
  const [debouncedQuery, setDebouncedQuery] = useState(query);

  const isBmView = activeView === "bare-metal";
  const isVmView = KVM_ENABLED && activeView === "vms";

  // Debounce query from header
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query), 300);
    return () => clearTimeout(t);
  }, [query]);

  const searchParams = useMemo(() => {
    const avail = buildAvailabilityParams({
      availabilityWindow: filters.availabilityWindow,
      customStart: filters.customStart,
      customDuration: filters.customDuration,
      duration: filters.duration,
    });
    return {
      gpu: filters.hasGpu ?? undefined,
      min_ram: filters.minRam ?? undefined,
      infiniband: filters.infiniband || undefined,
      ...avail,
    };
  }, [filters]);

  const { data, isFetching } = useNodeSearch(searchParams);
  const { data: sitesData } = useSites();
  const siteMap = useSiteMap();

  const allNodes = useMemo(() => data?.items ?? [], [data]);
  const bareMetalNodes = useMemo(() => allNodes.filter((n) => n.lease_mode !== "flavor"), [allNodes]);
  const sites = useMemo(() => sitesData?.items ?? [], [sitesData]);
  const siteIds = useMemo(() => sites.map((s) => s.uid), [sites]);

  const flavorQueries = useQueries({
    queries: siteIds.map((id) => ({
      queryKey: ["flavors", id],
      queryFn: () => fetchSiteFlavors(id),
      staleTime: 5 * 60 * 1000,
      enabled: KVM_ENABLED,
    })),
  });
  const flavorsFetching = flavorQueries.some((q) => q.isFetching);
  const vmSites = useMemo(
    () => sites
      .filter((_s, i) => (flavorQueries[i]?.data?.items.length ?? 0) > 0)
      .sort((a, b) => a.name.localeCompare(b.name)),
    [sites, flavorQueries],
  );
  const vmSiteId = vmSites.find((s) => s.uid === vmSiteChoice)?.uid ?? vmSites[0]?.uid;
  const vmSiteName = vmSiteId ? siteMap.get(vmSiteId)?.name ?? vmSiteId : "";

  const flavors = useMemo(
    () => flavorQueries[siteIds.indexOf(vmSiteId ?? "")]?.data?.items ?? [],
    [flavorQueries, siteIds, vmSiteId],
  );
  const matchFlavors = useCallback((list: VmFlavor[]) => {
    const afterFilters = applyFlavorFilters(list, flavorFilters);
    const q = debouncedQuery.trim().toLowerCase();
    return q ? afterFilters.filter((f) =>
      f.name.toLowerCase().includes(q) ||
      (q === "gpu" && f.gpu.gpu)
    ) : afterFilters;
  }, [flavorFilters, debouncedQuery]);
  const filteredFlavors = useMemo(() => matchFlavors(flavors), [matchFlavors, flavors]);
  const vmSiteMatches = useMemo(
    () => vmSites
      .map((site) => ({ site, count: matchFlavors(flavorQueries[siteIds.indexOf(site.uid)]?.data?.items ?? []).length }))
      .filter((m) => m.count > 0),
    [vmSites, matchFlavors, flavorQueries, siteIds],
  );
  const vmMatchCount = vmSiteMatches.reduce((n, m) => n + m.count, 0);
  const sortedFlavors = useMemo(() => {
    const arr = [...filteredFlavors];
    if (sortKey === "alphabetical") return arr.sort((a, b) => a.name.localeCompare(b.name));
    if (sortKey === "ram-asc") return arr.sort((a, b) => a.ram_size - b.ram_size || a.name.localeCompare(b.name));
    if (sortKey === "ram-desc") return arr.sort((a, b) => b.ram_size - a.ram_size || a.name.localeCompare(b.name));
    return arr.sort((a, b) =>
      (a.gpu.gpu ? 1 : 0) - (b.gpu.gpu ? 1 : 0) ||
      a.vcpus - b.vcpus ||
      a.ram_size - b.ram_size ||
      a.name.localeCompare(b.name)
    );
  }, [filteredFlavors, sortKey]);
  const { data: vmSiteNodesData } = useNodeSearch({ site_id: vmSiteId }, KVM_ENABLED && !!vmSiteId);
  const vmOnlyNodes = useMemo(
    () =>
      (vmSiteNodesData?.items ?? [])
        .filter((n) => n.site_id === vmSiteId && n.lease_mode === "flavor")
        .sort(compareNodeNames),
    [vmSiteNodesData, vmSiteId],
  );

  const navigate = useNavigate();
  const nodePool = useMemo(() => [...allNodes, ...vmOnlyNodes], [allNodes, vmOnlyNodes]);
  const nodePoolLoaded = !!data && (!KVM_ENABLED || !vmSiteId || !!vmSiteNodesData);
  const { node: selectedNode, target: nodeTarget, notFound: nodeNotFound } = useSelectedNode(nodePool, nodePoolLoaded);
  const routeFlavorQuery = flavorQueries[siteIds.indexOf(flavorRouteSiteId ?? "")];
  const { flavor: selectedFlavor, target: flavorTarget, notFound: flavorNotFound } = useSelectedFlavor(
    routeFlavorQuery?.data?.items ?? [],
    !!routeFlavorQuery?.data,
  );
  // Detail panels are path segments; the list's query string rides along so closing returns to the same view.
  const goTo = useCallback((pathname: string, edit?: (p: URLSearchParams) => void, replace = false) => {
    const p = new URLSearchParams(location.search);
    p.delete(PARAM.detailTab);
    edit?.(p);
    const search = p.toString();
    navigate({ pathname, search: search ? `?${search}` : "" }, { replace });
  }, [navigate, location.search]);
  const openNode = useCallback((node: SearchNodeItem) => goTo(nodePath(node)), [goTo]);
  const closeNode = useCallback(() => goTo("/"), [goTo]);
  const openFlavor = useCallback((siteId: string, flavor: VmFlavor) => goTo(flavorPath(siteId, flavor)), [goTo]);
  const closeFlavor = useCallback(() => goTo("/", (p) => {
    // Keep showing the VM site behind the panel, even if the URL only named it in the path.
    p.set(PARAM.view, "vms");
    if (!p.has(PARAM.vmSite) && flavorRouteSiteId) p.set(PARAM.vmSite, flavorRouteSiteId);
  }), [goTo, flavorRouteSiteId]);

  const [notice, setNotice] = useState<string | null>(null);

  const missingMessage = useMemo(() => {
    const target = nodeTarget ?? flavorTarget;
    if (!target) return null;
    const siteName = siteMap.get(target.siteId)?.name;
    if (sites.length > 0 && !siteName) return `Site ${quoteId(target.siteId)} does not exist.`;
    const site = siteName ?? quoteId(target.siteId);
    if (nodeTarget && nodeNotFound) return `Node ${quoteId(nodeTarget.uid)} does not exist at ${site}.`;
    if (flavorTarget && flavorNotFound) return `Flavor ${quoteId(flavorTarget.uid)} does not exist at ${site}.`;
    return null;
  }, [nodeTarget, flavorTarget, nodeNotFound, flavorNotFound, sites, siteMap]);

  useEffect(() => {
    if (!missingMessage) return;
    setNotice(missingMessage);
    goTo("/", undefined, true);
  }, [missingMessage, goTo]);

  useEffect(() => {
    rememberDiscoverySearch(location.search);
  }, [location.search]);

  const queryClient = useQueryClient();
  useEffect(() => {
    if (!isVmView || !vmSiteId || sortedFlavors.length === 0) return;
    const defaultId = sortedFlavors[0].uid;
    const now = truncateToHour();
    const end = new Date(now.getTime() + 7 * 24 * 3600 * 1000);
    void queryClient.prefetchQuery({
      queryKey: flavorAvailabilityKey(vmSiteId, defaultId, now, end),
      queryFn: () => fetchFlavorAvailability(vmSiteId, defaultId, now, end),
      staleTime: FLAVOR_AVAILABILITY_STALE_MS,
    });
  }, [isVmView, vmSiteId, sortedFlavors, queryClient]);

  const flavorCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const item of cart) {
      if (item.kind === "flavor") m.set(`${item.siteId}:${item.flavor.uid}`, item.count);
    }
    return m;
  }, [cart]);
  const totalSelected = useMemo(() => cartItemCount(cart), [cart]);

  // Absent from the URL means the default: the core sites.
  const sitesKey = params.has(PARAM.sites) ? params.getAll(PARAM.sites).join("\n") : null;
  const defaultSites = useMemo(() => new Set(sites.filter((s) => isCoreSite(s.uid)).map((s) => s.uid)), [sites]);
  const selectedSites = useMemo(
    () => (sitesKey === null ? defaultSites : new Set(sitesKey.split("\n").filter(Boolean))),
    [sitesKey, defaultSites],
  );
  const setSelectedSites = useCallback(
    (next: Set<string>) => updateParams((p) => writeSet(p, PARAM.sites, sameSet(next, defaultSites) ? undefined : next)),
    [updateParams, defaultSites],
  );

  const [siteOrder, setSiteOrder] = useState<string[]>([]);
  useEffect(() => {
    if (bareMetalNodes.length === 0) return;
    const counts = new Map<string, number>();
    for (const n of bareMetalNodes) counts.set(n.site_id, (counts.get(n.site_id) ?? 0) + 1);
    setSiteOrder(Array.from(counts.entries()).sort((a, b) => b[1] - a[1]).map(([id]) => id));
  }, [bareMetalNodes]);

  const syncQueries = useQueries({
    queries: siteIds.map((id) => ({
      queryKey: ["site-availability-status", id],
      queryFn: () => fetchSiteAvailabilityStatus(id),
      retry: false,
      staleTime: 60 * 1000,
    })),
  });
  const lastSynced = useMemo(() => {
    const times = syncQueries
      .filter((q) => q.data)
      .map((q) => new Date(q.data!.last_synced).getTime());
    if (times.length === 0) return null;
    return new Date(Math.min(...times));
  }, [syncQueries]);

  const staleSiteIds = useMemo(() => {
    const now = Date.now();
    const stale = new Set<string>();
    siteIds.forEach((id, i) => {
      const q = syncQueries[i];
      if (!q?.data) {
        stale.add(id);
      } else {
        const ageMin = (now - new Date(q.data.last_synced).getTime()) / 60000;
        if (ageMin > 60) stale.add(id);
      }
    });
    return stale;
  }, [syncQueries, siteIds]);

  const cartIds = useMemo(
    () => new Set(cart.filter((i) => i.kind === "node").map((i) => i.node.uid)),
    [cart],
  );

  // The search API only filters by status, not duration, so duration is enforced per-node below.
  const needsSlotCheck =
    filters.availabilityWindow === "7d" ||
    filters.availabilityWindow === "custom" ||
    (filters.availabilityWindow === "now" && filters.duration !== "any");

  const stateFiltered = useMemo(() => {
    const afterFilters = applyFilters(bareMetalNodes, filters);
    return applyTextQuery(afterFilters, debouncedQuery);
  }, [bareMetalNodes, filters, debouncedQuery]);

  const slotQueries = useQueries({
    queries: stateFiltered.map((n) => ({
      queryKey: ["availability", n.site_id, n.cluster_id, n.uid],
      queryFn: () => fetchNodeAvailability(n.site_id, n.cluster_id, n.uid),
      staleTime: 2 * 60 * 1000,
      retry: false,
      enabled: needsSlotCheck,
    })),
  });

  const slotFiltered = useMemo(() => {
    if (!needsSlotCheck) return stateFiltered;
    const now = new Date();
    const isCustom = filters.availabilityWindow === "custom";
    const hours = isCustom ? Number(filters.customDuration) : filters.duration === "any" ? 0 : Number(filters.duration);
    const durationMs = hours * 3600 * 1000;
    const searchStart = isCustom && filters.customStart ? new Date(filters.customStart) : now;
    const horizonEnd =
      filters.availabilityWindow === "7d" ? now.getTime() + SEVEN_DAYS_MS : searchStart.getTime();
    return stateFiltered.filter((_n, i) => {
      const data = slotQueries[i]?.data;
      if (!data) return false;
      const intervals = data.reservations.map((r) => ({ start: new Date(r.start).getTime(), end: new Date(r.end).getTime() }));
      const slot = findNextAvailableWindow(intervals, durationMs, searchStart);
      return slot.start.getTime() <= horizonEnd;
    });
  }, [stateFiltered, needsSlotCheck, slotQueries, filters.duration, filters.availabilityWindow, filters.customStart, filters.customDuration]);

  const filteredPreChip = useMemo(() => {
    if (selectedSites.size === 0) return slotFiltered;
    return slotFiltered.filter((n) => selectedSites.has(n.site_id));
  }, [slotFiltered, selectedSites]);

  const filtered = useMemo(() => {
    if (chipSelections.size === 0) return filteredPreChip;
    return filteredPreChip.filter((n) => chipSelections.has(`${n.site_id}:${n.node_type}`));
  }, [filteredPreChip, chipSelections]);

  const sorted = useMemo(() => {
    const arr = [...filtered];
    if (sortKey === "default") {
      const order: Record<string, number> = { available: 0, unknown: 1, maintenance: 2, reserved: 3 };
      const counts = new Map<string, number>();
      for (const n of arr) counts.set(n.node_type, (counts.get(n.node_type) ?? 0) + 1);
      return arr.sort((a, b) => {
        const byAvail = order[a.availability] - order[b.availability];
        if (byAvail !== 0) return byAvail;
        const byCount = (counts.get(b.node_type) ?? 0) - (counts.get(a.node_type) ?? 0);
        if (byCount !== 0) return byCount;
        return a.node_type.localeCompare(b.node_type) || compareNodeNames(a, b);
      });
    }
    if (sortKey === "ram-asc") {
      return arr.sort((a, b) =>
        (a.main_memory?.ram_size ?? 0) - (b.main_memory?.ram_size ?? 0) || compareNodeNames(a, b)
      );
    }
    if (sortKey === "ram-desc") {
      return arr.sort((a, b) =>
        (b.main_memory?.ram_size ?? 0) - (a.main_memory?.ram_size ?? 0) || compareNodeNames(a, b)
      );
    }
    return arr.sort(compareNodeNames);
  }, [filtered, sortKey]);

  const typeGroups = useMemo(() => {
    const groups = new Map<string, SearchNodeItem[]>();
    for (const n of sorted) {
      const key = `${n.site_id}::${n.node_type}`;
      const arr = groups.get(key);
      if (arr) arr.push(n);
      else groups.set(key, [n]);
    }
    const result = Array.from(groups.values());
    if (sortKey === "alphabetical") {
      result.sort((a, b) => a[0].node_type.localeCompare(b[0].node_type));
    }
    return result;
  }, [sorted, sortKey]);

  const filterChips = useMemo(() => getActiveFilterChips(filters), [filters]);
  const flavorFilterChips = useMemo(() => getActiveFlavorFilterChips(flavorFilters), [flavorFilters]);

  const selectedNodeTypeChips = useMemo(
    () => Array.from(new Set(Array.from(chipSelections).map((k) => k.split(":")[1]))),
    [chipSelections],
  );

  const handleRemoveNodeTypeChip = useCallback((nodeType: string) => {
    const next = new Set(chipSelections);
    for (const key of next) {
      if (key.split(":")[1] === nodeType) next.delete(key);
    }
    setChipSelections(next);
  }, [chipSelections, setChipSelections]);

  const handleNodeTypeToggle = useCallback((nodeType: string) => {
    if (selectedNodeTypeChips.includes(nodeType)) {
      handleRemoveNodeTypeChip(nodeType);
      return;
    }
    const next = new Set(chipSelections);
    for (const id of siteIds) next.add(`${id}:${nodeType}`);
    setChipSelections(next);
  }, [selectedNodeTypeChips, handleRemoveNodeTypeChip, siteIds, chipSelections, setChipSelections]);

  const handleNodeTypeQuantityChange = useCallback((nodes: SearchNodeItem[], count: number) => {
    const inCart = nodes.filter((n) => cartIds.has(n.uid));
    const current = inCart.length;
    if (count > current) {
      const toAdd = nodes.filter((n) => !cartIds.has(n.uid)).slice(0, count - current);
      for (const n of toAdd) onCartChange(n, true);
    } else if (count < current) {
      const toRemove = inCart.slice(count);
      for (const n of toRemove) onCartChange(n, false);
    }
  }, [cartIds, onCartChange]);

  const peerNodes = useMemo(() => {
    if (!selectedNode) return [];
    return bareMetalNodes.filter(
      (n) =>
        n.node_type === selectedNode.node_type &&
        n.site_id === selectedNode.site_id,
    );
  }, [selectedNode, bareMetalNodes]);

  const sitesDifferFromDefault = useMemo(() => {
    if (sites.length === 0) return false;
    return sites.some((s) => isCoreSite(s.uid) ? !selectedSites.has(s.uid) : selectedSites.has(s.uid));
  }, [sites, selectedSites]);

  const filtersSummary = useMemo(() => {
    const parts: string[] = [];
    if (debouncedQuery.trim()) parts.push(`Search: "${debouncedQuery.trim()}"`);
    parts.push(...filterChips.map((c) => c.label));
    if (sitesDifferFromDefault) {
      parts.push(`Sites: ${Array.from(selectedSites).map((id) => siteMap.get(id)?.name ?? id).join(", ")}`);
    }
    if (selectedNodeTypeChips.length > 0) parts.push(`Node types: ${selectedNodeTypeChips.join(", ")}`);
    return parts.join("; ");
  }, [debouncedQuery, filterChips, sitesDifferFromDefault, selectedSites, siteMap, selectedNodeTypeChips]);

  useEffect(() => {
    onFiltersSummaryChange?.(filtersSummary);
  }, [filtersSummary, onFiltersSummaryChange]);

  const reservationWindow = useMemo(() => {
    if (!searchParams.start || !searchParams.end) return null;
    return { start: searchParams.start, end: searchParams.end };
  }, [searchParams]);

  useEffect(() => {
    if (reservationWindow) {
      localStorage.setItem("reservation-window", JSON.stringify(reservationWindow));
    } else {
      localStorage.removeItem("reservation-window");
    }
  }, [reservationWindow]);

  useEffect(() => {
    if (searchEnterSignal === 0) return;
    const q = query.trim();
    if (!q) return;
    setDebouncedQuery(q);
  }, [searchEnterSignal, query]);

  const handleResetBm = useCallback(() => {
    updateParams((p) => {
      writeFilters(p, DEFAULT_FILTERS);
      writeSet(p, PARAM.nodeTypes, undefined);
      writeSet(p, PARAM.sites, undefined);
    });
  }, [updateParams]);

  const handleViewChange = useCallback((view: DiscoveryView) => {
    updateParams((p) => {
      writeValue(p, PARAM.view, view, "bare-metal");
      p.delete(PARAM.sort);
    }, { push: true });
  }, [updateParams]);

  const handleSiteToggle = useCallback((siteId: string) => {
    const next = new Set(selectedSites);
    if (next.has(siteId)) next.delete(siteId);
    else next.add(siteId);
    setSelectedSites(next);
  }, [selectedSites, setSelectedSites]);

  const handleAvailabilityFilter = useCallback((siteId: string, nodeType: string) => {
    const key = `${siteId}:${nodeType}`;
    const next = new Set(chipSelections);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setChipSelections(next);
  }, [chipSelections, setChipSelections]);

  const vmViewSwitchers = debouncedQuery.trim() && (
    <>
      {vmSiteMatches.filter((m) => m.site.uid !== vmSiteId).map(({ site, count }) => (
        <div key={site.uid} className="flex items-center gap-2 text-xs text-purple-700 bg-purple-50 border border-purple-200 rounded px-3 py-2">
          <span>{count} VM flavor{count !== 1 ? "s" : ""} at {site.name} match your search.</span>
          <button
            onClick={() => setVmSiteChoice(site.uid)}
            className="font-medium underline underline-offset-2 hover:text-purple-900 transition-colors whitespace-nowrap"
          >
            Switch to {site.name} →
          </button>
        </div>
      ))}
      {sorted.length > 0 && (
        <div className="flex items-center gap-2 text-xs text-blue-700 bg-blue-50 border border-blue-200 rounded px-3 py-2">
          <span>{sorted.length} bare metal node{sorted.length !== 1 ? "s" : ""} match your search.</span>
          <button
            onClick={() => handleViewChange("bare-metal")}
            className="font-medium underline underline-offset-2 hover:text-blue-900 transition-colors whitespace-nowrap"
          >
            Switch to Bare Metal →
          </button>
        </div>
      )}
    </>
  );

  const simplifiedToggle = (
    <button
      role="switch"
      aria-checked={cardsCollapsed}
      onClick={toggleSimplified}
      className="ml-auto flex items-center gap-2 text-xs text-grey-dark hover:text-brand-info transition-colors"
    >
      Simplified view
      <span className={`flex h-4 w-7 rounded-full p-0.5 transition-colors ${cardsCollapsed ? "bg-brand-info" : "bg-grey-med"}`}>
        <span className={`h-3 w-3 rounded-full bg-white transition-transform ${cardsCollapsed ? "translate-x-3" : ""}`} />
      </span>
    </button>
  );

  return (
    <div className="flex">
      <FilterSidebar
        all={bareMetalNodes}
        filters={filters}
        onFiltersChange={setFilters}
        flavors={flavors}
        flavorFilters={flavorFilters}
        onFlavorFiltersChange={setFlavorFilters}
        sites={sites}
        selectedSites={selectedSites}
        sitesDifferFromDefault={sitesDifferFromDefault}
        chipSelectionsSize={chipSelections.size}
        onSiteToggle={handleSiteToggle}
        selectedNodeTypes={selectedNodeTypeChips}
        onNodeTypeToggle={handleNodeTypeToggle}
        onReset={handleResetBm}
        view={activeView}
        onViewChange={handleViewChange}
        cardView={cardView}
        onCardViewChange={setCardView}
        collapsed={sidebarCollapsed}
        onCollapsedChange={setSidebarCollapsed}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <div className="p-6">

          <div className="flex flex-col gap-4">

            {notice && <NoticeBar message={notice} onDismiss={() => setNotice(null)} />}

            {isBmView && (
              <div className="bg-white border border-grey-light rounded-md">
                <div className="flex items-center gap-2 px-6 pt-3 pb-0">
                  {(() => {
                    const ageMin = lastSynced ? (Date.now() - lastSynced.getTime()) / 60000 : null;
                    const dotColor = ageMin === null ? "bg-grey-med" : ageMin <= 15 ? "bg-brand-success" : ageMin <= 60 ? "bg-yellow-500" : "bg-brand-danger";
                    return (
                      <span className="relative flex h-2 w-2 flex-shrink-0">
                        <span className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${dotColor}`} />
                        <span className={`relative inline-flex h-2 w-2 rounded-full ${dotColor}`} />
                      </span>
                    );
                  })()}
                  <span className="text-xs font-medium text-grey uppercase tracking-wide">
                    {cardView === "type" ? "Availability of Filtered Node Types" : "Availability of Filtered Nodes"}
                    {lastSynced && (
                      <span className="normal-case font-normal text-grey-med ml-1">
                        (last sync&apos;d {lastSynced.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })})
                      </span>
                    )}
                  </span>
                </div>

                <div className="flex items-center gap-3 px-6 pt-2 pb-0">
                  <div className="flex rounded border border-grey-light overflow-hidden text-xs">
                    {(["now", "timeline"] as const).map((tab) => (
                      <button
                        key={tab}
                        onClick={() => setAvailTab(tab)}
                        className={`px-3 py-1 transition-colors ${availTab === tab ? "bg-brand-info text-white" : "bg-white text-grey hover:bg-grey-lighter"}`}
                      >
                        {tab === "now" ? "Status Now" : "Reservation Calendar"}
                      </button>
                    ))}
                  </div>
                  {simplifiedToggle}
                </div>

                {availTab === "now" ? (
                  <SiteAvailabilityBars
                    nodes={slotFiltered}
                    siteMap={siteMap}
                    onFilter={handleAvailabilityFilter}
                    selectedChips={chipSelections}
                    selectedSites={selectedSites}
                    siteOrder={siteOrder}
                  />
                ) : (
                  <div className="px-6 py-3">
                    <ReservationCalendar nodes={filtered} siteMap={siteMap} groupBy={cardView === "type" ? "type" : "individual"} onNodeClick={openNode} staleSiteIds={staleSiteIds} window={calendarWindow} onWindowChange={setCalendarWindow} expanded={cardsCollapsed} />
                  </div>
                )}
              </div>
            )}

            {isBmView && (!cardsCollapsed || filtersSummary) && (
              <div className="flex items-center gap-3 border-b border-grey-light py-1">
                <div className="flex items-center gap-1.5 flex-wrap flex-1">
                  {debouncedQuery.trim() && (
                    <span className="flex items-center gap-1 text-xs bg-brand-info/10 text-brand-info px-2 py-0.5 rounded-full">
                      Search: &quot;{debouncedQuery.length > 24 ? `${debouncedQuery.slice(0, 24)}…` : debouncedQuery}&quot;
                      <button onClick={() => onQueryChange("")} className="hover:text-brand-danger transition-colors" aria-label="Clear search">✕</button>
                    </span>
                  )}
                  {filterChips.map((chip) => (
                    <span key={chip.id} className="flex items-center gap-1 text-xs bg-brand-info/10 text-brand-info px-2 py-0.5 rounded-full">
                      {chip.label}
                      <button onClick={() => setFilters(chip.clear(filters))} className="hover:text-brand-danger transition-colors" aria-label={`Remove filter: ${chip.label}`}>✕</button>
                    </span>
                  ))}
                  {sitesDifferFromDefault && Array.from(selectedSites).map((id) => (
                    <span key={`site-${id}`} className="flex items-center gap-1 text-xs bg-grey-lighter text-grey-dark px-2 py-0.5 rounded-full">
                      Site: {siteMap.get(id)?.name ?? id}
                      <button onClick={() => handleSiteToggle(id)} className="hover:text-brand-danger transition-colors" aria-label={`Remove site filter: ${siteMap.get(id)?.name ?? id}`}>✕</button>
                    </span>
                  ))}
                  {selectedNodeTypeChips.map((nt) => (
                    <span key={`type-${nt}`} className="flex items-center gap-1 text-xs bg-brand-info/10 text-brand-info px-2 py-0.5 rounded-full">
                      Node type: {nt}
                      <button onClick={() => handleRemoveNodeTypeChip(nt)} className="hover:text-brand-danger transition-colors" aria-label={`Remove node type filter: ${nt}`}>✕</button>
                    </span>
                  ))}
                  {(debouncedQuery.trim() || filterChips.length > 0 || sitesDifferFromDefault || chipSelections.size > 0) && (
                    <button
                      onClick={() => { handleResetBm(); onQueryChange(""); }}
                      className="text-xs text-link hover:text-link-hover transition-colors"
                    >
                      Clear all
                    </button>
                  )}
                </div>
                {isFetching && <span className="text-grey-med text-xs">Refreshing…</span>}
                {!cardsCollapsed && (
                  <>
                    <span className="text-xs text-grey tabular-nums">
                      {cardView === "type"
                        ? `${typeGroups.length} node type${typeGroups.length !== 1 ? "s" : ""}`
                        : `${sorted.length} node${sorted.length !== 1 ? "s" : ""}`}
                    </span>
                    <select
                      value={sortKey}
                      onChange={(e) => setSortKey(e.target.value as SortKey)}
                      className="text-xs border border-grey-light rounded px-2 py-1 text-grey-dark bg-white focus:outline-none focus:ring-1 focus:ring-brand-info"
                      aria-label="Sort by"
                    >
                      <option value="default">Sort: Soonest available</option>
                      <option value="ram-asc">Sort: RAM low → high</option>
                      <option value="ram-desc">Sort: RAM high → low</option>
                      <option value="alphabetical">Sort: Alphabetical</option>
                    </select>
                  </>
                )}
              </div>
            )}

            {isBmView && KVM_ENABLED && debouncedQuery.trim() && vmSiteMatches.length > 0 && (
              <div className="flex items-center gap-2 text-xs text-purple-700 bg-purple-50 border border-purple-200 rounded px-3 py-2">
                <span>{vmMatchCount} VM flavor{vmMatchCount !== 1 ? "s" : ""} match your search.</span>
                <button
                  onClick={() => { setVmSiteChoice(vmSiteMatches[0].site.uid); handleViewChange("vms"); }}
                  className="font-medium underline underline-offset-2 hover:text-purple-900 transition-colors whitespace-nowrap"
                >
                  Switch to Virtual Machines →
                </button>
              </div>
            )}

            {/* Bare metal node cards */}
            {isBmView && (
              sorted.length === 0 && !isFetching ? (
                <div className="flex flex-col items-center justify-center h-40 text-grey">
                  <p className="text-lg font-medium mb-2">No resources found</p>
                  <p className="text-sm">Try adjusting your filters or search query.</p>
                  <button
                    onClick={handleResetBm}
                    className="mt-3 text-sm text-link hover:text-link-hover transition-colors"
                  >
                    Reset filters
                  </button>
                </div>
              ) : !cardsCollapsed && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                  {cardView === "individual"
                    ? sorted.map((node) => (
                        <NodeCard
                          key={node.uid}
                          node={node}
                          siteName={siteMap.get(node.site_id)?.name ?? node.site_id}
                          selected={cartIds.has(node.uid)}
                          onSelect={(add) => onCartChange(node, add)}
                          onClick={() => openNode(node)}
                        />
                      ))
                    : typeGroups.map((nodes) => (
                        <NodeTypeCard
                          key={`${nodes[0].site_id}::${nodes[0].node_type}`}
                          nodes={nodes}
                          siteName={siteMap.get(nodes[0].site_id)?.name ?? nodes[0].site_id}
                          selectedCount={nodes.filter((n) => cartIds.has(n.uid)).length}
                          onQuantityChange={(count) => handleNodeTypeQuantityChange(nodes, count)}
                        />
                      ))}
                </div>
              )
            )}

            {/* VM flavor cards */}
            {isVmView && vmSites.length > 1 && (
              <div className="flex border-b border-grey-light" role="tablist" aria-label="Virtual machine sites">
                {vmSites.map((site) => (
                  <button
                    key={site.uid}
                    role="tab"
                    aria-selected={site.uid === vmSiteId}
                    onClick={() => setVmSiteChoice(site.uid)}
                    className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
                      site.uid === vmSiteId
                        ? "border-purple-500 text-purple-600"
                        : "border-transparent text-grey hover:text-grey-dark"
                    }`}
                  >
                    {site.name}
                  </button>
                ))}
              </div>
            )}

            {isVmView && (
              (!vmSiteId || sortedFlavors.length === 0) && !flavorsFetching ? (
                <>
                  {vmViewSwitchers}
                  <div className="flex flex-col items-center justify-center h-40 text-grey">
                    <p className="text-sm font-medium mb-1">No flavors found</p>
                    <p className="text-xs">Try adjusting your search query or filters.</p>
                    <button
                      onClick={() => { setFlavorFilters(DEFAULT_FLAVOR_FILTERS); onQueryChange(""); }}
                      className="mt-3 text-sm text-link hover:text-link-hover transition-colors"
                    >
                      Reset filters
                    </button>
                  </div>
                </>
              ) : vmSiteId && (
                <>
                  <div className="relative bg-white border border-grey-light rounded-md p-6">
                    <div className="absolute top-6 right-6">{simplifiedToggle}</div>
                    <FlavorCalendar
                      key={vmSiteId}
                      siteId={vmSiteId}
                      flavors={sortedFlavors}
                      window={flavorCalendarWindow}
                      onWindowChange={setFlavorCalendarWindow}
                      flavorId={flavorCalFlavorId}
                      onFlavorChange={setFlavorCalFlavorId}
                      expanded={cardsCollapsed}
                    />
                  </div>
                  {(!cardsCollapsed || flavorFilterChips.length > 0 || debouncedQuery.trim()) && (
                    <div className="flex items-center gap-3 border-b border-grey-light py-1">
                      <div className="flex items-center gap-1.5 flex-wrap flex-1">
                        {debouncedQuery.trim() && (
                          <span className="flex items-center gap-1 text-xs bg-purple-100 text-purple-700 px-2 py-0.5 rounded-full">
                            Search: &quot;{debouncedQuery.length > 24 ? `${debouncedQuery.slice(0, 24)}…` : debouncedQuery}&quot;
                            <button onClick={() => onQueryChange("")} className="hover:text-purple-900 transition-colors" aria-label="Clear search">✕</button>
                          </span>
                        )}
                        {flavorFilterChips.map((chip) => (
                          <span key={chip.id} className="flex items-center gap-1 text-xs bg-purple-100 text-purple-700 px-2 py-0.5 rounded-full">
                            {chip.label}
                            <button onClick={() => setFlavorFilters(chip.clear(flavorFilters))} className="hover:text-purple-900 transition-colors" aria-label={`Remove filter: ${chip.label}`}>✕</button>
                          </span>
                        ))}
                        {(flavorFilterChips.length > 0 || debouncedQuery.trim()) && (
                          <button onClick={() => { setFlavorFilters(DEFAULT_FLAVOR_FILTERS); onQueryChange(""); }} className="text-xs text-link hover:text-link-hover transition-colors">
                            Clear all
                          </button>
                        )}
                      </div>
                      {flavorsFetching && <span className="text-grey-med text-xs">Refreshing…</span>}
                      {!cardsCollapsed && (
                        <>
                          <span className="text-xs text-grey tabular-nums">
                            {`${sortedFlavors.length} flavor${sortedFlavors.length !== 1 ? "s" : ""}`}
                          </span>
                          <select
                            value={sortKey}
                            onChange={(e) => setSortKey(e.target.value as SortKey)}
                            className="text-xs border border-grey-light rounded px-2 py-1 text-grey-dark bg-white focus:outline-none focus:ring-1 focus:ring-brand-info"
                            aria-label="Sort by"
                          >
                            <option value="default">Sort: By vCPUs</option>
                            <option value="ram-asc">Sort: RAM low → high</option>
                            <option value="ram-desc">Sort: RAM high → low</option>
                            <option value="alphabetical">Sort: Alphabetical</option>
                          </select>
                        </>
                      )}
                    </div>
                  )}
                  {vmViewSwitchers}
                  {!cardsCollapsed && (
                    <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                      {sortedFlavors.map((flavor) => (
                        <FlavorCard
                          key={flavor.uid}
                          flavor={flavor}
                          siteName={vmSiteName}
                          count={flavorCounts.get(`${vmSiteId}:${flavor.uid}`) ?? 0}
                          onCountChange={(count) => onFlavorCountChange(flavor, vmSiteId, count)}
                          onClick={() => openFlavor(vmSiteId, flavor)}
                        />
                      ))}
                    </div>
                  )}
                  {!cardsCollapsed && vmOnlyNodes.length > 0 && (
                    <>
                      <div className="flex items-center gap-3 mt-2">
                        <div className="flex-1 border-t border-grey-light" />
                        <span className="text-xs font-semibold uppercase tracking-wider text-grey">Physical Hardware for Virtual Machines</span>
                        <div className="flex-1 border-t border-grey-light" />
                      </div>
                      <div className="bg-yellow-50 border border-yellow-300 rounded px-3 py-2 text-xs text-yellow-800">
                        <strong>Note:</strong> These are example reference hardware nodes that your VMs may run on. Your VM may run on different hardware not shown here.
                      </div>
                      <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                        {vmOnlyNodes.map((node) => (
                          <VmOnlyNodeCard
                            key={node.uid}
                            node={node}
                            siteName={siteMap.get(node.site_id)?.name ?? node.site_id}
                            onClick={() => openNode(node)}
                          />
                        ))}
                      </div>
                    </>
                  )}
                </>
              )
            )}

          </div>

        </div>
      </div>

      <NodeDetail
        node={selectedNode}
        peerNodes={peerNodes}
        siteMap={siteMap}
        reservationWindow={reservationWindow}
        tab={detailTab}
        onTabChange={setDetailTab}
        onClose={closeNode}
      />

      {KVM_ENABLED && flavorTarget && (
        <FlavorDetail
          flavor={selectedFlavor}
          siteId={flavorTarget.siteId}
          siteName={siteMap.get(flavorTarget.siteId)?.name ?? flavorTarget.siteId}
          sites={sites.filter((s) => s.uid === flavorTarget.siteId)}
          count={selectedFlavor ? flavorCounts.get(`${flavorTarget.siteId}:${selectedFlavor.uid}`) ?? 0 : 0}
          onCountChange={(count) => selectedFlavor && onFlavorCountChange(selectedFlavor, flavorTarget.siteId, count)}
          horizonUrl={siteMap.get(flavorTarget.siteId)?.web}
          reservationWindow={reservationWindow}
          tab={detailTab}
          onTabChange={setDetailTab}
          onClose={closeFlavor}
        />
      )}

      {totalSelected > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 pointer-events-none">
          <div className="pointer-events-auto flex items-center gap-3 bg-grey-dark text-white rounded-full shadow-2xl px-5 py-3 animate-in slide-in-from-bottom duration-200">
            <span className="text-sm font-medium">
              {totalSelected} resource{totalSelected !== 1 ? "s" : ""} selected
            </span>
            <span className="text-grey-med text-xs">·</span>
            <Link
              to="/cart"
              className="bg-brand-primary text-grey-dark text-sm font-semibold px-4 py-1.5 rounded-full hover:bg-brand-success transition-colors"
            >
              Reserve selected →
            </Link>
            <button
              onClick={onClearCart}
              className="text-grey-med hover:text-white text-xs transition-colors"
              aria-label="Clear selection"
            >
              ✕ Clear
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
