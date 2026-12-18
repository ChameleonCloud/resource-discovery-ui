import { describe, it, expect } from "vitest";
import { DEFAULT_FILTERS } from "../../src/lib/filters";
import type { FilterState } from "../../src/lib/filters";
import { DEFAULT_FLAVOR_FILTERS } from "../../src/lib/flavorFilters";
import { readFilters, writeFilters, readFlavorFilters, writeFlavorFilters, writeSet, writeValue, formatLocalHour, parseLocalHour } from "../../src/lib/urlState";

function roundTrip(filters: FilterState): FilterState {
  const p = new URLSearchParams();
  writeFilters(p, filters);
  return readFilters(new URLSearchParams(p.toString()));
}

describe("filter URL encoding", () => {
  it("writes nothing for the default filters", () => {
    const p = new URLSearchParams();
    writeFilters(p, DEFAULT_FILTERS);
    writeFlavorFilters(p, DEFAULT_FLAVOR_FILTERS);
    expect(p.toString()).toBe("");
  });

  it("round-trips sets, numbers, booleans and enums", () => {
    const filters: FilterState = {
      ...DEFAULT_FILTERS,
      hasGpu: true,
      gpuModels: new Set(["A100", "Quadro RTX 6000, rev 2"]),
      cudaVersions: new Set([11, 12]),
      minRam: 256 * 1024 ** 3,
      infiniband: true,
      arch: "x86_64",
      availabilityWindow: "custom",
      customStart: "2026-12-20T09:00",
      customDuration: "24",
      duration: "72",
    };
    expect(roundTrip(filters)).toEqual(filters);
  });

  it("keeps an explicit 'no GPU' apart from 'any'", () => {
    expect(roundTrip({ ...DEFAULT_FILTERS, hasGpu: false }).hasGpu).toBe(false);
    expect(roundTrip(DEFAULT_FILTERS).hasGpu).toBeNull();
  });

  it("ignores malformed values", () => {
    const f = readFilters(new URLSearchParams("availabilityWindow=soon&minRam=lots&cudaVersions=x&cudaVersions=12&infiniband=maybe"));
    expect(f.availabilityWindow).toBe("any");
    expect(f.minRam).toBeNull();
    expect(f.cudaVersions).toEqual(new Set([12]));
    expect(f.infiniband).toBe(false);
  });

  it("keeps VM flavor filters apart from bare-metal ones", () => {
    const p = new URLSearchParams();
    writeFlavorFilters(p, { ...DEFAULT_FLAVOR_FILTERS, hasGpu: true, minVcpus: 8 });
    expect(p.get("vm.hasGpu")).toBe("1");
    expect(readFilters(p).hasGpu).toBeNull();
    expect(readFlavorFilters(p)).toEqual({ ...DEFAULT_FLAVOR_FILTERS, hasGpu: true, minVcpus: 8 });
  });
});

describe("writeSet / writeValue", () => {
  it("writes an empty set as a lone empty value and undefined as nothing", () => {
    const p = new URLSearchParams("sites=uc");
    writeSet(p, "sites", new Set());
    expect(p.toString()).toBe("sites=");
    writeSet(p, "sites", undefined);
    expect(p.has("sites")).toBe(false);
  });

  it("drops a value equal to its fallback", () => {
    const p = new URLSearchParams("sort=ram-asc");
    writeValue(p, "sort", "default", "default");
    expect(p.has("sort")).toBe(false);
  });
});

describe("local hour encoding", () => {
  it("round-trips a local hour", () => {
    const d = new Date(2026, 11, 20, 8);
    expect(formatLocalHour(d)).toBe("2026-12-20T08");
    expect(parseLocalHour("2026-12-20T08:00")).toEqual(d);
    expect(parseLocalHour("2026-12-20T08")).toEqual(d);
  });

  it("rejects malformed or out-of-range values", () => {
    for (const s of [null, "", "tomorrow", "2026-13-01T00:00", "2026-12-20T25:00", "2026-12-20T08:30"]) {
      expect(parseLocalHour(s)).toBeNull();
    }
  });
});
