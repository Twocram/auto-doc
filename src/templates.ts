import catalog from "../templates/catalog.json";
import type { ContractRow } from "./contractData";

export const documentType = "Тип документа";
export const documentKind = "Вид документа";
export const customerType = "Тип заказчика";
export const executorType = "Тип исполнителя";

export const templateAxes = [
  { field: documentType, question: "Какой тип документа?", options: { ad: "Рекламный", native: "Нативный" } },
  { field: documentKind, question: "Какой вид документа?", options: { contract: "Договор", appendix: "Приложение" } },
  { field: customerType, question: "Кто заказчик?", options: { ip: "ИП", llc: "ООО" } },
  { field: executorType, question: "Кто исполнитель?", options: { ip: "ИП", sz: "СЗ", llc: "ООО" } },
] as const;

export const extraFields = [
  "Номер договора", "Номер приложения", "Дата приложения",
  "ОГРН исполнителя", "КПП исполнителя", "ИНН банка исполнителя",
  "Должность подписанта исполнителя", "Представитель исполнителя (род. падеж)", "Основание полномочий исполнителя",
  "Паспорт исполнителя",
] as const;

export const templateIds = Object.keys(catalog) as (keyof typeof catalog)[];

export function normalizeExecutorType(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (/^(сз|самозанят(?:ый|ая))$/.test(normalized)) return "СЗ";
  if (/^(ооо|юл)$/.test(normalized)) return "ООО";
  if (normalized === "ип") return "ИП";
  return value.trim();
}

export function usesNewTemplates(row: ContractRow): boolean {
  return [documentType, documentKind, customerType, ...extraFields].some((field) => row[field]?.trim())
    || normalizeExecutorType(row[executorType] ?? "") === "ООО";
}

function optionKey(axis: (typeof templateAxes)[number], row: ContractRow): string | undefined {
  const value = row[axis.field]?.trim() ?? "";
  const canonical = axis.field === executorType ? normalizeExecutorType(value) : value;
  return Object.entries(axis.options).find(([, label]) => label.toLowerCase() === canonical.toLowerCase())?.[0];
}

export function availableOptions(row: ContractRow, index: number): [string, string][] {
  const prefix = templateAxes.slice(0, index).map((axis) => optionKey(axis, row));
  return Object.entries(templateAxes[index].options).filter(([key]) =>
    templateIds.some((id) => id.split("-").slice(0, index + 1).join("-") === [...prefix, key].join("-")),
  );
}

export type Template = {
  id: string;
  path: string;
  kind: "contract" | "appendix";
  advertising: boolean;
  legacy: boolean;
};

export function selectTemplate(row: ContractRow): Template {
  if (!usesNewTemplates(row)) {
    const marking = row["Маркировка"]?.trim();
    if (marking !== "Да" && marking !== "Нет") throw new Error("«Маркировка»: укажите Да / Нет или заполните параметры нового шаблона");
    const id = marking === "Да" ? "marked" : "unmarked";
    return { id, path: `templates/${id}.docx`, kind: "contract", advertising: marking === "Да", legacy: true };
  }

  const keys = templateAxes.map((axis) => {
    const key = optionKey(axis, row);
    if (!key) {
      const variants = Object.values(axis.options).join(" / ");
      throw new Error(`«${axis.field}»: укажите ${variants}`);
    }
    return key;
  });
  const [family, kind] = keys;
  const id = keys.join("-");
  if (!Object.prototype.hasOwnProperty.call(catalog, id)) {
    const combination = templateAxes.map(({ field }) => row[field].trim()).join(" / ");
    throw new Error(`Нет шаблона: ${combination}. Для этого сочетания нужен отдельный DOCX.`);
  }
  return { id, path: `templates/v2/${id}.docx`, kind: kind === "appendix" ? "appendix" : "contract", advertising: family === "ad", legacy: false };
}

export function requiresPassport(row: ContractRow, template = selectTemplate(row)): boolean {
  return !template.legacy && template.kind === "contract" && normalizeExecutorType(row[executorType] ?? "") === "СЗ";
}

export function documentTitle(data: Record<string, string>, template: Template): string {
  return template.kind === "appendix"
    ? `Приложение № ${data.applicationNumber} к договору ${data.contractNumber}`
    : `Договор ${data.contractNumber}`;
}
