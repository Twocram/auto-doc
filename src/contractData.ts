import { documentKind, documentType, customerType, extraFields, normalizeExecutorType, requiresPassport, selectTemplate, type Template } from "./templates";

export type ContractRow = Record<string, string>;

export const headers = [
  "Маркировка", "Дата договора", "Номер", "Проект",
  "Клиент (полное название)", "Клиент (краткое название)", "ИНН клиента", "ОГРН клиента",
  "Канал", "Ссылка на канал",
  "Дата публикации", "Дата окончания размещения", "Срок размещения (дней)",
  "Стоимость", "НДС", "Кто передаёт данные в ОРД",
  "Тип исполнителя", "Исполнитель (полное название)", "Исполнитель (кратко)",
  "ИНН исполнителя", "ОГРНИП исполнителя", "Адрес исполнителя",
  "Банк исполнителя", "Расчётный счёт", "Корр. счёт", "БИК",
  "E-mail исполнителя", "Мессенджер исполнителя", "Телефон исполнителя",
  "Статус", "Ссылка на файл",
  documentType, documentKind, customerType, ...extraFields,
] as const;

export const passportField = "Паспорт исполнителя";
export const signerFields = [
  "Должность подписанта исполнителя", "Представитель исполнителя (род. падеж)", "Основание полномочий исполнителя",
] as const;
const bankFields = ["Банк исполнителя", "Расчётный счёт", "Корр. счёт", "БИК"] as const;
const contactFields = ["E-mail исполнителя", "Мессенджер исполнителя", "Телефон исполнителя"] as const;
export const dateFields = ["Дата договора", "Дата приложения", "Дата публикации", "Дата окончания размещения"];

function value(row: ContractRow, field: string): string {
  return row[field]?.trim() ?? "";
}

const monthNames = [
  "января", "февраля", "марта", "апреля", "мая", "июня",
  "июля", "августа", "сентября", "октября", "ноября", "декабря",
];

export function formatPhone(raw: string): string {
  let d = raw.replace(/\D/g, "");
  if (d.length === 11 && d.startsWith("8")) d = "7" + d.slice(1);
  if (d.length === 10) d = "7" + d;
  if (d.length !== 11 || !d.startsWith("7")) return raw.trim();
  return `+7 (${d.slice(1, 4)}) ${d.slice(4, 7)}-${d.slice(7, 9)}-${d.slice(9)}`;
}

export function parseDate(value: string): Date {
  const match = value.trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/);
  if (match) {
    const [, d, m, y] = match.map(Number);
    const date = new Date(y, m - 1, d);
    if (date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d) return date;
  }
  throw new Error(`Некорректная дата: «${value}» (ожидается ДД.ММ.ГГГГ)`);
}

export function formatDate(date: Date): string {
  const dd = String(date.getDate()).padStart(2, "0");
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  return `${dd}.${mm}.${date.getFullYear()}`;
}

function formatDateWords(date: Date): string {
  return `«${date.getDate()}» ${monthNames[date.getMonth()]} ${date.getFullYear()} г.`;
}

function compactDate(date: Date): string {
  const dd = String(date.getDate()).padStart(2, "0");
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  return `${dd}${mm}${date.getFullYear()}`;
}

const onesM = ["", "один", "два", "три", "четыре", "пять", "шесть", "семь", "восемь", "девять"];
const onesF = ["", "одна", "две", "три", "четыре", "пять", "шесть", "семь", "восемь", "девять"];
const teens = ["десять", "одиннадцать", "двенадцать", "тринадцать", "четырнадцать", "пятнадцать", "шестнадцать", "семнадцать", "восемнадцать", "девятнадцать"];
const tens = ["", "", "двадцать", "тридцать", "сорок", "пятьдесят", "шестьдесят", "семьдесят", "восемьдесят", "девяносто"];
const hundreds = ["", "сто", "двести", "триста", "четыреста", "пятьсот", "шестьсот", "семьсот", "восемьсот", "девятьсот"];

function plural(n: number, forms: [string, string, string]): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 19) return forms[2];
  const mod10 = mod100 % 10;
  if (mod10 === 1) return forms[0];
  if (mod10 >= 2 && mod10 <= 4) return forms[1];
  return forms[2];
}

function tripleToWords(n: number, feminine: boolean): string {
  const parts: string[] = [];
  const h = Math.floor(n / 100);
  const rest = n % 100;
  if (h) parts.push(hundreds[h]);
  if (rest >= 10 && rest < 20) {
    parts.push(teens[rest - 10]);
  } else {
    const t = Math.floor(rest / 10);
    const o = rest % 10;
    if (t) parts.push(tens[t]);
    if (o) parts.push((feminine ? onesF : onesM)[o]);
  }
  return parts.join(" ");
}

export function sumToWords(amount: number): string {
  if (!Number.isInteger(amount) || amount < 0) throw new Error(`Сумма должна быть целым неотрицательным числом: ${amount}`);
  if (amount === 0) return "Ноль";
  const groups: [number, boolean, [string, string, string]][] = [
    [1_000_000, false, ["миллион", "миллиона", "миллионов"]],
    [1_000, true, ["тысяча", "тысячи", "тысяч"]],
    [1, false, ["", "", ""]],
  ];
  const parts: string[] = [];
  let rest = amount;
  for (const [divisor, feminine, forms] of groups) {
    const value = Math.floor(rest / divisor);
    rest %= divisor;
    if (!value) continue;
    parts.push(tripleToWords(value, feminine));
    if (forms[0]) parts.push(plural(value, forms));
  }
  const words = parts.filter(Boolean).join(" ");
  return words[0].toUpperCase() + words.slice(1);
}

export function requiredHeaders(row: ContractRow, template = selectTemplate(row)): string[] {
  const type = normalizeExecutorType(value(row, "Тип исполнителя"));
  const base = template.legacy ? ["Маркировка", "Тип исполнителя"] : [documentType, documentKind, customerType, "Тип исполнителя"];
  base.push("Дата договора", ...(template.kind === "contract" ? ["Номер"] : ["Номер договора", "Номер приложения", "Дата приложения"]));
  base.push("Исполнитель (полное название)", "Исполнитель (кратко)");
  if (type === "ООО") base.push(...signerFields);
  if (template.kind === "contract") {
    base.push("ИНН исполнителя");
    if (type === "ИП") base.push("ОГРНИП исполнителя");
    if (!template.legacy) {
      base.push("Адрес исполнителя");
      if (type === "ООО") base.push("ОГРН исполнителя", "КПП исполнителя");
      if (requiresPassport(row, template)) base.push(passportField);
      if (bankFields.some((field) => value(row, field)) || (!template.advertising && value(row, "ИНН банка исполнителя"))) base.push(...bankFields);
    }
  }
  base.push("Канал", "Дата публикации", "Срок размещения (дней)", "Стоимость", "НДС");
  if (template.legacy || template.advertising) base.push("Клиент (полное название)");
  if (template.advertising) {
    if (!template.legacy) base.push("Ссылка на канал");
    base.push("Проект", "Клиент (краткое название)", "ИНН клиента", "ОГРН клиента", "Кто передаёт данные в ОРД");
  }
  return base;
}

export function activeFields(row: ContractRow, template = selectTemplate(row)): string[] {
  const fields = [...requiredHeaders(row, template), "Ссылка на канал", ...contactFields];
  if (template.legacy || template.advertising) fields.push("Дата окончания размещения");
  if (template.kind === "contract") {
    fields.push("Адрес исполнителя", ...bankFields);
    if (!template.advertising && !template.legacy) fields.push("ИНН банка исполнителя");
  }
  return [...new Set(fields)];
}

const priceNumber = (price: string) => Number(price.replace(/\s/g, "").replace(",", "."));
const unlimited = (row: ContractRow, template: Template) =>
  !template.legacy && template.advertising && value(row, "Срок размещения (дней)").toLowerCase() === "бессрочно";

export function fieldError(row: ContractRow, field: string, template = selectTemplate(row)): string | undefined {
  const text = value(row, field);
  if (!text) return requiredHeaders(row, template).includes(field) ? `нет поля «${field}»` : undefined;
  if (dateFields.includes(field)) {
    try {
      parseDate(text);
    } catch (e) {
      return (e as Error).message;
    }
    if (field === "Дата окончания размещения" && unlimited(row, template)) return "Для бессрочного размещения очистите дату окончания";
  }
  if (field === "Тип исполнителя" && template.legacy && !["ИП", "СЗ"].includes(normalizeExecutorType(text))) {
    return "Для старого шаблона укажите исполнителя ИП или СЗ";
  }
  if (field === "НДС") {
    const sz = normalizeExecutorType(value(row, "Тип исполнителя")) === "СЗ";
    if (sz && text !== "НДС не облагается (НПД)") return "Самозанятый применяет только «НДС не облагается (НПД)»";
    if (!sz && text !== "НДС не облагается (УСН)" && !/^Включая НДС \d{1,2}(?:[,.]\d+)?%$/.test(text)
        && !(template.legacy && text === "Включая НДС")) return "НДС: укажите «НДС не облагается (УСН)» или «Включая НДС <ставка>%»";
  }
  if (field === "Стоимость") {
    const price = priceNumber(text);
    if (!Number.isInteger(price) || price < 0 || price >= 1_000_000_000) return "Введите стоимость целым числом в рублях (от 0 до 999 999 999)";
  }
  if (field === "Срок размещения (дней)" && !unlimited(row, template) && (!/^\d+$/.test(text) || +text < 1 || +text > 365_000)) {
    return "Срок размещения должен быть положительным целым числом дней" + (!template.legacy && template.advertising ? " или «бессрочно»" : "");
  }
  if (field === "Кто передаёт данные в ОРД" && !["Заказчик", "Исполнитель"].includes(text)) return "Для ОРД укажите «Заказчик» или «Исполнитель»";
}

export function validateRow(row: ContractRow): string[] {
  try {
    const template = selectTemplate(row);
    return activeFields(row, template).flatMap((field) => fieldError(row, field, template) ?? []);
  } catch (e) {
    return [(e as Error).message];
  }
}

export function templateData(row: ContractRow, template = selectTemplate(row)): Record<string, string> {
  const read = (field: string) => value(row, field);
  const contractDate = parseDate(read("Дата договора"));
  const appendix = template.kind === "appendix";
  const applicationDate = appendix ? parseDate(read("Дата приложения")) : contractDate;
  const placementDate = parseDate(read("Дата публикации"));
  const price = priceNumber(read("Стоимость"));
  const days = Number(read("Срок размещения (дней)"));
  const indefinite = unlimited(row, template);
  const explicitEnd = template.legacy || template.advertising ? read("Дата окончания размещения") : "";
  const endDate = explicitEnd ? parseDate(explicitEnd) : new Date(placementDate);
  if (!explicitEnd && !indefinite) endDate.setDate(endDate.getDate() + days);
  const placementEndDate = indefinite ? "" : formatDate(endDate);
  const placementDuration = indefinite ? "бессрочно" : `${days} ${plural(days, ["день", "дня", "дней"])}`;

  const vat = read("НДС");
  const vatMatch = vat.match(/(\d+(?:[,.]\d+)?)\s*%/);
  const vatClause = vat.includes("НПД")
    ? "не облагается НДС в связи с применением Исполнителем налога на профессиональный доход (НПД) в соответствии с ФЗ № 422-ФЗ от 27.11.2018 г. Исполнитель обязуется предоставить Заказчику чек в день получения оплаты от Заказчика по Договору."
    : vat.includes("Включая")
      ? vatMatch
        ? `включает НДС по ставке ${vatMatch[1]}%.`
        : "включает НДС."
      : "не облагается НДС в связи с применением Исполнителем упрощенной системы налогообложения (согласно статье 346.11 НК РФ).";

  const type = normalizeExecutorType(read("Тип исполнителя"));
  const isIp = type === "ИП";
  const requisitesLines = [
    row["Исполнитель (полное название)"] ?? "",
    row["Адрес исполнителя"] ? `Адрес: ${row["Адрес исполнителя"]}` : "",
    `ИНН: ${row["ИНН исполнителя"] ?? ""}`,
    isIp ? `ОГРНИП: ${row["ОГРНИП исполнителя"] ?? ""}` : "",
    row["E-mail исполнителя"] ? `E-mail: ${row["E-mail исполнителя"]}` : "",
    row["Телефон исполнителя"] ? `Телефон: ${formatPhone(row["Телефон исполнителя"])}` : "",
    row["Расчётный счёт"] ? "Банковские реквизиты:" : "",
    row["Расчётный счёт"] ? `р/с ${row["Расчётный счёт"]}` : "",
    row["Расчётный счёт"] ? `в банке ${row["Банк исполнителя"]}` : "",
    row["Расчётный счёт"] ? `БИК ${row["БИК"]}` : "",
    row["Расчётный счёт"] ? `к/с ${row["Корр. счёт"]}` : "",
  ].filter(Boolean);

  const fullName = read("Исполнитель (полное название)");
  const executorNameOnly = fullName.replace(/^(?:Индивидуальный предприниматель|ИП|СЗ|Самозанятый|Самозанятая)\s+/i, "");
  const executorCompanyName = fullName.replace(/^(?:Общество с ограниченной ответственностью|ООО|ЮЛ)(?=\s|[«"]|$)\s*/i, "")
    .replace(/^(?:«(.*)»|"(.*)")$/, (_, a, b) => a ?? b).trim();
  const executorCompanyQuoted = `«${executorCompanyName}»`;
  const contractNumber = appendix ? read("Номер договора") : `${compactDate(contractDate)}-${read("Номер")}`;
  const channelName = read("Канал");
  const channelUrl = read("Ссылка на канал");
  const channelLinkSuffix = channelUrl ? ` (${channelUrl})` : "";
  const phone = formatPhone(read("Телефон исполнителя"));

  return {
    contractNumber,
    applicationNumber: appendix ? read("Номер приложения") : "1",
    applicationDateWords: formatDateWords(applicationDate),
    contractDateWords: formatDateWords(contractDate),
    contractDateFormatted: formatDate(contractDate),
    contractDay: String(contractDate.getDate()),
    contractMonth: monthNames[contractDate.getMonth()],
    project: row["Проект"] ?? "",
    clientFull: row["Клиент (полное название)"] ?? "",
    clientShort: row["Клиент (краткое название)"] ?? "",
    clientInn: row["ИНН клиента"] ?? "",
    clientOgrn: row["ОГРН клиента"] ?? "",
    channelName,
    channelUrl,
    channelLinkSuffix,
    channelDisplay: `${channelName}${channelLinkSuffix}`,
    placementDate: formatDate(placementDate),
    placementEndDate,
    placementDays: indefinite ? "" : String(days),
    placementDuration,
    placementPeriod: indefinite ? placementDuration : `с ${formatDate(placementDate)} по ${placementEndDate} / ${placementDuration}`,
    price: price.toLocaleString("ru-RU"),
    priceWords: sumToWords(price),
    vat,
    vatPercent: vatMatch ? vatMatch[1] : "",
    vatClause,
    ordParty: row["Кто передаёт данные в ОРД"] ?? "",
    executorFullName: row["Исполнитель (полное название)"] ?? "",
    executorShort: row["Исполнитель (кратко)"] ?? "",
    executorInn: row["ИНН исполнителя"] ?? "",
    executorOgrnip: row["ОГРНИП исполнителя"] ?? "",
    executorAddress: row["Адрес исполнителя"] ?? "",
    executorBankName: row["Банк исполнителя"] ?? "",
    executorAccount: row["Расчётный счёт"] ?? "",
    executorCorrAccount: row["Корр. счёт"] ?? "",
    executorBik: row["БИК"] ?? "",
    executorEmail: row["E-mail исполнителя"] ?? "",
    executorMessenger: row["Мессенджер исполнителя"] ?? "",
    executorRequisites: requisitesLines.join("\n"),
    executorPhone: phone,
    executorRole: isIp ? "Индивидуальный предприниматель" : type === "ООО" ? "ООО" : "Самозанятый",
    executorNameOnly,
    executorCompanyName: executorCompanyQuoted,
    executorCompanyFull: `Общество с ограниченной ответственностью ${executorCompanyQuoted}`,
    executorSignerTitle: read(signerFields[0]),
    executorRepresentative: read(signerFields[1]),
    executorAuthority: read(signerFields[2]),
    executorOgrn: read("ОГРН исполнителя"),
    executorKpp: read("КПП исполнителя"),
    executorPassport: read(passportField),
    executorBankInnOrDash: read("ИНН банка исполнителя") || "—",
    executorBankNameOrDash: read("Банк исполнителя") || "—",
    executorAccountOrDash: read("Расчётный счёт") || "—",
    executorCorrAccountOrDash: read("Корр. счёт") || "—",
    executorBikOrDash: read("БИК") || "—",
    executorEmailOrDash: read("E-mail исполнителя") || "—",
    executorPhoneOrDash: phone || "—",
  };
}

