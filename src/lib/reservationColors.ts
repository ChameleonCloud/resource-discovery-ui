// Colors for reservation bars in the reservation calendar.
//
// Like the old Horizon lease calendar, bars get a range of colors instead of one
// "reserved" red. Neighboring bars (back to back on one node, or overlapping on
// the next row) get different colors, so where one reservation ends and the next
// begins stays visible.

/** A reservation as the calendar sees it; matches the API's Reservation. */
export interface ColorableReservation {
  start: string;
  end: string;
}

export interface CalendarRow {
  uid: string;
  reservations: ColorableReservation[];
}

// The reference categorical hues (dataviz skill palette) minus yellow, which the
// "Maint." badge uses, and red, which means "reserved" elsewhere in the UI.
export const RESERVATION_PALETTE = [
  "#257de0", // blue
  "#f47230", // orange
  "#00b894", // aqua
  "#ee7fac", // magenta
  "#008a17", // green
  "#6a4ce2", // violet
] as const;

// Pairs that people with normal or color-deficient vision can mix up (from the
// palette validator). Neighbors avoid them when there's another choice.
const CONFUSABLE: ReadonlyArray<readonly [string, string]> = [
  ["#257de0", "#6a4ce2"], // blue / violet
  ["#f47230", "#ee7fac"], // orange / magenta
  ["#f47230", "#008a17"], // orange / green (protan)
  ["#00b894", "#ee7fac"], // aqua / magenta (deutan)
];

/** Identifies one reservation on one node. */
export function reservationKey(uid: string, r: ColorableReservation): string {
  return `${uid}:${r.start}`;
}

// FNV-1a, so a reservation's preferred color doesn't depend on which nodes are shown.
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Picks a color for every reservation in `rows`, which are listed in the order
 * they're drawn, top to bottom. Each reservation starts from a color derived
 * from its key, so colors stay put as the date window moves, and moves to the
 * next free color when that one would match a neighbor or be easy to confuse
 * with one. Returns colors by reservationKey.
 */
export function assignReservationColors(
  rows: CalendarRow[],
  palette: readonly string[] = RESERVATION_PALETTE,
): Map<string, string> {
  const neighbors = new Map<string, Set<string>>();
  const order: string[] = [];

  function register(key: string) {
    if (!neighbors.has(key)) {
      neighbors.set(key, new Set());
      order.push(key);
    }
  }
  function link(a: string, b: string) {
    neighbors.get(a)!.add(b);
    neighbors.get(b)!.add(a);
  }

  let prev: { key: string; start: number; end: number }[] = [];
  for (const row of rows) {
    const bars = row.reservations
      .map((r) => ({ key: reservationKey(row.uid, r), start: Date.parse(r.start), end: Date.parse(r.end) }))
      .sort((a, b) => a.start - b.start);
    bars.forEach((b, i) => {
      register(b.key);
      if (i > 0) link(bars[i - 1].key, b.key);
    });
    for (const a of prev) {
      for (const b of bars) {
        if (a.start <= b.end && b.start <= a.end) link(a.key, b.key);
      }
    }
    prev = bars;
  }

  const confusable = new Map<string, string[]>();
  for (const [a, b] of CONFUSABLE) {
    confusable.set(a, [...(confusable.get(a) ?? []), b]);
    confusable.set(b, [...(confusable.get(b) ?? []), a]);
  }

  const colors = new Map<string, string>();
  for (const key of order) {
    const taken = new Set<string>();
    for (const n of neighbors.get(key)!) {
      const c = colors.get(n);
      if (c) taken.add(c);
    }
    const avoid = new Set(taken);
    for (const c of taken) for (const near of confusable.get(c) ?? []) avoid.add(near);

    const first = hash(key) % palette.length;
    const candidates = palette.map((_, i) => palette[(first + i) % palette.length]);
    const pick =
      candidates.find((c) => !avoid.has(c)) ?? candidates.find((c) => !taken.has(c)) ?? candidates[0];
    colors.set(key, pick);
  }
  return colors;
}
