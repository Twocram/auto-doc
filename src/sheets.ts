import { activeFields, requiredHeaders, type ContractRow } from "./contractData";
import { config } from "./config";
import { sheetsApi } from "./drive";

function columnLetter(index: number): string {
  let letter = "";
  let n = index + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    letter = String.fromCharCode(65 + rem) + letter;
    n = Math.floor((n - 1) / 26);
  }
  return letter;
}

const range = (cell: string) => `'${config.sheetName.replace(/'/g, "''")}'!${cell}`;
const headerNames = (cells: unknown[] = []) => cells.map((cell) => String(cell).trim());

async function readHeaders(): Promise<string[]> {
  const res = await sheetsApi.spreadsheets.values.get({ spreadsheetId: config.spreadsheetId, range: range("1:1") });
  return headerNames(res.data.values?.[0]);
}

export async function readRow(rowNumber: number): Promise<ContractRow> {
  const res = await sheetsApi.spreadsheets.values.batchGet({
    spreadsheetId: config.spreadsheetId,
    ranges: [range("1:1"), range(`${rowNumber}:${rowNumber}`)],
  });
  const [headerRange, rowRange] = res.data.valueRanges ?? [];
  const sheetHeaders = headerNames(headerRange?.values?.[0]);
  const cells = rowRange?.values?.[0] ?? [];
  return Object.fromEntries(sheetHeaders.flatMap((header, i) => header ? [[header, String(cells[i] ?? "")]] : []));
}

export async function writeResult(rowNumber: number, status: string, fileUrl: string): Promise<void> {
  const sheetHeaders = await readHeaders();

  const updates: { range: string; values: string[][] }[] = [];
  for (const [header, value] of [["Статус", status], ["Ссылка на файл", fileUrl]] as const) {
    const col = sheetHeaders.indexOf(header);
    if (col === -1) throw new Error(`Колонка «${header}» не найдена в таблице`);
    updates.push({ range: range(`${columnLetter(col)}${rowNumber}`), values: [[value]] });
  }
  await sheetsApi.spreadsheets.values.batchUpdate({
    spreadsheetId: config.spreadsheetId,
    requestBody: { valueInputOption: "RAW", data: updates },
  });
}

export async function appendRow(row: ContractRow): Promise<number> {
  const sheetHeaders = await readHeaders();
  const required = new Set([
    ...requiredHeaders(row), ...activeFields(row).filter((h) => row[h]?.trim()), "Статус", "Ссылка на файл",
  ]);
  const missing = [...required].filter((header) => !sheetHeaders.includes(header));
  if (missing.length) throw new Error(`Добавьте в таблицу колонки: ${missing.join(", ")}`);
  const values = sheetHeaders.map((h) => row[h] ?? "");

  const appended = await sheetsApi.spreadsheets.values.append({
    spreadsheetId: config.spreadsheetId,
    range: range(`A1:${columnLetter(sheetHeaders.length - 1)}1`),
    valueInputOption: "RAW",
    requestBody: { values: [values] },
  });
  const match = appended.data.updates?.updatedRange?.match(/(\d+)$/);
  if (!match) throw new Error("Google Sheets не вернул номер добавленной строки");
  return Number(match[1]);
}
