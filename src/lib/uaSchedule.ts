import type { CellValue, WorkbookData, Worksheet } from "../types";
import { columnLetter } from "./spreadsheet";

export const UA_DAYS = [
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
  "SATURDAY",
  "SUNDAY",
] as const;
const TURKISH_DAYS = [
  "PAZARTESI",
  "SALI",
  "CARSAMBA",
  "PERSEMBE",
  "CUMA",
  "CUMARTESI",
  "PAZAR",
];
export interface ClassSession {
  time: string;
  trainer: string;
  title: string;
  extra: string;
  group: "cycle" | "studio" | "live";
  row: number;
  source: string;
}
export interface ClassDay {
  day: number;
  label: string;
  sessions: ClassSession[];
}
export interface LocationSchedule {
  location: "MASLAK" | "LAGREE" | "GÖKTÜRK" | "LIVE";
  sheet: string;
  days: ClassDay[];
  count: number;
}
export interface ScheduleImport {
  locations: LocationSchedule[];
  warnings: string[];
}
export type UaLocation = LocationSchedule["location"];
export type WorksheetSelection = Partial<Record<UaLocation, string>>;
// Story order follows the workbook's tab order.
const LOCATION_SHEETS = [
  ["MASLAK", ["MASLAK"]],
  ["LAGREE", ["LAGREE"]],
  ["GÖKTÜRK", ["GOKTURK"]],
  ["LIVE", ["UA+ FILM", "UA+ LIVE", "LIVE"]],
] as const;
export const UA_LOCATIONS: readonly UaLocation[] = LOCATION_SHEETS.map(
  ([location]) => location,
);

export function uaWorksheetChoices(workbook: WorkbookData) {
  return LOCATION_SHEETS.map(([location, aliases]) => {
    const sheets = workbook.sheets.filter((sheet) => {
      // Hidden tabs are archived originals, never this week's schedule.
      if (sheet.hidden) return false;
      const name = normalized(sheet.name.trim());
      return aliases.some(
        (alias) => name === alias ||
          (name.startsWith(alias) && /^[\s_(/-]/.test(name.slice(alias.length))),
      );
    });
    const weekly = sheets.filter(
      (sheet) => !aliases.some((alias) => normalized(sheet.name.trim()) === alias),
    );
    // A single weekly copy takes precedence over the undated base sheet.
    // Multiple weekly copies need an explicit choice, never workbook tab order.
    const preferred = weekly.length === 1 ? weekly[0].name
      : weekly.length === 0 && sheets.length === 1 ? sheets[0].name : undefined;
    return { location, sheets, preferred };
  });
}
function normalized(text: string) {
  return text
    .toLocaleUpperCase("tr-TR")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/İ/g, "I");
}
function value(sheet: Worksheet, address: string): CellValue {
  const cell = sheet.cells[address];
  if (cell?.error) throw new Error(`${sheet.name}!${address}: ${cell.error}`);
  return cell?.value ?? null;
}
export function classTime(input: CellValue) {
  if (input instanceof Date)
    return `${String(input.getUTCHours()).padStart(2, "0")}:${String(input.getUTCMinutes()).padStart(2, "0")}`;
  if (typeof input === "number" && input >= 0 && input < 1) {
    const n = Math.round(input * 1440) % 1440;
    return `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
  }
  const match = String(input ?? "")
    .trim()
    .match(/^(\d{1,2}):([0-5]\d)$/);
  return match && Number(match[1]) < 24
    ? `${match[1].padStart(2, "0")}:${match[2]}`
    : "";
}
function weekdayIndex(input: CellValue) {
  const label = normalized(String(input ?? "").trim());
  const turkish = TURKISH_DAYS.indexOf(label);
  return turkish >= 0
    ? turkish
    : UA_DAYS.indexOf(label as (typeof UA_DAYS)[number]);
}
interface DayColumns {
  time: string;
  trainer: string;
  title: string;
  extra: string;
}
function readSessions(
  sheet: Worksheet,
  location: UaLocation,
  firstRow: number,
  columns: DayColumns,
  extraLabel: string,
) {
  const sessions: ClassSession[] = [];
  let group: ClassSession["group"] = location === "LIVE" ? "live" : "cycle";
  for (let row = firstRow; row <= sheet.rowCount; row++) {
    const section = normalized(String(value(sheet, `A${row}`) ?? ""));
    if (section.includes("INDOOR CYCLE")) {
      group = "cycle";
      continue;
    }
    if (section.startsWith("STUDIO /") || section.startsWith("STUDIO ")) {
      group = "studio";
      continue;
    }
    const title = String(value(sheet, `${columns.title}${row}`) ?? "").trim(),
      trainer = String(value(sheet, `${columns.trainer}${row}`) ?? "").trim();
    if (!title && !trainer) continue;
    if (!title)
      throw new Error(
        `${sheet.name}!${columns.title}${row}: a trainer is assigned but the class is missing.`,
      );
    if (!trainer)
      throw new Error(
        `${sheet.name}!${columns.trainer}${row}: ${title} has no trainer.`,
      );
    const time = classTime(value(sheet, `${columns.time}${row}`));
    if (!time)
      throw new Error(
        `${sheet.name}!${columns.time}${row}: ${title} has no valid class time.`,
      );
    const detail = value(sheet, `${columns.extra}${row}`);
    const extra =
      detail == null || String(detail).trim() === ""
        ? ""
        : extraLabel === "SURE"
          ? `${detail} MIN`
          : String(detail).trim();
    sessions.push({
      time,
      title,
      trainer,
      extra,
      group,
      row,
      source: `${sheet.name}!${columns.time}${row}:${columns.extra}${row}`,
    });
  }
  return sessions;
}
// Some venue tabs (LAGREE) keep the weekday row but no TRAINER / DERS headers
// beneath it. Their blocks use the same time · trainer · class · theme column
// order, so each block is anchored on the column that holds its class times.
function headerlessDays(sheet: Worksheet, location: UaLocation) {
  const rowCells = (row: number) =>
    Object.entries(sheet.cells).filter(
      ([address]) => address.replace(/[A-Z]/g, "") === String(row),
    );
  let dayRow = 0;
  for (let row = 1; row <= Math.min(12, sheet.rowCount); row++) {
    const weekdays = new Set(
      rowCells(row).map(([, cell]) => weekdayIndex(cell.text)),
    );
    weekdays.delete(-1);
    if (weekdays.size >= 2) {
      dayRow = row;
      break;
    }
  }
  if (!dayRow) return undefined;
  const hasTimes = (column: number) => {
    for (let row = dayRow + 1; row <= sheet.rowCount; row++)
      if (classTime(value(sheet, `${columnLetter(column)}${row}`))) return true;
    return false;
  };
  const days: ClassDay[] = [];
  let previous = -1;
  for (let col = 1; col <= sheet.columnCount; col++) {
    const day = weekdayIndex(value(sheet, `${columnLetter(col)}${dayRow}`));
    // A merged weekday heading repeats its value in every cell it covers.
    const merged = day >= 0 && day === previous;
    previous = day;
    if (day < 0 || merged) continue;
    if (days.some((d) => d.day === day))
      throw new Error(
        `“${sheet.name}” contains duplicate ${UA_DAYS[day]} blocks.`,
      );
    // The heading sits over either the time column or the trainer column.
    const time = hasTimes(col) ? col : col > 1 ? col - 1 : col;
    const sessions = readSessions(
      sheet,
      location,
      dayRow + 1,
      {
        time: columnLetter(time),
        trainer: columnLetter(time + 1),
        title: columnLetter(time + 2),
        extra: columnLetter(time + 3),
      },
      location === "LIVE" ? "SURE" : "",
    );
    days.push({ day, label: UA_DAYS[day], sessions });
  }
  return days;
}
function finishLocation(
  sheet: Worksheet,
  location: UaLocation,
  days: ClassDay[],
): LocationSchedule {
  if (!days.length)
    throw new Error(`“${sheet.name}” has no recognized day blocks.`);
  days.sort((a, b) => a.day - b.day);
  const count = days.reduce((sum, d) => sum + d.sessions.length, 0);
  if (!count) throw new Error(`“${sheet.name}” contains no scheduled classes.`);
  return { location, sheet: sheet.name, days, count };
}
export function extractLocation(
  sheet: Worksheet,
  location: LocationSchedule["location"],
): LocationSchedule {
  let headerRow = 0;
  for (let row = 1; row <= Math.min(12, sheet.rowCount); row++) {
    if (
      Object.entries(sheet.cells).filter(
        ([a, c]) =>
          a.replace(/[A-Z]/g, "") === String(row) &&
          normalized(c.text.trim()) === "TRAINER",
      ).length >= 2
    ) {
      headerRow = row;
      break;
    }
  }
  if (!headerRow) {
    const headerless = headerlessDays(sheet, location);
    if (!headerless)
      throw new Error(
        `“${sheet.name}”: neither the TRAINER / DERS headers nor a weekday row could be found. Keep the weekly grid's headings in the first 12 rows.`,
      );
    return finishLocation(sheet, location, headerless);
  }
  const days: ClassDay[] = [];
  for (let col = 2; col <= sheet.columnCount - 1; col++) {
    const trainerColumn = columnLetter(col);
    if (
      normalized(
        String(value(sheet, `${trainerColumn}${headerRow}`) || "").trim(),
      ) !== "TRAINER"
    )
      continue;
    const titleColumn = columnLetter(col + 1),
      timeColumn = columnLetter(col - 1),
      extraColumn = columnLetter(col + 2);
    if (
      normalized(
        String(value(sheet, `${titleColumn}${headerRow}`) || "").trim(),
      ) !== "DERS"
    )
      throw new Error(
        `${sheet.name}!${titleColumn}${headerRow}: expected a DERS column next to TRAINER.`,
      );
    const day = weekdayIndex(
      value(sheet, `${trainerColumn}${headerRow - 1}`) ||
        value(sheet, `${timeColumn}${headerRow - 1}`),
    );
    if (day < 0 && !Array.from(
      { length: Math.max(0, sheet.rowCount - headerRow) },
      (_, index) => index + headerRow + 1,
    ).some((row) => [trainerColumn, titleColumn].some(
      (column) => String(value(sheet, `${column}${row}`) ?? "").trim(),
    ))) continue;
    if (day < 0)
      throw new Error(
        `${sheet.name}!${trainerColumn}${headerRow - 1}: weekday heading is missing or unsupported.`,
      );
    if (days.some((d) => d.day === day))
      throw new Error(
        `“${sheet.name}” contains duplicate ${UA_DAYS[day]} blocks.`,
      );
    const extraLabel = normalized(
      String(value(sheet, `${extraColumn}${headerRow}`) || ""),
    );
    const sessions = readSessions(
      sheet,
      location,
      headerRow + 1,
      {
        time: timeColumn,
        trainer: trainerColumn,
        title: titleColumn,
        extra: extraColumn,
      },
      extraLabel,
    );
    days.push({ day, label: UA_DAYS[day], sessions });
  }
  return finishLocation(sheet, location, days);
}
export function extractUaSchedules(
  workbook: WorkbookData,
  selection: WorksheetSelection = {},
): ScheduleImport {
  const locations: LocationSchedule[] = [],
    warnings: string[] = [];
  for (const { location, sheets, preferred } of uaWorksheetChoices(workbook)) {
    const name = selection[location] ?? preferred;
    const sheet = sheets.find((sheet) => sheet.name === name);
    if (sheets.length && !sheet)
      throw new Error(`Choose the ${location} worksheet to use for this week's image.`);
    if (sheet) locations.push(extractLocation(sheet, location));
    else
      warnings.push(
        `${location} worksheet is absent. Its image will not be generated.`,
      );
  }
  if (!locations.length)
    throw new Error(
      "This workbook has no MASLAK, LAGREE, GÖKTÜRK, or UA+ FILM worksheets. Upload the UA weekly schedule workbook.",
    );
  return { locations, warnings };
}
export function trainerDisplay(name: string) {
  return name
    .toLocaleLowerCase("en-GB")
    .replace(/\u0307/g, "")
    .replace(
      /(^|\s)(\p{L})/gu,
      (_, space, letter: string) => space + letter.toLocaleUpperCase("tr-TR"),
    );
}
