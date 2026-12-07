import { describe, expect, it } from "vitest";
import {
  extractUaSchedules,
  extractLocation,
  classTime,
  uaWorksheetChoices,
} from "../../src/lib/uaSchedule";
import type { Worksheet, WorkbookData } from "../../src/types";
function grid(): Worksheet {
  const cell = (value: string | number | Date) => ({
    value,
    text: String(value),
  });
  return {
    name: "MASLAK",
    rowCount: 8,
    columnCount: 9,
    cells: {
      B2: cell("PAZARTESİ"),
      G2: cell("SALI"),
      B3: cell("TRAINER"),
      C3: cell("DERS"),
      D3: cell("THEME"),
      G3: cell("TRAINER"),
      H3: cell("DERS"),
      I3: cell("THEME"),
      A4: cell("INDOOR CYCLE"),
      A5: cell(new Date("1899-12-30T18:30:00Z")),
      B5: cell("İPEK"),
      C5: cell("CYCLE"),
      D5: cell("EXPRESS"),
      F5: cell(0.5),
      G5: cell("ÖZGE"),
      H5: cell("CYCLE"),
      A6: cell(0.375),
      F6: cell(0.375),
      A7: cell("STUDIO / PILATES · STRENGTH"),
      A8: cell(0.375),
      B8: cell("ÇİĞDEM"),
      C8: cell("PILATES"),
    },
  };
}
// The LAGREE tab as Excel saves it: weekday headings in the first row with no
// TRAINER / DERS row beneath, and merged cells repeating their value. `shift`
// moves the classes down to make room for a restored header row.
function lagree(shift = 0): Worksheet {
  const cells: Worksheet["cells"] = {};
  const put = (address: string, value: string | number | Date) => {
    cells[address] = { value, text: String(value) };
  };
  const span = (row: number, from: number, to: number, value: string) => {
    for (let column = from; column <= to; column++) {
      let name = "";
      for (let n = column; n > 0; n = Math.floor((n - 1) / 26))
        name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
      put(`${name}${row}`, value);
    }
  };
  span(1, 2, 4, "PAZARTESİ");
  span(1, 7, 9, "SALI");
  span(1, 26, 30, "CUMARTESİ");
  span(1, 31, 34, "PAZAR");
  span(2 + shift, 1, 33, "STUDIO LAGREE");
  const first = 3 + shift, second = 4 + shift;
  put(`A${first}`, new Date("1899-12-30T09:15:00Z"));
  put(`B${first}`, "MICHEL");
  put(`C${first}`, "LAGREE");
  put(`A${second}`, new Date("1899-12-30T10:15:00Z"));
  put(`F${first}`, new Date("1899-12-30T09:15:00Z"));
  put(`F${second}`, new Date("1899-12-30T10:15:00Z"));
  put(`G${second}`, "VALERİYA");
  put(`H${second}`, "LAGREE");
  put(`Z${first}`, new Date("1899-12-30T11:15:00Z"));
  put(`AA${first}`, "MICHEL");
  put(`AB${first}`, "LAGREE");
  put(`AE${first}`, new Date("1899-12-30T09:00:00Z"));
  return { name: "LAGREE", rowCount: second, columnCount: 34, cells };
}
describe("UA weekly schedule extraction", () => {
  it("uses the single weekly copy instead of the undated base, including decomposed Turkish sheet names", () => {
    const base = grid();
    const weekly = structuredClone(base);
    weekly.name = "Maslak 19-25 EKİM";
    weekly.cells.D5 = { value: "Artist One, Artist Two & Artist Three", text: "Artist One, Artist Two & Artist Three" };
    const gokturk = structuredClone(base);
    gokturk.name = "GÖKTÜRK 19-25 EKİM";
    const workbook: WorkbookData = { name: "week.xlsx", sheets: [base, weekly, gokturk], warnings: [] };
    const result = extractUaSchedules(workbook);
    expect(result.locations[0].sheet).toBe(weekly.name);
    expect(result.locations[0].days[0].sessions[0].extra).toBe(weekly.cells.D5.value);
    expect(result.locations[1].location).toBe("GÖKTÜRK");
    expect(extractUaSchedules(workbook, { MASLAK: "MASLAK" }).locations[0].sheet).toBe("MASLAK");
  });
  it("requires a worksheet choice when multiple weekly copies exist, regardless of tab order", () => {
    const one = grid(), two = grid();
    one.name = "Maslak 19-25 EKİM";
    two.name = "Maslak 26 EKİM-1 KASIM";
    const workbook: WorkbookData = { name: "week.xlsx", sheets: [grid(), two, one], warnings: [] };
    expect(uaWorksheetChoices(workbook)[0].preferred).toBeUndefined();
    expect(() => extractUaSchedules(workbook)).toThrow("Choose the MASLAK worksheet");
    expect(extractUaSchedules(workbook, { MASLAK: one.name }).locations[0].sheet).toBe(one.name);
  });
  it("skips an unlabeled unused day block but rejects it when a class is assigned", () => {
    const sheet = grid();
    sheet.columnCount = 14;
    sheet.cells.L3 = { value: "TRAINER", text: "TRAINER" };
    sheet.cells.M3 = { value: "DERS", text: "DERS" };
    sheet.cells.K5 = { value: "09:00", text: "09:00" };
    expect(extractLocation(sheet, "LIVE").days).toHaveLength(2);
    sheet.cells.L5 = { value: "İPEK", text: "İPEK" };
    sheet.cells.M5 = { value: "CYCLE", text: "CYCLE" };
    expect(() => extractLocation(sheet, "LIVE")).toThrow("weekday heading is missing");
  });
  it("discovers day blocks, retains source order and sections, and ignores unassigned time slots", () => {
    const schedule = extractLocation(grid(), "MASLAK");
    expect(schedule.count).toBe(3);
    expect(schedule.days.map((d) => d.label)).toEqual(["MONDAY", "TUESDAY"]);
    expect(
      schedule.days[0].sessions.map((s) => [
        s.time,
        s.trainer,
        s.title,
        s.group,
      ]),
    ).toEqual([
      ["18:30", "İPEK", "CYCLE", "cycle"],
      ["09:00", "ÇİĞDEM", "PILATES", "studio"],
    ]);
    expect(schedule.days[0].sessions[0].extra).toBe("EXPRESS");
  });
  it("reads LIVE durations from UA+ FILM instead of copying the image reference data", () => {
    const sheet = grid();
    sheet.name = "UA+ FILM";
    sheet.cells.D3 = { value: "SÜRE", text: "SÜRE" };
    sheet.cells.D5 = { value: 40, text: "40" };
    delete sheet.cells.A4;
    delete sheet.cells.A7;
    const workbook: WorkbookData = {
      name: "week.xlsx",
      sheets: [sheet],
      warnings: [],
    };
    const result = extractUaSchedules(workbook);
    expect(result.locations[0].location).toBe("LIVE");
    expect(result.locations[0].days[0].sessions[0].extra).toBe("40 MIN");
    expect(result.warnings).toHaveLength(3);
  });
  it("reads a LAGREE tab that has a weekday row but no TRAINER / DERS headers", () => {
    const sheet = lagree();
    const workbook: WorkbookData = { name: "week.xlsx", sheets: [sheet], warnings: [] };
    const schedule = extractUaSchedules(workbook).locations[0];
    expect(schedule.location).toBe("LAGREE");
    expect(schedule.count).toBe(3);
    expect(schedule.days.map((day) => [day.label, day.sessions.length])).toEqual([
      ["MONDAY", 1],
      ["TUESDAY", 1],
      ["SATURDAY", 1],
      ["SUNDAY", 0],
    ]);
    expect(
      schedule.days.flatMap((day) =>
        day.sessions.map((s) => [s.time, s.trainer, s.title, s.extra, s.group, s.source]),
      ),
    ).toEqual([
      ["09:15", "MICHEL", "LAGREE", "", "studio", "LAGREE!A3:D3"],
      ["10:15", "VALERİYA", "LAGREE", "", "studio", "LAGREE!F4:I4"],
      ["11:15", "MICHEL", "LAGREE", "", "studio", "LAGREE!Z3:AC3"],
    ]);
    // The same tab with the usual headers restored reads identically.
    const headed = lagree(1);
    for (const [trainer, title] of [["B", "C"], ["G", "H"], ["AA", "AB"], ["AF", "AG"]]) {
      headed.cells[`${trainer}2`] = { value: "TRAINER", text: "TRAINER" };
      headed.cells[`${title}2`] = { value: "DERS", text: "DERS" };
    }
    expect(
      extractLocation(headed, "LAGREE").days.map((day) =>
        day.sessions.map((s) => [s.time, s.trainer, s.title]),
      ),
    ).toEqual(
      schedule.days.map((day) => day.sessions.map((s) => [s.time, s.trainer, s.title])),
    );
  });
  it("reports headerless classes without a time and tabs without any day headings", () => {
    const sheet = lagree();
    delete sheet.cells.F4;
    expect(() => extractLocation(sheet, "LAGREE")).toThrow("LAGREE!F4");
    const blank = lagree();
    for (const address of Object.keys(blank.cells))
      if (address.endsWith("1") && !/\d\d$/.test(address)) delete blank.cells[address];
    expect(() => extractLocation(blank, "LAGREE")).toThrow("weekday row");
  });
  it("ignores hidden archive tabs when choosing each location's worksheet", () => {
    const archive = { ...grid(), name: "MASLAK OG", hidden: true };
    const workbook: WorkbookData = { name: "week.xlsx", sheets: [archive, grid()], warnings: [] };
    expect(uaWorksheetChoices(workbook)[0]).toMatchObject({ location: "MASLAK", preferred: "MASLAK" });
    expect(extractUaSchedules(workbook).locations[0].sheet).toBe("MASLAK");
  });
  it("identifies malformed headers, missing classes, missing trainers and invalid class times by cell address", () => {
    let sheet = grid();
    sheet.cells.B5 = { value: null, text: "" };
    expect(() => extractLocation(sheet, "MASLAK")).toThrow("MASLAK!B5");
    sheet = grid();
    sheet.cells.C5 = { value: null, text: "" };
    expect(() => extractLocation(sheet, "MASLAK")).toThrow("MASLAK!C5");
    sheet = grid();
    sheet.cells.A5 = { value: null, text: "" };
    expect(() => extractLocation(sheet, "MASLAK")).toThrow("MASLAK!A5");
    sheet = grid();
    sheet.cells.C3 = { value: "WRONG", text: "WRONG" };
    expect(() => extractLocation(sheet, "MASLAK")).toThrow("DERS");
  });
  it("blocks unresolved mapped formulas and preserves Excel wall-clock times", () => {
    const sheet = grid();
    sheet.cells.B5 = {
      value: null,
      text: "",
      error: "Formula has no saved result.",
    };
    expect(() => extractLocation(sheet, "MASLAK")).toThrow(
      "Formula has no saved result",
    );
    expect(classTime(new Date("1899-12-30T07:15:00Z"))).toBe("07:15");
    expect(classTime(0.75)).toBe("18:00");
    expect(classTime("8:30")).toBe("08:30");
    expect(classTime("25:00")).toBe("");
  });
});
