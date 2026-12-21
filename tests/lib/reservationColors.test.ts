import { describe, it, expect } from "vitest";
import {
  RESERVATION_PALETTE,
  assignReservationColors,
  reservationKey,
  type CalendarRow,
} from "../../src/lib/reservationColors";

const BLUE = "#257de0";
const VIOLET = "#6a4ce2";
const AQUA = "#00b894";

const day = (d: number) => new Date(Date.UTC(2026, 11, d)).toISOString();
const res = (from: number, to: number) => ({ start: day(from), end: day(to) });

function colorOf(colors: Map<string, string>, uid: string, r: ReturnType<typeof res>) {
  return colors.get(reservationKey(uid, r));
}

describe("assignReservationColors", () => {
  it("colors back-to-back reservations on one node differently", () => {
    const first = res(1, 3);
    const second = res(3, 5);
    const colors = assignReservationColors([{ uid: "n1", reservations: [second, first] }]);
    expect(colorOf(colors, "n1", first)).not.toBe(colorOf(colors, "n1", second));
  });

  it("colors overlapping reservations on neighboring rows differently", () => {
    const top = res(1, 4);
    const below = res(2, 6);
    const colors = assignReservationColors([
      { uid: "n1", reservations: [top] },
      { uid: "n2", reservations: [below] },
    ]);
    expect(colorOf(colors, "n1", top)).not.toBe(colorOf(colors, "n2", below));
  });

  it("keeps a reservation's color when other rows come and go", () => {
    const r = res(1, 2);
    const alone = assignReservationColors([{ uid: "n1", reservations: [r] }]);
    const withOthers = assignReservationColors([
      { uid: "n9", reservations: [res(10, 12)] },
      { uid: "n1", reservations: [r] },
    ]);
    expect(colorOf(withOthers, "n1", r)).toBe(colorOf(alone, "n1", r));
  });

  it("only uses palette colors", () => {
    const rows: CalendarRow[] = Array.from({ length: 20 }, (_, i) => ({
      uid: `n${i}`,
      reservations: [res(1, 2), res(2, 3)],
    }));
    for (const c of assignReservationColors(rows).values()) expect(RESERVATION_PALETTE).toContain(c);
  });

  it("keeps easily confused colors apart when there's another choice", () => {
    for (let i = 0; i < 30; i++) {
      const first = res(1, 2);
      const second = res(2, 3);
      const colors = assignReservationColors([{ uid: `n${i}`, reservations: [first, second] }], [BLUE, VIOLET, AQUA]);
      const pair = new Set([colorOf(colors, `n${i}`, first), colorOf(colors, `n${i}`, second)]);
      expect(pair.size).toBe(2);
      expect(pair.has(BLUE) && pair.has(VIOLET)).toBe(false);
    }
  });

  it("still colors everything when neighbors use up the palette", () => {
    const rows: CalendarRow[] = [{ uid: "n1", reservations: [res(1, 2), res(2, 3), res(3, 4)] }];
    const colors = assignReservationColors(rows, [BLUE, AQUA]);
    expect(colors.size).toBe(3);
  });
});
