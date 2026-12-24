import type { FilterState } from "./filters";
import { DEFAULT_FILTERS } from "./filters";
import type { FlavorFilterState } from "./flavorFilters";
import { DEFAULT_FLAVOR_FILTERS } from "./flavorFilters";

/**
 * Discovery page state kept in the URL query string so any view can be bookmarked.
 * Values equal to their defaults are left out, keeping URLs short.
 */

export type DiscoveryView = "bare-metal" | "vms";
export type CardView = "individual" | "type";
export type SortKey = "default" | "ram-asc" | "ram-desc" | "alphabetical";
export type AvailTab = "now" | "timeline";
export type DetailTab = "info" | "reserve";

export const PARAM = {
  query: "q",
  view: "view",
  vmSite: "vmSite",
  cardView: "group",
  sort: "sort",
  availTab: "avail",
  detailTab: "tab",
  sidebar: "sidebar",
  cards: "cards",
  sites: "sites",
  nodeTypes: "types",
  calView: "cal",
  calStart: "calStart",
  calEnd: "calEnd",
  flavorCalDays: "vm.calDays",
  flavorCalStart: "vm.calStart",
  flavorCalEnd: "vm.calEnd",
  flavorCalFlavor: "vm.calFlavor",
} as const;

/** Prefix for VM flavor filter params, which would otherwise collide with bare-metal ones (e.g. hasGpu). */
const FLAVOR_PREFIX = "vm.";

interface Codec<T> {
  read(values: string[]): T | undefined;
  write(value: T): string[];
}

const strSet: Codec<Set<string>> = {
  read: (v) => new Set(v.filter(Boolean)),
  write: (s) => [...s],
};

const numSet: Codec<Set<number>> = {
  read: (v) => new Set(v.filter(Boolean).map(Number).filter(Number.isFinite)),
  write: (s) => [...s].map(String),
};

const bool: Codec<boolean> = {
  read: (v) => (v[0] === "1" || v[0] === "true" ? true : v[0] === "0" || v[0] === "false" ? false : undefined),
  write: (b) => [b ? "1" : "0"],
};

const nullableBool: Codec<boolean | null> = bool;

const nullableNum: Codec<number | null> = {
  read: (v) => {
    const n = Number(v[0]);
    return v[0] !== "" && Number.isFinite(n) ? n : undefined;
  },
  write: (n) => (n === null ? [] : [String(n)]),
};

const str: Codec<string> = {
  read: (v) => v[0],
  write: (s) => [s],
};

const nullableStr: Codec<string | null> = {
  read: (v) => v[0] || undefined,
  write: (s) => (s === null ? [] : [s]),
};

function oneOf<T extends string>(...options: T[]): Codec<T> {
  return {
    read: (v) => options.find((o) => o === v[0]),
    write: (s) => [s],
  };
}

type Codecs<S> = { [K in keyof S]: Codec<S[K]> };

/** One entry per filter field, so adding a filter without a URL encoding fails to type-check. */
const FILTER_CODECS: Codecs<FilterState> = {
  hasGpu: nullableBool,
  gpuModels: strSet,
  minGpuMemory: nullableNum,
  cudaVersions: numSet,
  arch: nullableStr,
  minRam: nullableNum,
  infiniband: bool,
  availabilityWindow: oneOf("any", "now", "7d", "custom"),
  customStart: str,
  customDuration: str,
  duration: oneOf("any", "6", "24", "72", "168"),
  cpuModels: strSet,
  cpuVendors: strSet,
  cpuCounts: numSet,
  threadCounts: numSet,
  cpuClockSpeeds: numSet,
  cpuCacheL1: numSet,
  cpuCacheL1d: numSet,
  cpuCacheL1i: numSet,
  cpuCacheL2: numSet,
  cpuCacheL3: numSet,
  cpuVersions: strSet,
  cpuOtherDescriptions: strSet,
  ramSizes: numSet,
  gpuCounts: numSet,
  gpuVendors: strSet,
  gpuMemories: numSet,
  fpgaBoardModels: strSet,
  fpgaBoardVendors: strSet,
  netModels: strSet,
  netVendors: strSet,
  netNames: strSet,
  activeDeviceCounts: numSet,
  storageTotals: strSet,
  storageModels: strSet,
  storageVendors: strSet,
  storageSerials: strSet,
  storageWwns: strSet,
  nvmeOnly: bool,
  ssdOnly: bool,
  racks: strSet,
  gpudirect: bool,
  nvmeof: bool,
};

const FLAVOR_FILTER_CODECS: Codecs<FlavorFilterState> = {
  hasGpu: bool,
  minVcpus: nullableNum,
  minRamBytes: nullableNum,
  minDiskBytes: nullableNum,
  maxSuPerHour: nullableNum,
};

function isDefault(value: unknown, def: unknown): boolean {
  if (value instanceof Set && def instanceof Set) return value.size === 0 && def.size === 0;
  return value === def;
}

function readState<S extends object>(params: URLSearchParams, defaults: S, codecs: Codecs<S>, prefix: string): S {
  const out = { ...defaults };
  for (const key of Object.keys(codecs) as (keyof S & string)[]) {
    const name = prefix + key;
    if (!params.has(name)) continue;
    const value = codecs[key].read(params.getAll(name));
    if (value !== undefined) out[key] = value;
  }
  return out;
}

function writeState<S extends object>(params: URLSearchParams, state: S, defaults: S, codecs: Codecs<S>, prefix: string) {
  for (const key of Object.keys(codecs) as (keyof S & string)[]) {
    const name = prefix + key;
    params.delete(name);
    if (isDefault(state[key], defaults[key])) continue;
    for (const v of codecs[key].write(state[key])) params.append(name, v);
  }
}

export function readFilters(params: URLSearchParams): FilterState {
  return readState(params, DEFAULT_FILTERS, FILTER_CODECS, "");
}

export function writeFilters(params: URLSearchParams, filters: FilterState) {
  writeState(params, filters, DEFAULT_FILTERS, FILTER_CODECS, "");
}

export function readFlavorFilters(params: URLSearchParams): FlavorFilterState {
  return readState(params, DEFAULT_FLAVOR_FILTERS, FLAVOR_FILTER_CODECS, FLAVOR_PREFIX);
}

export function writeFlavorFilters(params: URLSearchParams, filters: FlavorFilterState) {
  writeState(params, filters, DEFAULT_FLAVOR_FILTERS, FLAVOR_FILTER_CODECS, FLAVOR_PREFIX);
}

/**
 * Writes a set as a repeated param. `undefined` removes it (meaning "use the default");
 * an empty set writes a lone `name=` so "none selected" survives a reload.
 */
export function writeSet(params: URLSearchParams, name: string, value: Set<string> | undefined) {
  params.delete(name);
  if (value === undefined) return;
  if (value.size === 0) params.set(name, "");
  for (const v of [...value].sort()) params.append(name, v);
}

export function readEnum<T extends string>(params: URLSearchParams, name: string, options: readonly T[], fallback: T): T {
  const v = params.get(name);
  return options.find((o) => o === v) ?? fallback;
}

/** Sets a single-valued param, removing it when empty or equal to `fallback`. */
export function writeValue(params: URLSearchParams, name: string, value: string | null | undefined, fallback = "") {
  if (value === null || value === undefined || value === fallback) params.delete(name);
  else params.set(name, value);
}

const LOCAL_HOUR = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})(?::00)?$/;

/**
 * A date as a local-time hour, e.g. `2026-12-17T08`, matching what the calendar's inputs show.
 * No minutes, so the URL stays free of an encoded colon; `T08:00` is still accepted when read.
 */
export function formatLocalHour(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}`;
}

export function parseLocalHour(s: string | null): Date | null {
  const m = s ? LOCAL_HOUR.exec(s) : null;
  if (!m) return null;
  const [y, mo, d, h] = m.slice(1).map(Number);
  const date = new Date(y, mo - 1, d, h);
  // Reject rollovers such as month 13 or hour 25.
  return date.getMonth() === mo - 1 && date.getDate() === d && date.getHours() === h ? date : null;
}
