import { useEffect, useMemo, useState, type MouseEvent } from "react";
import { useQueries } from "@tanstack/react-query";
import type { SearchNodeItem, Reservation } from "../api/types";
import { fetchNodeAvailability } from "../api/client";
import { toDateInput, truncateToHour } from "../lib/dateUtils";
import { RESERVATION_PALETTE, assignReservationColors, reservationKey } from "../lib/reservationColors";
import { compareNodeNames } from "../lib/nodeSort";
import { nodeWarnings } from "../lib/nodeWarnings";

const DAY_MS = 86400000;
const HOUR_MS = 3600000;
const LABEL_W = 200;

export type ViewMode = "month" | "week" | "day";

// Each view is a sliding window, not the calendar week or month: week and month
// show whole days starting today, and day shows the next 24 hours.
const VIEW_DAYS: Record<ViewMode, number> = { month: 30, week: 7, day: 1 };

interface ViewConfig {
  columns: number;
  unit: "day" | "hour";
}

function startOfDay(d: Date): Date {
  const r = new Date(d);
  r.setHours(0, 0, 0, 0);
  return r;
}

function addDays(d: Date, n: number): Date {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r;
}

// Where a view's window starts when it's shown for the day containing `anchor`.
// Week and month start at midnight. Day starts at the current hour when the
// anchor is today, so "now" stays at the left edge instead of mid-track.
function windowStart(anchor: Date, mode: ViewMode): Date {
  const day = startOfDay(anchor);
  if (mode !== "day") return day;
  const nowHour = truncateToHour();
  return day.getTime() === startOfDay(nowHour).getTime() ? nowHour : anchor;
}

export interface CalendarWindow {
  mode: ViewMode;
  start: Date;
  end: Date;
}

/** The window a view shows by default: the one "Today" returns to. */
export function defaultCalendarWindow(mode: ViewMode): CalendarWindow {
  const start = windowStart(new Date(), mode);
  return { mode, start, end: addDays(start, VIEW_DAYS[mode]) };
}

export function isDefaultCalendarWindow(w: CalendarWindow): boolean {
  const d = defaultCalendarWindow(w.mode);
  return d.start.getTime() === w.start.getTime() && d.end.getTime() === w.end.getTime();
}

interface DaySegment {
  day: Date;
  from: number;
  to: number;
}

// Splits [start, end) at local midnights so day labels line up with real days
// even when the window starts partway through one.
function daySegments(start: Date, end: Date): DaySegment[] {
  const segments: DaySegment[] = [];
  for (let day = startOfDay(start); day < end; day = addDays(day, 1)) {
    const from = Math.max(day.getTime(), start.getTime());
    const to = Math.min(addDays(day, 1).getTime(), end.getTime());
    if (to > from) segments.push({ day, from, to });
  }
  return segments;
}

function GridLines({ columns, colWidth }: { columns: number; colWidth: number }) {
  return (
    <>
      {Array.from({ length: columns }, (_, i) => (
        <div key={i} className="absolute top-0 bottom-0 border-l border-white" style={{ left: i * colWidth }} />
      ))}
    </>
  );
}

interface Bar {
  left: number;
  width: number;
  start: Date;
  end: Date;
  color: string;
}

// Wide bars give up a pixel on each side so back-to-back reservations show a gap.
function barStyle(b: Bar) {
  const box = b.width >= 6 ? { left: b.left + 1, width: b.width - 2 } : { left: b.left, width: Math.max(b.width, 2) };
  return { ...box, backgroundColor: b.color };
}

// Keeps the blue now-line visible where it crosses a blue bar.
const NOW_LINE_HALO = "0 0 0 1px rgba(255, 255, 255, 0.85)";

interface Props {
  nodes: SearchNodeItem[];
  siteMap: Map<string, { name: string }>;
  groupBy: "type" | "individual";
  onNodeClick?: (node: SearchNodeItem) => void;
  staleSiteIds?: Set<string>;
  /** Controlled view and date range; falls back to internal state when omitted. */
  window?: CalendarWindow;
  onWindowChange?: (w: CalendarWindow) => void;
  expanded?: boolean;
}

export function ReservationCalendar({ nodes, siteMap, groupBy, onNodeClick, staleSiteIds, window: controlledWindow, onWindowChange, expanded = false }: Props) {
  const [ownWindow, setOwnWindow] = useState<CalendarWindow>(() => defaultCalendarWindow("week"));
  const { mode: viewMode, start: startDate, end: endDate } = controlledWindow ?? ownWindow;
  const setWindow = onWindowChange ?? setOwnWindow;
  const [tooltip, setTooltip] = useState<string | null>(null);
  const [tooltipPos, setTooltipPos] = useState({ x: 0, y: 0 });
  // State, not a ref: the container only mounts once there are nodes, which may be after
  // the first render (e.g. a bookmarked calendar URL), so the observer must follow it.
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(800);

  useEffect(() => {
    if (!container) return;
    const obs = new ResizeObserver(([entry]) => setContainerWidth(entry.contentRect.width));
    obs.observe(container);
    return () => obs.disconnect();
  }, [container]);

  const rangeMs = Math.max(endDate.getTime() - startDate.getTime(), HOUR_MS);

  const config: ViewConfig = useMemo(() => {
    if (viewMode !== "day") {
      return { columns: Math.max(1, Math.round(rangeMs / DAY_MS)), unit: "day" };
    }
    return { columns: Math.max(1, Math.round(rangeMs / HOUR_MS)), unit: "hour" };
  }, [viewMode, rangeMs]);

  const trackWidth = Math.max(containerWidth - LABEL_W, config.columns);
  const colWidth = trackWidth / config.columns;

  // Switching views stays on the same day rather than jumping to the start of a
  // calendar week or month.
  function changeViewMode(mode: ViewMode) {
    const start = windowStart(startDate, mode);
    setWindow({ mode, start, end: addDays(start, VIEW_DAYS[mode]) });
  }

  function shiftDates(dir: 1 | -1) {
    const days = dir * VIEW_DAYS[viewMode];
    setWindow({ mode: viewMode, start: addDays(startDate, days), end: addDays(endDate, days) });
  }

  function goToToday() {
    setWindow(defaultCalendarWindow(viewMode));
  }

  function handleStartChange(dateStr: string) {
    if (!dateStr) return;
    const [y, mo, d] = dateStr.split("-").map(Number);
    const next = new Date(startDate);
    next.setFullYear(y, mo - 1, d);
    setWindow({ mode: viewMode, start: next, end: endDate });
  }

  function handleEndChange(dateStr: string) {
    if (!dateStr) return;
    const [y, mo, d] = dateStr.split("-").map(Number);
    const next = new Date(endDate);
    next.setFullYear(y, mo - 1, d);
    setWindow({ mode: viewMode, start: startDate, end: next });
  }

  function handleStartHourChange(hourStr: string) {
    const h = parseInt(hourStr, 10);
    if (isNaN(h)) return;
    const next = new Date(startDate);
    next.setHours(Math.min(Math.max(0, h), 23), 0, 0, 0);
    setWindow({ mode: viewMode, start: next, end: endDate });
  }

  function handleEndHourChange(hourStr: string) {
    const h = parseInt(hourStr, 10);
    if (isNaN(h)) return;
    const next = new Date(endDate);
    next.setHours(Math.min(Math.max(0, h), 23), 0, 0, 0);
    setWindow({ mode: viewMode, start: startDate, end: next });
  }

  const queries = useQueries({
    queries: nodes.map((n) => ({
      queryKey: ["availability", n.site_id, n.cluster_id, n.uid],
      queryFn: () => fetchNodeAvailability(n.site_id, n.cluster_id, n.uid),
      retry: false,
      staleTime: 2 * 60 * 1000,
    })),
  });

  const loadedCount = queries.filter((q) => !q.isLoading).length;
  const pendingCount = nodes.length - loadedCount;

  const nodeReservations = useMemo(() => {
    const map = new Map<string, Reservation[]>();
    nodes.forEach((n, i) => {
      if (queries[i]?.data) map.set(n.uid, queries[i].data!.reservations);
    });
    return map;
  }, [queries, nodes]);

  const groups = useMemo(() => {
    const map = new Map<string, SearchNodeItem[]>();
    for (const n of nodes) {
      const key = `${n.site_id}::${n.node_type}`;
      const arr = map.get(key);
      if (arr) arr.push(n);
      else map.set(key, [n]);
    }
    return Array.from(map.entries())
      .sort(([, a], [, b]) => a[0].node_type.localeCompare(b[0].node_type) || a[0].site_id.localeCompare(b[0].site_id))
      .map(([key, groupNodes]) => ({ key, groupNodes: groupNodes.sort(compareNodeNames) }));
  }, [nodes]);

  const now = new Date();
  const nowFrac = now >= startDate && now < endDate ? (now.getTime() - startDate.getTime()) / rangeMs : null;

  // Colored from every loaded reservation rather than just the visible window, so
  // colors don't reshuffle as the window moves.
  const reservationColors = useMemo(
    () =>
      assignReservationColors(
        groups.flatMap(({ groupNodes }) =>
          groupNodes.map((n) => ({ uid: n.uid, reservations: nodeReservations.get(n.uid) ?? [] })),
        ),
      ),
    [groups, nodeReservations],
  );

  function computeBars(uid: string): Bar[] {
    const reservations = nodeReservations.get(uid) ?? [];
    return reservations
      .map((r) => {
        const resStart = new Date(r.start).getTime();
        const resEnd = new Date(r.end).getTime();
        const clampedStart = Math.max(resStart, startDate.getTime());
        const clampedEnd = Math.min(resEnd, endDate.getTime());
        if (clampedEnd <= clampedStart) return null;
        const left = ((clampedStart - startDate.getTime()) / rangeMs) * trackWidth;
        const width = ((clampedEnd - clampedStart) / rangeMs) * trackWidth;
        const color = reservationColors.get(reservationKey(uid, r)) ?? RESERVATION_PALETTE[0];
        return { left, width, start: new Date(resStart), end: new Date(resEnd), color };
      })
      .filter((b): b is Bar => b !== null);
  }

  function warningTooltip(node: SearchNodeItem) {
    return {
      onMouseMove: (e: MouseEvent) => {
        setTooltipPos({ x: e.clientX, y: e.clientY });
        setTooltip([node.node_name || node.node_type, ...nodeWarnings(node)].join("\n"));
      },
      onMouseLeave: () => setTooltip(null),
    };
  }

  if (nodes.length === 0) {
    return <div className="text-sm text-grey-med px-1 py-4">No nodes match the current filters.</div>;
  }

  return (
    <div className="relative" ref={setContainer}>
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <div className="flex rounded border border-grey-light overflow-hidden text-xs flex-shrink-0">
          {(["month", "week", "day"] as const).map((mode) => (
            <button
              key={mode}
              onClick={() => changeViewMode(mode)}
              className={`px-3 py-1 capitalize transition-colors ${viewMode === mode ? "bg-brand-info text-white" : "bg-white text-grey hover:bg-grey-lighter"}`}
            >
              {mode}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => shiftDates(-1)}
            className="text-xs px-2 py-1 rounded border border-grey-light text-grey hover:border-brand-info hover:text-brand-info"
            aria-label="Previous"
          >
            ←
          </button>
          <button
            onClick={goToToday}
            className="text-xs px-2 py-1 rounded border border-grey-light text-grey hover:border-brand-info hover:text-brand-info"
          >
            Today
          </button>
          <button
            onClick={() => shiftDates(1)}
            className="text-xs px-2 py-1 rounded border border-grey-light text-grey hover:border-brand-info hover:text-brand-info"
            aria-label="Next"
          >
            →
          </button>
        </div>

        <div className="flex items-center gap-1 text-xs text-grey-dark">
          <span className="font-medium">Start</span>
          <input
            type="date"
            aria-label="Start date"
            value={toDateInput(startDate)}
            onChange={(e) => handleStartChange(e.target.value)}
            className="border border-grey-light rounded px-1 py-0.5 text-xs"
          />
          <input
            type="number"
            min={0}
            max={23}
            aria-label="Start hour"
            value={startDate.getHours()}
            onChange={(e) => handleStartHourChange(e.target.value)}
            className="border border-grey-light rounded px-1 py-0.5 text-xs w-12"
          />
          <span>:00</span>
        </div>

        <div className="flex items-center gap-1 text-xs text-grey-dark">
          <span className="font-medium">End</span>
          <input
            type="date"
            aria-label="End date"
            value={toDateInput(endDate)}
            onChange={(e) => handleEndChange(e.target.value)}
            className="border border-grey-light rounded px-1 py-0.5 text-xs"
          />
          <input
            type="number"
            min={0}
            max={23}
            aria-label="End hour"
            value={endDate.getHours()}
            onChange={(e) => handleEndHourChange(e.target.value)}
            className="border border-grey-light rounded px-1 py-0.5 text-xs w-12"
          />
          <span>:00</span>
        </div>

        {pendingCount > 0 && (
          <span className="text-xs text-grey-med ml-auto">
            Loading {pendingCount} / {nodes.length} nodes…
          </span>
        )}
      </div>

      {/* Time axis header */}
      <div className="flex mb-1 sticky top-0 bg-white z-10" style={{ paddingLeft: LABEL_W }}>
        {viewMode !== "day" &&
          daySegments(startDate, endDate).map(({ day, from, to }) => {
            const isToday = startOfDay(now).getTime() === day.getTime();
            // Leave a partial day at either edge unlabeled when it's too narrow to fit one.
            const showLabel = to - from >= DAY_MS / 2;
            return (
              <div
                key={day.getTime()}
                style={{ width: ((to - from) / rangeMs) * trackWidth, flexShrink: 0 }}
                className={`text-[9px] text-center overflow-hidden whitespace-nowrap ${viewMode === "week" ? "border-l border-grey-light" : ""} ${isToday ? "font-bold text-brand-info" : "text-grey-med"}`}
              >
                {showLabel &&
                  (viewMode === "month"
                    ? day.getDate()
                    : day.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }))}
              </div>
            );
          })}
        {viewMode === "day" &&
          Array.from({ length: config.columns }, (_, i) => {
            const d = new Date(startDate.getTime() + i * HOUR_MS);
            return (
              <div
                key={i}
                style={{ width: colWidth, flexShrink: 0 }}
                className="text-[9px] text-center text-grey-med overflow-hidden border-l border-grey-light"
              >
                {d.getHours()}:00
              </div>
            );
          })}
      </div>

      {groups.map(({ key, groupNodes }) => {
        const site = siteMap.get(groupNodes[0].site_id);
        const isStale = staleSiteIds?.has(groupNodes[0].site_id) ?? false;
        const groupLabel = (
          <div
            className="text-xs font-semibold text-grey uppercase tracking-wide bg-white border-t border-b border-grey-light px-1 py-1"
            style={{ width: LABEL_W + trackWidth }}
          >
            {groupNodes[0].node_type}
            <span className="font-normal text-grey-med ml-1">· {site?.name ?? groupNodes[0].site_id}</span>
            {groupBy === "type" && <span className="font-normal text-grey-med ml-1">({groupNodes.length})</span>}
            {isStale && <span className="font-normal text-grey-med ml-1 normal-case tracking-normal">· sync unknown</span>}
          </div>
        );

        if (groupBy === "type") {
          const subRowH = expanded ? 10 : 5;
          const trackHeight = Math.max(groupNodes.length * subRowH, 8);
          return (
            <div key={key} className={`mb-2 ${isStale ? "opacity-40" : ""}`}>
              {groupLabel}
              <div className="flex items-center" style={{ height: trackHeight + 4 }}>
                <div style={{ width: LABEL_W, flexShrink: 0 }} />
                <div className="relative" style={{ width: trackWidth, height: trackHeight, flexShrink: 0 }}>
                  <div className="absolute inset-0 bg-grey-lighter rounded" />
                  {groupNodes.map((node, idx) =>
                    nodeWarnings(node).length > 0 && (
                      <div
                        key={node.uid}
                        data-testid="node-warning"
                        className="absolute inset-x-0 bg-grey-med"
                        style={{ top: idx * subRowH, height: subRowH - 1 }}
                        {...warningTooltip(node)}
                      />
                    ),
                  )}
                  {viewMode === "day" && <GridLines columns={config.columns} colWidth={colWidth} />}
                  {groupNodes.map((node, idx) =>
                    computeBars(node.uid).map((b, i) => (
                      <div
                        key={`${node.uid}-${i}`}
                        data-testid="reservation-bar"
                        className="absolute rounded-sm cursor-default"
                        style={{ ...barStyle(b), top: idx * subRowH, height: subRowH - 1 }}
                        onMouseEnter={(e) => {
                          setTooltipPos({ x: e.clientX, y: e.clientY });
                          const fmt = (d: Date) =>
                            d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
                          setTooltip(`${node.node_name || node.node_type}: ${fmt(b.start)} → ${fmt(b.end)}`);
                        }}
                        onMouseMove={(e) => setTooltipPos({ x: e.clientX, y: e.clientY })}
                        onMouseLeave={() => setTooltip(null)}
                      />
                    )),
                  )}
                  {nowFrac !== null && (
                    <div data-testid="now-line" className="absolute top-0 bottom-0 w-px bg-brand-info" style={{ left: nowFrac * trackWidth, boxShadow: NOW_LINE_HALO }} />
                  )}
                </div>
              </div>
            </div>
          );
        }

        return (
          <div key={key} className={`mb-2 ${isStale ? "opacity-40" : ""}`}>
            {groupLabel}

            {groupNodes.map((node) => {
              const bars = computeBars(node.uid);
              return (
                <div key={node.uid} className="flex items-center" style={{ height: expanded ? 36 : 24 }}>
                  <div
                    style={{ width: LABEL_W, flexShrink: 0 }}
                    className="text-xs text-grey truncate pr-2 bg-white cursor-pointer hover:text-link"
                    title={node.node_name || node.uid}
                    onClick={() => onNodeClick?.(node)}
                  >
                    {node.node_name || node.uid}
                    {node.availability === "maintenance" && (
                      <span className="ml-1 text-[9px] px-1 rounded bg-yellow-500 text-white">Maint.</span>
                    )}
                    {node.restricted && (
                      <span className="ml-1 text-[9px] px-1 rounded bg-grey text-white">Restricted</span>
                    )}
                  </div>
                  <div className="relative" style={{ width: trackWidth, height: expanded ? 30 : 18, flexShrink: 0 }}>
                    {nodeWarnings(node).length > 0 ? (
                      <div data-testid="node-warning" className="absolute inset-0 bg-grey-med rounded" {...warningTooltip(node)} />
                    ) : (
                      <div className="absolute inset-0 bg-grey-lighter rounded" />
                    )}
                    {viewMode === "day" && <GridLines columns={config.columns} colWidth={colWidth} />}
                    {bars.map((b, i) => (
                      <div
                        key={i}
                        data-testid="reservation-bar"
                        className="absolute top-0 bottom-0 rounded cursor-default"
                        style={barStyle(b)}
                        onMouseEnter={(e) => {
                          setTooltipPos({ x: e.clientX, y: e.clientY });
                          const fmt = (d: Date) =>
                            d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
                          setTooltip(`${node.node_name || node.node_type}: ${fmt(b.start)} → ${fmt(b.end)}`);
                        }}
                        onMouseMove={(e) => setTooltipPos({ x: e.clientX, y: e.clientY })}
                        onMouseLeave={() => setTooltip(null)}
                      />
                    ))}
                    {nowFrac !== null && (
                      <div data-testid="now-line" className="absolute top-0 bottom-0 w-px bg-brand-info" style={{ left: nowFrac * trackWidth, boxShadow: NOW_LINE_HALO }} />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        );
      })}

      {tooltip && (
        <div
          className="fixed z-50 bg-grey-dark text-white text-xs rounded px-2 py-1 pointer-events-none shadow-lg w-max max-w-md whitespace-pre-line"
          // On the right half of the window, open toward the left so it isn't cut off.
          style={
            tooltipPos.x > window.innerWidth / 2
              ? { right: window.innerWidth - tooltipPos.x + 12, top: tooltipPos.y - 8 }
              : { left: tooltipPos.x + 12, top: tooltipPos.y - 8 }
          }
        >
          {tooltip}
        </div>
      )}
    </div>
  );
}
