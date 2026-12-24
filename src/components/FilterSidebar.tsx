import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as Checkbox from "@radix-ui/react-checkbox";
import type { SearchNodeItem, VmFlavor, Site } from "../api/types";
import type { FilterState } from "../lib/filters";
import {
  applyFilters,
  computeFacetCount,
  countWhere,
  uniqueValues,
  uniqueNestedValues,
  allGpuMemoriesIn,
  hasAnyAdvancedFilter,
  activeDeviceCount,
  hasGpuDirect,
  hasNvme,
  hasSsd,
  hasNvmeOf,
  inStorageTier,
  ramSizeGib,
  STORAGE_TOTAL_TIERS,
  DEFAULT_FILTERS,
  formatBytes,
  formatHz,
} from "../lib/filters";
import type { FlavorFilterState } from "../lib/flavorFilters";
import { DEFAULT_FLAVOR_FILTERS, VCPU_TIERS, RAM_FLAVOR_TIERS, DISK_FLAVOR_TIERS, COST_TIERS, applyFlavorFilters } from "../lib/flavorFilters";
import { RAM_TIERS } from "../lib/availability";
import { CUDA_MAJOR_VERSIONS, GPU_MEMORY_TIERS, deviceMemoryBytes } from "../lib/gpuSpecs";
import { gpuDevices } from "../lib/gpu";
import { KVM_ENABLED, isCoreSite } from "../lib/sites";

interface Props {
  all: SearchNodeItem[];
  filters: FilterState;
  onFiltersChange: (f: FilterState) => void;
  flavors: VmFlavor[];
  flavorFilters: FlavorFilterState;
  onFlavorFiltersChange: (f: FlavorFilterState) => void;
  sites: Site[];
  selectedSites: Set<string>;
  sitesDifferFromDefault: boolean;
  chipSelectionsSize: number;
  onSiteToggle: (siteId: string) => void;
  selectedNodeTypes: string[];
  onNodeTypeToggle: (nodeType: string) => void;
  onReset: () => void;
  view: "bare-metal" | "vms";
  onViewChange: (view: "bare-metal" | "vms") => void;
  cardView: "individual" | "type";
  onCardViewChange: (v: "individual" | "type") => void;
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
}

function FacetCheckbox({
  id,
  label,
  count,
  checked,
  onCheckedChange,
}: {
  id: string;
  label: string;
  count: number;
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
}) {
  return (
    <label
      htmlFor={id}
      className={`flex items-center justify-between gap-2 py-0.5 cursor-pointer text-sm group ${count === 0 ? "text-grey-med cursor-not-allowed" : "text-grey-dark hover:text-link"}`}
    >
      <span className="flex items-center gap-2 min-w-0 overflow-hidden">
        <Checkbox.Root
          id={id}
          checked={checked}
          onCheckedChange={count === 0 ? undefined : onCheckedChange}
          disabled={count === 0}
          className="w-4 h-4 rounded border border-grey-med bg-white data-[state=checked]:bg-brand-info data-[state=checked]:border-brand-info disabled:opacity-40 flex items-center justify-center flex-shrink-0"
        >
          <Checkbox.Indicator>
            <svg viewBox="0 0 10 10" className="w-3 h-3 text-white" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M1.5 5l2.5 2.5 4.5-4.5" />
            </svg>
          </Checkbox.Indicator>
        </Checkbox.Root>
        <span className="truncate" title={label}>{label}</span>
      </span>
      <span className={`tabular-nums text-xs flex-shrink-0 ${count === 0 ? "text-grey-med" : "text-grey"}`}>
        ({count})
      </span>
    </label>
  );
}

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="border-b border-grey-light pb-4 mb-4 last:border-0 last:mb-0 last:pb-0">
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-grey">{title}</h3>
        {action}
      </div>
      {children}
    </div>
  );
}

function NodeTypeDropdown({
  types,
  selected,
  onToggle,
}: {
  types: [string, number][];
  selected: string[];
  onToggle: (nodeType: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function handleMouseDown(e: MouseEvent) {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", handleMouseDown);
    return () => document.removeEventListener("mousedown", handleMouseDown);
  }, [open]);

  const label = selected.length === 0 ? "Any node type" : selected.length === 1 ? selected[0] : `${selected.length} node types`;
  return (
    <div ref={ref} className="relative" onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-2 text-xs border border-grey-light rounded px-1.5 py-1 text-grey-dark bg-white focus:outline-none focus:ring-1 focus:ring-brand-info"
      >
        <span className="truncate">{label}</span>
        <span>▾</span>
      </button>
      {open && (
        <div className="absolute z-10 mt-1 w-full max-h-64 overflow-y-auto bg-white border border-grey-light rounded shadow-lg px-2 py-1">
          {types.map(([nodeType, count]) => (
            <FacetCheckbox
              key={nodeType}
              id={`node-type-${nodeType}`}
              label={nodeType}
              count={count}
              checked={selected.includes(nodeType)}
              onCheckedChange={() => onToggle(nodeType)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

const ADVCAP = 5;

function AdvFacetList({
  items,
  checked,
  getId,
  getLabel,
  getCount,
  onToggle,
}: {
  items: string[];
  checked: Set<string>;
  getId: (v: string) => string;
  getLabel: (v: string) => string;
  getCount: (v: string) => number;
  onToggle: (v: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? items : items.slice(0, ADVCAP);
  return (
    <>
      {visible.map((v) => (
        <FacetCheckbox
          key={v}
          id={getId(v)}
          label={getLabel(v)}
          count={getCount(v)}
          checked={checked.has(v)}
          onCheckedChange={() => onToggle(v)}
        />
      ))}
      {items.length > ADVCAP && (
        <button
          onClick={() => setExpanded((x) => !x)}
          className="text-xs text-link hover:text-link-hover mt-0.5"
        >
          {expanded ? "Show less" : `Show ${items.length - ADVCAP} more`}
        </button>
      )}
    </>
  );
}

// Top-level advanced filter group (Processor, GPU, Network, etc.), collapsed by default
function GroupSection({ label, children }: { label: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-1 w-full text-xs font-medium text-grey-dark hover:text-link mb-1"
      >
        <span>{open ? "▾" : "▸"}</span>
        <span>{label}</span>
      </button>
      {open && <div className="space-y-2">{children}</div>}
    </div>
  );
}

const MIN_WIDTH = 180;
const MAX_WIDTH = 800;
const DEFAULT_WIDTH = 256;
const WIDTH_STORAGE_KEY = "filterSidebarWidth";

export function FilterSidebar({ all, filters, onFiltersChange, flavors, flavorFilters, onFlavorFiltersChange, sites, selectedSites, sitesDifferFromDefault, chipSelectionsSize, onSiteToggle, selectedNodeTypes, onNodeTypeToggle, onReset, view, onViewChange, cardView, onCardViewChange, collapsed, onCollapsedChange }: Props) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showAssociateSites, setShowAssociateSites] = useState(false);
  const [width, setWidth] = useState(() => {
    const stored = Number(localStorage.getItem(WIDTH_STORAGE_KEY));
    return Number.isFinite(stored) && stored >= MIN_WIDTH && stored <= MAX_WIDTH ? stored : DEFAULT_WIDTH;
  });
  const [isResizing, setIsResizing] = useState(false);
  const startRef = useRef({ x: 0, width: DEFAULT_WIDTH });

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    startRef.current = { x: e.clientX, width: collapsed ? 0 : width };
    setIsResizing(true);
  }, [width, collapsed]);

  const handleDoubleClick = useCallback(() => {
    setWidth(DEFAULT_WIDTH);
  }, []);

  useEffect(() => {
    if (!isResizing) return;
    document.body.style.cursor = "col-resize";

    function handleMouseMove(e: MouseEvent) {
      const next = startRef.current.width + (e.clientX - startRef.current.x);
      const collapse = next < MIN_WIDTH / 2;
      onCollapsedChange(collapse);
      if (!collapse) setWidth(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, next)));
      else if (startRef.current.width) setWidth(startRef.current.width);
    }
    function handleMouseUp() {
      setIsResizing(false);
    }

    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);
    return () => {
      document.body.style.cursor = "";
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
    };
  }, [isResizing, onCollapsedChange]);

  useEffect(() => {
    localStorage.setItem(WIDTH_STORAGE_KEY, String(width));
  }, [width]);

  const {
    gpuModels, archs, cpuModels, cpuVendors, cpuCounts, threadCounts, cpuClockSpeeds,
    cpuCacheL1, cpuCacheL1d, cpuCacheL1i, cpuCacheL2, cpuCacheL3, cpuVersions,
    cpuOtherDescriptions, ramSizes, gpuCounts, gpuVendors, gpuMemories,
    fpgaBoardModels, fpgaBoardVendors, netModels, netVendors,
    netNames, activeDeviceCounts, storageModels, storageVendors,
    storageSerials, storageWwns, nvmeCount, ssdCount, racks,
  } = useMemo(() => {
    const gpuNodes = all.filter((n) => n.gpu?.gpu);
    const fpgaNodes = all.filter((n) => n.fpga?.fpga);
    return {
      gpuModels: uniqueNestedValues(gpuNodes, (n) => gpuDevices(n.gpu).map((d) => d.model)),
      archs: uniqueValues(all, (n) => n.architecture?.platform_type).filter((a): a is string => !!a),
      cpuModels: uniqueValues(all, (n) => n.processor?.other_description ?? n.processor?.model).filter(Boolean) as string[],
      cpuVendors: uniqueValues(all, (n) => n.processor?.vendor).filter(Boolean) as string[],
      cpuCounts: uniqueValues(all, (n) => n.architecture?.smp_size).filter((v): v is number => v != null),
      threadCounts: uniqueValues(all, (n) => n.architecture?.smt_size).filter((v): v is number => v != null),
      cpuClockSpeeds: uniqueValues(all, (n) => n.processor?.clock_speed).filter((v): v is number => v != null),
      cpuCacheL1: uniqueValues(all, (n) => n.processor?.cache_l1).filter((v): v is number => v != null),
      cpuCacheL1d: uniqueValues(all, (n) => n.processor?.cache_l1d).filter((v): v is number => v != null),
      cpuCacheL1i: uniqueValues(all, (n) => n.processor?.cache_l1i).filter((v): v is number => v != null),
      cpuCacheL2: uniqueValues(all, (n) => n.processor?.cache_l2).filter((v): v is number => v != null),
      cpuCacheL3: uniqueValues(all, (n) => n.processor?.cache_l3).filter((v): v is number => v != null),
      cpuVersions: uniqueValues(all, (n) => n.processor?.version).filter(Boolean) as string[],
      cpuOtherDescriptions: uniqueValues(all, (n) => n.processor?.other_description).filter(Boolean) as string[],
      ramSizes: uniqueValues(all, ramSizeGib).filter((v) => v > 0),
      gpuCounts: uniqueValues(gpuNodes, (n) => n.gpu?.gpu_count).filter((v): v is number => v != null),
      gpuVendors: uniqueNestedValues(gpuNodes, (n) => gpuDevices(n.gpu).map((d) => d.vendor)),
      gpuMemories: uniqueNestedValues(gpuNodes, deviceMemoryBytes).filter((v): v is number => v != null),
      fpgaBoardModels: uniqueValues(fpgaNodes, (n) => n.fpga?.board_model).filter(Boolean) as string[],
      fpgaBoardVendors: uniqueValues(fpgaNodes, (n) => n.fpga?.board_vendor).filter(Boolean) as string[],
      netModels: uniqueNestedValues(all, (n) => (n.network_adapters ?? []).map((a) => a.model)),
      netVendors: uniqueNestedValues(all, (n) => (n.network_adapters ?? []).map((a) => a.vendor)),
      netNames: uniqueNestedValues(all, (n) => (n.network_adapters ?? []).map((a) => a.device)),
      activeDeviceCounts: uniqueValues(all, (n) => activeDeviceCount(n)),
      storageModels: uniqueNestedValues(all, (n) => (n.storage_devices ?? []).map((d) => d.model)),
      storageVendors: uniqueNestedValues(all, (n) => (n.storage_devices ?? []).map((d) => d.vendor)),
      storageSerials: uniqueNestedValues(all, (n) => (n.storage_devices ?? []).map((d) => d.serial)),
      storageWwns: uniqueNestedValues(all, (n) => (n.storage_devices ?? []).map((d) => d.wwn)),
      nvmeCount: countWhere(all, hasNvme),
      ssdCount: countWhere(all, hasSsd),
      racks: uniqueValues(all, (n) => n.placement?.rack).filter((v) => v != null).map(String),
    };
  }, [all]);

  const nodeTypes = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of all) if (selectedSites.has(n.site_id)) counts.set(n.node_type, 0);
    for (const n of applyFilters(all, filters)) {
      const count = counts.get(n.node_type);
      if (count !== undefined && selectedSites.has(n.site_id)) counts.set(n.node_type, count + 1);
    }
    return Array.from(counts).sort(([a], [b]) => a.localeCompare(b));
  }, [all, filters, selectedSites]);

  function toggleSet(set: Set<string>, value: string): Set<string> {
    const next = new Set(set);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    return next;
  }

  function toggleNumSet(set: Set<number>, value: number): Set<number> {
    const next = new Set(set);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    return next;
  }

  const isFiltered = view === "bare-metal"
    ? (sitesDifferFromDefault || chipSelectionsSize > 0 || filters.hasGpu !== null || filters.gpuModels.size > 0 ||
       filters.minGpuMemory !== null || filters.cudaVersions.size > 0 || filters.arch !== null ||
       filters.minRam !== null || filters.infiniband ||
       filters.availabilityWindow !== DEFAULT_FILTERS.availabilityWindow ||
       filters.duration !== DEFAULT_FILTERS.duration || hasAnyAdvancedFilter(filters))
    : (flavorFilters.hasGpu || flavorFilters.minVcpus !== null || flavorFilters.minRamBytes !== null ||
       flavorFilters.minDiskBytes !== null || flavorFilters.maxSuPerHour !== null);

  const showBmFilters = view === "bare-metal";
  const showVmFilters = KVM_ENABLED && view === "vms";

  if (collapsed) {
    return (
      <aside className="flex-shrink-0 sticky top-20 self-start h-[calc(100vh-5rem)]">
        <button
          onMouseDown={handleMouseDown}
          onClick={() => onCollapsedChange(false)}
          aria-label="Show sidebar"
          title="Drag or click to show sidebar"
          className="block h-full w-2.5 cursor-col-resize bg-white border-r border-grey-light hover:bg-brand-info/40"
        />
      </aside>
    );
  }

  return (
    <aside
      style={{ width }}
      className={`relative flex-shrink-0 bg-white border-r border-grey-light sticky top-20 self-start h-[calc(100vh-5rem)] flex flex-col ${isResizing ? "select-none" : ""}`}
    >
      <div
        onMouseDown={handleMouseDown}
        onDoubleClick={handleDoubleClick}
        title="Drag to resize or collapse, double-click to reset"
        className={`absolute top-0 right-0 h-full w-1.5 cursor-col-resize hover:bg-brand-info/40 ${isResizing ? "bg-brand-info/40" : ""}`}
      />
      {KVM_ENABLED && (
        <div className="flex border-b border-grey-light flex-shrink-0">
          <button
            onClick={() => onViewChange("bare-metal")}
            className={`flex-1 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
              view === "bare-metal"
                ? "border-brand-info text-brand-info"
                : "border-transparent text-grey hover:text-grey-dark"
            }`}
          >
            Bare Metal
          </button>
          <button
            onClick={() => onViewChange("vms")}
            className={`flex-1 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
              view === "vms"
                ? "border-purple-500 text-purple-600"
                : "border-transparent text-grey hover:text-grey-dark"
            }`}
          >
            Virtual Machines
          </button>
        </div>
      )}
      <div className="p-4 overflow-y-auto flex-1">
      {showBmFilters && (
      <>
      <Section title="Availability" action={isFiltered ? (
        <button
          onClick={onReset}
          className="text-xs text-link hover:text-link-hover transition-colors"
        >
          Reset all
        </button>
      ) : undefined}>
        <div className="flex flex-wrap items-center gap-1.5 text-sm text-grey-dark">
          <select
            value={filters.availabilityWindow}
            onChange={(e) => {
              const availabilityWindow = e.target.value as FilterState["availabilityWindow"];
              onFiltersChange({
                ...filters,
                availabilityWindow,
                customStart: "",
                customDuration: "",
                duration: availabilityWindow === "any" ? "any" : filters.duration,
              });
            }}
            className="text-xs border border-grey-light rounded px-1.5 py-1 text-grey-dark focus:outline-none focus:ring-1 focus:ring-brand-info"
          >
            <option value="any">Any availability</option>
            <option value="now">Available starting now</option>
            <option value="7d">Available starting within 7 days</option>
            <option value="custom">Available starting at a custom time</option>
          </select>
          {(filters.availabilityWindow === "now" || filters.availabilityWindow === "7d") && (
            <>
              <span>for at least</span>
              <select
                value={filters.duration}
                onChange={(e) => onFiltersChange({ ...filters, duration: e.target.value as FilterState["duration"] })}
                className="text-xs border border-grey-light rounded px-1.5 py-1 text-grey-dark focus:outline-none focus:ring-1 focus:ring-brand-info"
              >
                <option value="any">any duration</option>
                <option value="6">6 hrs</option>
                <option value="24">1 day</option>
                <option value="72">3 days</option>
                <option value="168">1 week</option>
              </select>
            </>
          )}
        </div>

        {filters.availabilityWindow === "custom" && (
          <div className="mt-2 space-y-3 ml-1">
            <div>
              <p className="text-xs text-grey-med mb-1">Starting</p>
              <div className="flex gap-1 mb-1">
                <button
                  onClick={() => onFiltersChange({ ...filters, customStart: "" })}
                  className={`text-xs px-2 py-0.5 rounded border transition-colors ${!filters.customStart ? "bg-brand-info text-white border-brand-info" : "border-grey-light text-grey hover:border-brand-info"}`}
                >
                  Now
                </button>
                <button
                  onClick={() => {
                    if (!filters.customStart) {
                      const d = new Date();
                      d.setMinutes(0, 0, 0);
                      onFiltersChange({ ...filters, customStart: d.toISOString().slice(0, 16) });
                    }
                  }}
                  className={`text-xs px-2 py-0.5 rounded border transition-colors ${filters.customStart ? "bg-brand-info text-white border-brand-info" : "border-grey-light text-grey hover:border-brand-info"}`}
                >
                  Specific date
                </button>
              </div>
              {filters.customStart && (
                <input
                  type="datetime-local"
                  value={filters.customStart}
                  onChange={(e) => onFiltersChange({ ...filters, customStart: e.target.value })}
                  className="w-full text-xs border border-grey-light rounded px-2 py-1 text-grey-dark focus:outline-none focus:ring-1 focus:ring-brand-info"
                />
              )}
            </div>

            <div>
              <p className="text-xs text-grey-med mb-1">For how long</p>
              <div className="flex flex-wrap gap-1">
                {[
                  { value: "1", label: "1 hr" },
                  { value: "6", label: "6 hrs" },
                  { value: "24", label: "1 day" },
                  { value: "72", label: "3 days" },
                  { value: "168", label: "1 week" },
                  { value: "336", label: "2 weeks" },
                ].map(({ value, label }) => (
                  <button
                    key={value}
                    onClick={() => onFiltersChange({ ...filters, customDuration: filters.customDuration === value ? "" : value })}
                    className={`text-xs px-2 py-0.5 rounded border transition-colors ${filters.customDuration === value ? "bg-brand-info text-white border-brand-info" : "border-grey-light text-grey hover:border-brand-info"}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

      </Section>

      <Section title="Display as">
        <label className="flex items-center gap-2 py-0.5 cursor-pointer text-sm text-grey-dark hover:text-link">
          <input type="radio" name="card-view" value="individual" checked={cardView === "individual"} onChange={() => onCardViewChange("individual")} className="accent-brand-info" />
          Individual nodes
        </label>
        <label className="flex items-center gap-2 py-0.5 cursor-pointer text-sm text-grey-dark hover:text-link">
          <input type="radio" name="card-view" value="type" checked={cardView === "type"} onChange={() => onCardViewChange("type")} className="accent-brand-info" />
          By node type
        </label>
      </Section>

      {(() => {
        const visibleSites = sites.filter((s) => s.site_class === "baremetal");
        if (visibleSites.length === 0) return null;
        const coreSites = visibleSites.filter((s) => isCoreSite(s.uid));
        const associateSites = visibleSites.filter((s) => !isCoreSite(s.uid));
        return (
          <Section title="Site">
            {coreSites.map((site) => (
              <label
                key={site.uid}
                htmlFor={`site-${site.uid}`}
                className="flex items-center gap-2 py-0.5 cursor-pointer text-sm text-grey-dark hover:text-link"
              >
                <Checkbox.Root
                  id={`site-${site.uid}`}
                  checked={selectedSites.has(site.uid)}
                  onCheckedChange={() => onSiteToggle(site.uid)}
                  className="w-4 h-4 rounded border border-grey-med bg-white data-[state=checked]:bg-brand-info data-[state=checked]:border-brand-info flex items-center justify-center flex-shrink-0"
                >
                  <Checkbox.Indicator>
                    <svg viewBox="0 0 10 10" className="w-3 h-3 text-white" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M1.5 5l2.5 2.5 4.5-4.5" />
                    </svg>
                  </Checkbox.Indicator>
                </Checkbox.Root>
                <span className="truncate font-medium">{site.name}</span>
              </label>
            ))}
            {associateSites.length > 0 && (
              <>
                {showAssociateSites && (
                  <div className="border-t border-grey-light mt-1 pt-1 space-y-0.5">
                    {associateSites.map((site) => (
                      <label
                        key={site.uid}
                        htmlFor={`site-${site.uid}`}
                        className="flex items-center gap-2 py-0.5 cursor-pointer text-sm text-grey hover:text-link"
                      >
                        <Checkbox.Root
                          id={`site-${site.uid}`}
                          checked={selectedSites.has(site.uid)}
                          onCheckedChange={() => onSiteToggle(site.uid)}
                          className="w-4 h-4 rounded border border-grey-med bg-white data-[state=checked]:bg-brand-info data-[state=checked]:border-brand-info flex items-center justify-center flex-shrink-0"
                        >
                          <Checkbox.Indicator>
                            <svg viewBox="0 0 10 10" className="w-3 h-3 text-white" fill="none" stroke="currentColor" strokeWidth="2">
                              <path d="M1.5 5l2.5 2.5 4.5-4.5" />
                            </svg>
                          </Checkbox.Indicator>
                        </Checkbox.Root>
                        <span className="truncate">{site.name}</span>
                      </label>
                    ))}
                  </div>
                )}
                <button
                  onClick={() => setShowAssociateSites((v) => !v)}
                  className="text-xs text-link hover:text-link-hover mt-0.5"
                >
                  {showAssociateSites ? "Hide associate sites" : `Show associate sites (${associateSites.length})`}
                </button>
              </>
            )}
          </Section>
        );
      })()}

      {nodeTypes.length > 0 && (
        <Section title="Node type">
          <NodeTypeDropdown types={nodeTypes} selected={selectedNodeTypes} onToggle={onNodeTypeToggle} />
        </Section>
      )}

      <Section title="GPU">
        <FacetCheckbox
          id="gpu-yes"
          label="Has GPU"
          count={computeFacetCount(all, filters, "hasGpu", true)}
          checked={filters.hasGpu === true}
          onCheckedChange={(v) =>
            // VRAM, CUDA and model filters only apply to GPU nodes, so unchecking Has GPU clears them.
            onFiltersChange({ ...filters, hasGpu: v ? true : null, gpuModels: new Set(), minGpuMemory: null, cudaVersions: new Set() })
          }
        />
        {filters.hasGpu === true && (
          <div className="ml-4">
            <p className="text-xs text-grey-med mt-2 mb-0.5">VRAM per GPU</p>
            <label className="flex items-center gap-2 py-0.5 cursor-pointer text-sm text-grey-dark hover:text-link">
              <input
                type="radio"
                name="min-gpu-memory"
                value="any"
                checked={filters.minGpuMemory === null}
                onChange={() => onFiltersChange({ ...filters, minGpuMemory: null })}
                className="accent-brand-info"
              />
              Any
            </label>
            {GPU_MEMORY_TIERS.map(({ label, bytes }) => {
              const count = computeFacetCount(all, filters, "gpuMemory", bytes);
              return (
                <label key={label} className={`flex items-center justify-between gap-2 py-0.5 cursor-pointer text-sm ${count === 0 ? "text-grey-med" : "text-grey-dark hover:text-link"}`}>
                  <span className="flex items-center gap-2 min-w-0 overflow-hidden">
                    <input
                      type="radio"
                      name="min-gpu-memory"
                      value={bytes}
                      checked={filters.minGpuMemory === bytes}
                      onChange={() => count > 0 && onFiltersChange({ ...filters, minGpuMemory: bytes })}
                      disabled={count === 0}
                      className="accent-brand-info flex-shrink-0"
                    />
                    <span className="truncate" title={label}>{label}</span>
                  </span>
                  <span className={`text-xs tabular-nums flex-shrink-0 ${count === 0 ? "text-grey-med" : "text-grey"}`}>({count})</span>
                </label>
              );
            })}

            <p className="text-xs text-grey-med mt-2 mb-0.5">CUDA support</p>
            {CUDA_MAJOR_VERSIONS.map(({ major }) => (
              <FacetCheckbox
                key={major}
                id={`cuda-${major}`}
                label={`CUDA ${major}.x`}
                count={computeFacetCount(all, filters, "cuda", major)}
                checked={filters.cudaVersions.has(major)}
                onCheckedChange={() => onFiltersChange({ ...filters, cudaVersions: toggleNumSet(filters.cudaVersions, major) })}
              />
            ))}
            {gpuModels.length > 0 && (
              <>
                <p className="text-xs text-grey-med mt-2 mb-0.5">Model</p>
                <div className="space-y-0.5">
                  {gpuModels.map((m) => {
                    const count = computeFacetCount(all, filters, "gpuModel", m);
                    return (
                      <FacetCheckbox
                        key={m}
                        id={`gpu-model-${m}`}
                        label={m}
                        count={count}
                        checked={filters.gpuModels.has(m)}
                        onCheckedChange={() =>
                          onFiltersChange({ ...filters, gpuModels: toggleSet(filters.gpuModels, m) })
                        }
                      />
                    );
                  })}
                </div>
              </>
            )}
          </div>
        )}
      </Section>

      <Section title="CPU Architecture">
        {archs.map((a) => {
          const count = computeFacetCount(all, filters, "arch", a);
          return (
            <FacetCheckbox
              key={a}
              id={`arch-${a}`}
              label={a}
              count={count}
              checked={filters.arch === a}
              onCheckedChange={(v) => onFiltersChange({ ...filters, arch: v ? a : null })}
            />
          );
        })}
      </Section>

      <Section title="Minimum RAM">
        <label className="flex items-center gap-2 py-0.5 cursor-pointer text-sm text-grey-dark hover:text-link">
          <input
            type="radio"
            name="min-ram"
            value="any"
            checked={filters.minRam === null}
            onChange={() => onFiltersChange({ ...filters, minRam: null })}
            className="accent-brand-info"
          />
          Any
        </label>
        {RAM_TIERS.map(({ label, bytes }) => {
          const count = computeFacetCount(all, filters, "ram", bytes);
          return (
            <label key={label} className={`flex items-center justify-between gap-2 py-0.5 cursor-pointer text-sm ${count === 0 ? "text-grey-med" : "text-grey-dark hover:text-link"}`}>
              <span className="flex items-center gap-2 min-w-0 overflow-hidden">
                <input
                  type="radio"
                  name="min-ram"
                  value={bytes}
                  checked={filters.minRam === bytes}
                  onChange={() => count > 0 && onFiltersChange({ ...filters, minRam: bytes })}
                  disabled={count === 0}
                  className="accent-brand-info flex-shrink-0"
                />
                <span className="truncate" title={label}>{label}</span>
              </span>
              <span className={`text-xs tabular-nums flex-shrink-0 ${count === 0 ? "text-grey-med" : "text-grey"}`}>({count})</span>
            </label>
          );
        })}
      </Section>

      <Section title="InfiniBand">
        <FacetCheckbox
          id="infiniband"
          label="Has InfiniBand"
          count={computeFacetCount(all, filters, "infiniband", true)}
          checked={filters.infiniband}
          onCheckedChange={(v) => onFiltersChange({ ...filters, infiniband: !!v })}
        />
      </Section>

      <div className="pt-4">
        <button
          onClick={() => setShowAdvanced((v) => !v)}
          className="flex items-center justify-between w-full text-xs font-semibold uppercase tracking-wider text-grey hover:text-grey-dark"
        >
          <span>Advanced Filters</span>
          <span>{showAdvanced ? "▾" : "▸"}</span>
        </button>

        {showAdvanced && (
          <div className="mt-3 space-y-4">

            {(cpuModels.length > 0 || cpuVendors.length > 0 || cpuCounts.length > 0 || threadCounts.length > 0) && (
              <GroupSection label="Processor">
                {cpuModels.length > 0 && (
                  <div className="mb-2">
                    <p className="text-xs text-grey-med mb-0.5">CPU Model</p>
                    <AdvFacetList
                      items={cpuModels}
                      checked={filters.cpuModels}
                      getId={(v) => `cpu-model-${v}`}
                      getLabel={(v) => v}
                      getCount={(v) => countWhere(all, (n) => (n.processor?.other_description ?? n.processor?.model ?? "") === v)}
                      onToggle={(v) => onFiltersChange({ ...filters, cpuModels: toggleSet(filters.cpuModels, v) })}
                    />
                  </div>
                )}

                {cpuVendors.length > 0 && (
                  <div className="mb-2">
                    <p className="text-xs text-grey-med mb-0.5">CPU Vendor</p>
                    <AdvFacetList
                      items={cpuVendors}
                      checked={filters.cpuVendors}
                      getId={(v) => `cpu-vendor-${v}`}
                      getLabel={(v) => v}
                      getCount={(v) => countWhere(all, (n) => (n.processor?.vendor ?? "") === v)}
                      onToggle={(v) => onFiltersChange({ ...filters, cpuVendors: toggleSet(filters.cpuVendors, v) })}
                    />
                  </div>
                )}

                {cpuCounts.length > 0 && (
                  <div className="mb-2">
                    <p className="text-xs text-grey-med mb-0.5"># CPUs</p>
                    {cpuCounts.map((c) => (
                      <FacetCheckbox
                        key={c}
                        id={`cpu-count-${c}`}
                        label={String(c)}
                        count={countWhere(all, (n) => (n.architecture?.smp_size ?? 0) === c)}
                        checked={filters.cpuCounts.has(c)}
                        onCheckedChange={() => onFiltersChange({ ...filters, cpuCounts: toggleNumSet(filters.cpuCounts, c) })}
                      />
                    ))}
                  </div>
                )}

                {threadCounts.length > 0 && (
                  <div className="mb-2">
                    <p className="text-xs text-grey-med mb-0.5"># Threads</p>
                    <AdvFacetList
                      items={threadCounts.map(String)}
                      checked={new Set(Array.from(filters.threadCounts).map(String))}
                      getId={(v) => `thread-count-${v}`}
                      getLabel={(v) => v}
                      getCount={(v) => countWhere(all, (n) => (n.architecture?.smt_size ?? 0) === Number(v))}
                      onToggle={(v) => onFiltersChange({ ...filters, threadCounts: toggleNumSet(filters.threadCounts, Number(v)) })}
                    />
                  </div>
                )}

                {cpuClockSpeeds.length > 0 && (
                  <div className="mb-2">
                    <p className="text-xs text-grey-med mb-0.5">Clock Speed</p>
                    <AdvFacetList
                      items={cpuClockSpeeds.map(String)}
                      checked={new Set(Array.from(filters.cpuClockSpeeds).map(String))}
                      getId={(v) => `cpu-clock-${v}`}
                      getLabel={(v) => formatHz(Number(v))}
                      getCount={(v) => countWhere(all, (n) => (n.processor?.clock_speed ?? 0) === Number(v))}
                      onToggle={(v) => onFiltersChange({ ...filters, cpuClockSpeeds: toggleNumSet(filters.cpuClockSpeeds, Number(v)) })}
                    />
                  </div>
                )}

                {(cpuCacheL1.length > 0 || cpuCacheL1d.length > 0 || cpuCacheL1i.length > 0 || cpuCacheL2.length > 0 || cpuCacheL3.length > 0) && (
                  <>
                    {cpuCacheL1.length > 0 && (
                      <div className="mb-2">
                        <p className="text-xs text-grey-med mb-0.5">Cache L1</p>
                        <AdvFacetList
                          items={cpuCacheL1.map(String)}
                          checked={new Set(Array.from(filters.cpuCacheL1).map(String))}
                          getId={(v) => `cpu-cache-l1-${v}`}
                          getLabel={(v) => formatBytes(Number(v))}
                          getCount={(v) => countWhere(all, (n) => (n.processor?.cache_l1 ?? 0) === Number(v))}
                          onToggle={(v) => onFiltersChange({ ...filters, cpuCacheL1: toggleNumSet(filters.cpuCacheL1, Number(v)) })}
                        />
                      </div>
                    )}

                    {cpuCacheL1d.length > 0 && (
                      <div className="mb-2">
                        <p className="text-xs text-grey-med mb-0.5">Cache L1 D</p>
                        <AdvFacetList
                          items={cpuCacheL1d.map(String)}
                          checked={new Set(Array.from(filters.cpuCacheL1d).map(String))}
                          getId={(v) => `cpu-cache-l1d-${v}`}
                          getLabel={(v) => formatBytes(Number(v))}
                          getCount={(v) => countWhere(all, (n) => (n.processor?.cache_l1d ?? 0) === Number(v))}
                          onToggle={(v) => onFiltersChange({ ...filters, cpuCacheL1d: toggleNumSet(filters.cpuCacheL1d, Number(v)) })}
                        />
                      </div>
                    )}

                    {cpuCacheL1i.length > 0 && (
                      <div className="mb-2">
                        <p className="text-xs text-grey-med mb-0.5">Cache L1 I</p>
                        <AdvFacetList
                          items={cpuCacheL1i.map(String)}
                          checked={new Set(Array.from(filters.cpuCacheL1i).map(String))}
                          getId={(v) => `cpu-cache-l1i-${v}`}
                          getLabel={(v) => formatBytes(Number(v))}
                          getCount={(v) => countWhere(all, (n) => (n.processor?.cache_l1i ?? 0) === Number(v))}
                          onToggle={(v) => onFiltersChange({ ...filters, cpuCacheL1i: toggleNumSet(filters.cpuCacheL1i, Number(v)) })}
                        />
                      </div>
                    )}

                    {cpuCacheL2.length > 0 && (
                      <div className="mb-2">
                        <p className="text-xs text-grey-med mb-0.5">Cache L2</p>
                        <AdvFacetList
                          items={cpuCacheL2.map(String)}
                          checked={new Set(Array.from(filters.cpuCacheL2).map(String))}
                          getId={(v) => `cpu-cache-l2-${v}`}
                          getLabel={(v) => formatBytes(Number(v))}
                          getCount={(v) => countWhere(all, (n) => (n.processor?.cache_l2 ?? 0) === Number(v))}
                          onToggle={(v) => onFiltersChange({ ...filters, cpuCacheL2: toggleNumSet(filters.cpuCacheL2, Number(v)) })}
                        />
                      </div>
                    )}

                    {cpuCacheL3.length > 0 && (
                      <div>
                        <p className="text-xs text-grey-med mb-0.5">Cache L3</p>
                        <AdvFacetList
                          items={cpuCacheL3.map(String)}
                          checked={new Set(Array.from(filters.cpuCacheL3).map(String))}
                          getId={(v) => `cpu-cache-l3-${v}`}
                          getLabel={(v) => formatBytes(Number(v))}
                          getCount={(v) => countWhere(all, (n) => (n.processor?.cache_l3 ?? 0) === Number(v))}
                          onToggle={(v) => onFiltersChange({ ...filters, cpuCacheL3: toggleNumSet(filters.cpuCacheL3, Number(v)) })}
                        />
                      </div>
                    )}
                  </>
                )}

                {(cpuVersions.length > 0 || cpuOtherDescriptions.length > 0) && (
                  <>
                    {cpuVersions.length > 0 && (
                      <div className="mb-2">
                        <p className="text-xs text-grey-med mb-0.5">Version</p>
                        <AdvFacetList
                          items={cpuVersions}
                          checked={filters.cpuVersions}
                          getId={(v) => `cpu-version-${v}`}
                          getLabel={(v) => v}
                          getCount={(v) => countWhere(all, (n) => (n.processor?.version ?? "") === v)}
                          onToggle={(v) => onFiltersChange({ ...filters, cpuVersions: toggleSet(filters.cpuVersions, v) })}
                        />
                      </div>
                    )}

                    {cpuOtherDescriptions.length > 0 && (
                      <div>
                        <p className="text-xs text-grey-med mb-0.5">Other Description</p>
                        <AdvFacetList
                          items={cpuOtherDescriptions}
                          checked={filters.cpuOtherDescriptions}
                          getId={(v) => `cpu-other-${v}`}
                          getLabel={(v) => v}
                          getCount={(v) => countWhere(all, (n) => (n.processor?.other_description ?? "") === v)}
                          onToggle={(v) => onFiltersChange({ ...filters, cpuOtherDescriptions: toggleSet(filters.cpuOtherDescriptions, v) })}
                        />
                      </div>
                    )}
                  </>
                )}
              </GroupSection>
            )}

            {ramSizes.length > 0 && (
              <GroupSection label="Memory">
                <div>
                  <p className="text-xs text-grey-med mb-0.5">RAM Size</p>
                  <AdvFacetList
                    items={ramSizes.map(String)}
                    checked={new Set(Array.from(filters.ramSizes).map(String))}
                    getId={(v) => `ram-size-${v}`}
                    getLabel={(v) => `${v} GiB`}
                    getCount={(v) => countWhere(all, (n) => ramSizeGib(n) === Number(v))}
                    onToggle={(v) => onFiltersChange({ ...filters, ramSizes: toggleNumSet(filters.ramSizes, Number(v)) })}
                  />
                </div>
              </GroupSection>
            )}

            {(gpuCounts.length > 0 || gpuVendors.length > 0) && (
              <GroupSection label="GPU">
                {gpuCounts.length > 0 && (
                  <div className="mb-2">
                    <p className="text-xs text-grey-med mb-0.5">GPU Count</p>
                    {gpuCounts.map((c) => (
                      <FacetCheckbox
                        key={c}
                        id={`gpu-count-${c}`}
                        label={String(c)}
                        count={countWhere(all, (n) => (n.gpu?.gpu_count ?? 0) === c)}
                        checked={filters.gpuCounts.has(c)}
                        onCheckedChange={() => onFiltersChange({ ...filters, gpuCounts: toggleNumSet(filters.gpuCounts, c) })}
                      />
                    ))}
                  </div>
                )}

                {gpuVendors.length > 0 && (
                  <div className="mb-2">
                    <p className="text-xs text-grey-med mb-0.5">GPU Vendor</p>
                    <AdvFacetList
                      items={gpuVendors}
                      checked={filters.gpuVendors}
                      getId={(v) => `gpu-vendor-${v}`}
                      getLabel={(v) => v}
                      getCount={(v) => countWhere(all, (n) => gpuDevices(n.gpu).some((d) => d.vendor === v))}
                      onToggle={(v) => onFiltersChange({ ...filters, gpuVendors: toggleSet(filters.gpuVendors, v) })}
                    />
                  </div>
                )}

                {gpuMemories.length > 0 && (
                  <div>
                    <p className="text-xs text-grey-med mb-0.5">GPU Memory</p>
                    <AdvFacetList
                      items={gpuMemories.map(String)}
                      checked={new Set(Array.from(filters.gpuMemories).map(String))}
                      getId={(v) => `gpu-memory-${v}`}
                      getLabel={(v) => formatBytes(Number(v))}
                      getCount={(v) => countWhere(all, (n) => allGpuMemoriesIn(n, new Set([Number(v)])))}
                      onToggle={(v) => onFiltersChange({ ...filters, gpuMemories: toggleNumSet(filters.gpuMemories, Number(v)) })}
                    />
                  </div>
                )}
              </GroupSection>
            )}

            {(fpgaBoardModels.length > 0 || fpgaBoardVendors.length > 0) && (
              <GroupSection label="FPGA">
                {fpgaBoardModels.length > 0 && (
                  <div className="mb-2">
                    <p className="text-xs text-grey-med mb-0.5">Board Model</p>
                    <AdvFacetList
                      items={fpgaBoardModels}
                      checked={filters.fpgaBoardModels}
                      getId={(v) => `fpga-board-model-${v}`}
                      getLabel={(v) => v}
                      getCount={(v) => countWhere(all, (n) => (n.fpga?.board_model ?? "") === v)}
                      onToggle={(v) => onFiltersChange({ ...filters, fpgaBoardModels: toggleSet(filters.fpgaBoardModels, v) })}
                    />
                  </div>
                )}

                {fpgaBoardVendors.length > 0 && (
                  <div>
                    <p className="text-xs text-grey-med mb-0.5">Board Vendor</p>
                    <AdvFacetList
                      items={fpgaBoardVendors}
                      checked={filters.fpgaBoardVendors}
                      getId={(v) => `fpga-board-vendor-${v}`}
                      getLabel={(v) => v}
                      getCount={(v) => countWhere(all, (n) => (n.fpga?.board_vendor ?? "") === v)}
                      onToggle={(v) => onFiltersChange({ ...filters, fpgaBoardVendors: toggleSet(filters.fpgaBoardVendors, v) })}
                    />
                  </div>
                )}
              </GroupSection>
            )}

            {racks.length > 0 && (
              <GroupSection label="Placement">
                <div>
                  <p className="text-xs text-grey-med mb-0.5">Rack</p>
                  <AdvFacetList
                    items={racks}
                    checked={filters.racks}
                    getId={(v) => `rack-${v}`}
                    getLabel={(v) => v}
                    getCount={(v) => countWhere(all, (n) => String(n.placement?.rack ?? "") === v)}
                    onToggle={(v) => onFiltersChange({ ...filters, racks: toggleSet(filters.racks, v) })}
                  />
                </div>
              </GroupSection>
            )}

            {(netModels.length > 0 || netVendors.length > 0) && (
              <GroupSection label="Network">
                {netModels.length > 0 && (
                  <div className="mb-2">
                    <p className="text-xs text-grey-med mb-0.5">Adapter Model</p>
                    <AdvFacetList
                      items={netModels as string[]}
                      checked={filters.netModels}
                      getId={(v) => `net-model-${v}`}
                      getLabel={(v) => v}
                      getCount={(v) => countWhere(all, (n) => (n.network_adapters ?? []).some((a) => a.model === v))}
                      onToggle={(v) => onFiltersChange({ ...filters, netModels: toggleSet(filters.netModels, v) })}
                    />
                  </div>
                )}

                {netVendors.length > 0 && (
                  <div className="mb-2">
                    <p className="text-xs text-grey-med mb-0.5">Adapter Vendor</p>
                    <AdvFacetList
                      items={netVendors as string[]}
                      checked={filters.netVendors}
                      getId={(v) => `net-vendor-${v}`}
                      getLabel={(v) => v}
                      getCount={(v) => countWhere(all, (n) => (n.network_adapters ?? []).some((a) => a.vendor === v))}
                      onToggle={(v) => onFiltersChange({ ...filters, netVendors: toggleSet(filters.netVendors, v) })}
                    />
                  </div>
                )}

                {activeDeviceCounts.length > 0 && (
                  <div className="mb-2">
                    <p className="text-xs text-grey-med mb-0.5"># Active Devices</p>
                    {activeDeviceCounts.map((c) => (
                      <FacetCheckbox
                        key={c}
                        id={`net-active-${c}`}
                        label={String(c)}
                        count={countWhere(all, (n) => activeDeviceCount(n) === c)}
                        checked={filters.activeDeviceCounts.has(c)}
                        onCheckedChange={() => onFiltersChange({ ...filters, activeDeviceCounts: toggleNumSet(filters.activeDeviceCounts, c) })}
                      />
                    ))}
                  </div>
                )}

                {netNames.length > 0 && (
                  <div>
                    <p className="text-xs text-grey-med mb-0.5">Name</p>
                    <AdvFacetList
                      items={netNames as string[]}
                      checked={filters.netNames}
                      getId={(v) => `net-name-${v}`}
                      getLabel={(v) => v}
                      getCount={(v) => countWhere(all, (n) => (n.network_adapters ?? []).some((a) => a.device === v))}
                      onToggle={(v) => onFiltersChange({ ...filters, netNames: toggleSet(filters.netNames, v) })}
                    />
                  </div>
                )}
              </GroupSection>
            )}

            {(storageModels.length > 0 || storageVendors.length > 0 || nvmeCount > 0 || ssdCount > 0) && (
              <GroupSection label="Storage">
                <div className="mb-2">
                  <p className="text-xs text-grey-med mb-0.5">Total Storage</p>
                  {STORAGE_TOTAL_TIERS.map((tier) => (
                    <FacetCheckbox
                      key={tier.label}
                      id={`storage-total-${tier.label}`}
                      label={tier.label}
                      count={countWhere(all, (n) => inStorageTier(n, tier))}
                      checked={filters.storageTotals.has(tier.label)}
                      onCheckedChange={() => onFiltersChange({ ...filters, storageTotals: toggleSet(filters.storageTotals, tier.label) })}
                    />
                  ))}
                </div>

                {storageModels.length > 0 && (
                  <div className="mb-2">
                    <p className="text-xs text-grey-med mb-0.5">Model</p>
                    <AdvFacetList
                      items={storageModels as string[]}
                      checked={filters.storageModels}
                      getId={(v) => `storage-model-${v}`}
                      getLabel={(v) => v}
                      getCount={(v) => countWhere(all, (n) => (n.storage_devices ?? []).some((d) => d.model === v))}
                      onToggle={(v) => onFiltersChange({ ...filters, storageModels: toggleSet(filters.storageModels, v) })}
                    />
                  </div>
                )}

                {storageVendors.length > 0 && (
                  <div className="mb-2">
                    <p className="text-xs text-grey-med mb-0.5">Vendor</p>
                    <AdvFacetList
                      items={storageVendors as string[]}
                      checked={filters.storageVendors}
                      getId={(v) => `storage-vendor-${v}`}
                      getLabel={(v) => v}
                      getCount={(v) => countWhere(all, (n) => (n.storage_devices ?? []).some((d) => d.vendor === v))}
                      onToggle={(v) => onFiltersChange({ ...filters, storageVendors: toggleSet(filters.storageVendors, v) })}
                    />
                  </div>
                )}

                {nvmeCount > 0 && (
                  <FacetCheckbox
                    id="nvme-only"
                    label="NVMe only"
                    count={nvmeCount}
                    checked={filters.nvmeOnly}
                    onCheckedChange={(v) => onFiltersChange({ ...filters, nvmeOnly: !!v })}
                  />
                )}

                {ssdCount > 0 && (
                  <FacetCheckbox
                    id="ssd-only"
                    label="SSD only"
                    count={ssdCount}
                    checked={filters.ssdOnly}
                    onCheckedChange={(v) => onFiltersChange({ ...filters, ssdOnly: !!v })}
                  />
                )}

                {storageSerials.length > 0 && (
                  <div className="mb-2">
                    <p className="text-xs text-grey-med mb-0.5">Serial</p>
                    <AdvFacetList
                      items={storageSerials as string[]}
                      checked={filters.storageSerials}
                      getId={(v) => `storage-serial-${v}`}
                      getLabel={(v) => v}
                      getCount={(v) => countWhere(all, (n) => (n.storage_devices ?? []).some((d) => d.serial === v))}
                      onToggle={(v) => onFiltersChange({ ...filters, storageSerials: toggleSet(filters.storageSerials, v) })}
                    />
                  </div>
                )}

                {storageWwns.length > 0 && (
                  <div>
                    <p className="text-xs text-grey-med mb-0.5">WWN</p>
                    <AdvFacetList
                      items={storageWwns as string[]}
                      checked={filters.storageWwns}
                      getId={(v) => `storage-wwn-${v}`}
                      getLabel={(v) => v}
                      getCount={(v) => countWhere(all, (n) => (n.storage_devices ?? []).some((d) => d.wwn === v))}
                      onToggle={(v) => onFiltersChange({ ...filters, storageWwns: toggleSet(filters.storageWwns, v) })}
                    />
                  </div>
                )}
              </GroupSection>
            )}

            <GroupSection label="RDMA">
              <FacetCheckbox
                id="rdma-gpudirect"
                label="GPUDirect"
                count={countWhere(all, hasGpuDirect)}
                checked={filters.gpudirect}
                onCheckedChange={(v) => onFiltersChange({ ...filters, gpudirect: !!v })}
              />
              <FacetCheckbox
                id="rdma-nvmeof"
                label="NVMe-oF"
                count={countWhere(all, hasNvmeOf)}
                checked={filters.nvmeof}
                onCheckedChange={(v) => onFiltersChange({ ...filters, nvmeof: !!v })}
              />
            </GroupSection>
          </div>
        )}
      </div>
      </>
      )}

      {showVmFilters && (
      <>

        <Section title="GPU" action={isFiltered ? (
          <button
            onClick={() => onFlavorFiltersChange(DEFAULT_FLAVOR_FILTERS)}
            className="text-xs text-link hover:text-link-hover transition-colors"
          >
            Reset all
          </button>
        ) : undefined}>
          <FacetCheckbox
            id="flavor-gpu"
            label="Has GPU"
            count={applyFlavorFilters(flavors, { ...flavorFilters, hasGpu: false }).filter((f) => f.gpu.gpu).length}
            checked={flavorFilters.hasGpu}
            onCheckedChange={(v) => onFlavorFiltersChange({ ...flavorFilters, hasGpu: !!v })}
          />
        </Section>

        <Section title="vCPUs">
          <label className="flex items-center gap-2 py-0.5 cursor-pointer text-sm text-grey-dark hover:text-link">
            <input
              type="radio"
              name="flavor-min-vcpu"
              checked={flavorFilters.minVcpus === null}
              onChange={() => onFlavorFiltersChange({ ...flavorFilters, minVcpus: null })}
              className="accent-purple-600"
            />
            Any
          </label>
          {VCPU_TIERS.map(({ label, vcpus }) => {
            const count = applyFlavorFilters(flavors, { ...flavorFilters, minVcpus: null }).filter((f) => f.vcpus >= vcpus).length;
            return (
              <label
                key={vcpus}
                className={`flex items-center justify-between gap-2 py-0.5 cursor-pointer text-sm ${count === 0 ? "text-grey-med" : "text-grey-dark hover:text-link"}`}
              >
                <span className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="flavor-min-vcpu"
                    checked={flavorFilters.minVcpus === vcpus}
                    onChange={() => count > 0 && onFlavorFiltersChange({ ...flavorFilters, minVcpus: vcpus })}
                    disabled={count === 0}
                    className="accent-purple-600"
                  />
                  {label}
                </span>
                <span className="text-xs tabular-nums text-grey">({count})</span>
              </label>
            );
          })}
        </Section>

        <Section title="Minimum RAM">
          <label className="flex items-center gap-2 py-0.5 cursor-pointer text-sm text-grey-dark hover:text-link">
            <input
              type="radio"
              name="flavor-min-ram"
              checked={flavorFilters.minRamBytes === null}
              onChange={() => onFlavorFiltersChange({ ...flavorFilters, minRamBytes: null })}
              className="accent-purple-600"
            />
            Any
          </label>
          {RAM_FLAVOR_TIERS.map(({ label, bytes }) => {
            const count = applyFlavorFilters(flavors, { ...flavorFilters, minRamBytes: null }).filter((f) => f.ram_size >= bytes).length;
            return (
              <label
                key={bytes}
                className={`flex items-center justify-between gap-2 py-0.5 cursor-pointer text-sm ${count === 0 ? "text-grey-med" : "text-grey-dark hover:text-link"}`}
              >
                <span className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="flavor-min-ram"
                    checked={flavorFilters.minRamBytes === bytes}
                    onChange={() => count > 0 && onFlavorFiltersChange({ ...flavorFilters, minRamBytes: bytes })}
                    disabled={count === 0}
                    className="accent-purple-600"
                  />
                  {label}
                </span>
                <span className="text-xs tabular-nums text-grey">({count})</span>
              </label>
            );
          })}
        </Section>

        <Section title="Minimum Disk">
          <label className="flex items-center gap-2 py-0.5 cursor-pointer text-sm text-grey-dark hover:text-link">
            <input
              type="radio"
              name="flavor-min-disk"
              checked={flavorFilters.minDiskBytes === null}
              onChange={() => onFlavorFiltersChange({ ...flavorFilters, minDiskBytes: null })}
              className="accent-purple-600"
            />
            Any
          </label>
          {DISK_FLAVOR_TIERS.map(({ label, bytes }) => {
            const count = applyFlavorFilters(flavors, { ...flavorFilters, minDiskBytes: null }).filter((f) => f.disk_size >= bytes).length;
            return (
              <label
                key={bytes}
                className={`flex items-center justify-between gap-2 py-0.5 cursor-pointer text-sm ${count === 0 ? "text-grey-med" : "text-grey-dark hover:text-link"}`}
              >
                <span className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="flavor-min-disk"
                    checked={flavorFilters.minDiskBytes === bytes}
                    onChange={() => count > 0 && onFlavorFiltersChange({ ...flavorFilters, minDiskBytes: bytes })}
                    disabled={count === 0}
                    className="accent-purple-600"
                  />
                  {label}
                </span>
                <span className="text-xs tabular-nums text-grey">({count})</span>
              </label>
            );
          })}
        </Section>

        <Section title="Max Cost">
          <label className="flex items-center gap-2 py-0.5 cursor-pointer text-sm text-grey-dark hover:text-link">
            <input
              type="radio"
              name="flavor-max-cost"
              checked={flavorFilters.maxSuPerHour === null}
              onChange={() => onFlavorFiltersChange({ ...flavorFilters, maxSuPerHour: null })}
              className="accent-purple-600"
            />
            Any
          </label>
          {COST_TIERS.map(({ label, su }) => {
            const count = applyFlavorFilters(flavors, { ...flavorFilters, maxSuPerHour: null }).filter((f) => typeof f.su_cost_per_hour === "number" && f.su_cost_per_hour <= su).length;
            return (
              <label
                key={su}
                className={`flex items-center justify-between gap-2 py-0.5 cursor-pointer text-sm ${count === 0 ? "text-grey-med" : "text-grey-dark hover:text-link"}`}
              >
                <span className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="flavor-max-cost"
                    checked={flavorFilters.maxSuPerHour === su}
                    onChange={() => count > 0 && onFlavorFiltersChange({ ...flavorFilters, maxSuPerHour: su })}
                    disabled={count === 0}
                    className="accent-purple-600"
                  />
                  {label}
                </span>
                <span className="text-xs tabular-nums text-grey">({count})</span>
              </label>
            );
          })}
        </Section>
      </>
      )}
      </div>
    </aside>
  );
}
