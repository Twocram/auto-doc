import { passportField, signerFields, type ContractRow } from "./contractData";
import { customerType, documentKind, normalizeExecutorType, requiresPassport, selectTemplate } from "./templates";

function digits(value: string): string {
  return value.replace(/\D/g, "");
}

export function parsePrice(raw: string): string {
  const cleaned = raw.replace(/[₽\s]/g, "").replace(",", ".");
  if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) return cleaned.replace(/\./g, "");
  return cleaned;
}

function shortName(fullName: string): string {
  const words = fullName.trim().split(/\s+/);
  const nameWords = words.slice(-3);
  if (nameWords.length < 3) return fullName.trim();
  const [surname, first, middle] = nameWords;
  return `${surname} ${first[0]}.${middle[0]}.`;
}

function parsePlacementDate(raw: string): string {
  const match = raw.trim().match(/^(\d{1,2})[./](\d{1,2})(?:[./](\d{2,4}))?/);
  if (!match) return raw.trim();
  const [, d, m, yRaw] = match;
  let year = yRaw ? Number(yRaw) : new Date().getFullYear();
  if (year < 100) year += 2000;
  return `${d.padStart(2, "0")}.${m.padStart(2, "0")}.${year}`;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const KNOWN_LABEL = /^(формат|тип документа|вид документа|тип заказчика|тип исполнителя|проект|данные|кто принимает|кто передаёт|ндс|налогообложение|исполнитель|инн|огрн|кпп|паспорт|адрес|юридический адрес|расч[её]тный сч[её]т|номер|название банка|банк|бик|корр|[рк]\/с|контакты|тел|электронная почта|e-mail|email|мессенджер|публикация|дата|срок размещения|сумма|стоимость|канал|ссылка на канал|клиент|должность подписанта|представитель исполнителя|основание полномочий)/i;
const PARTY_PREFIX = /^(ИП|Индивидуальный предприниматель|ООО|ЮЛ|Общество с ограниченной ответственностью|СЗ|Самозанят(?:ый|ая))(?=\s|[«"]|$)/i;

function typeFromName(name: string): string {
  const prefix = PARTY_PREFIX.exec(name)?.[1];
  return prefix ? normalizeExecutorType(prefix.replace(/^индивидуальный предприниматель$/i, "ИП").replace(/^общество с ограниченной ответственностью$/i, "ООО")) : "";
}

export function parseVat(raw: string, type: string): string {
  if (!raw) return "";
  if (/НПД/i.test(raw)) return "НДС не облагается (НПД)";
  if (/не облагается|без НДС|^нет$/i.test(raw)) return type === "СЗ" && !/УСН/i.test(raw) ? "НДС не облагается (НПД)" : "НДС не облагается (УСН)";
  const rate = raw.match(/(\d+(?:[,.]\d+)?)\s*%/);
  if (rate) return `Включая НДС ${rate[1]}%`;
  if (/облагается НДС|включа(?:я|ет) НДС/i.test(raw)) return "Включая НДС";
  if (/УСН/i.test(raw)) return "НДС не облагается (УСН)";
  return raw;
}

export function todayInMoscow(): string {
  return new Intl.DateTimeFormat("ru-RU", {
    timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit", year: "numeric",
  }).format(new Date());
}

export function parseContractMessage(text: string, selection?: ContractRow): ContractRow {
  const template = selection && selectTemplate(selection);
  const normalized = text.replace(/\u00a0/g, " ").replace(/–/g, "-");
  const lines = normalized.split("\n").map((l) => l.trim().replace(/\s+/g, " "));
  const row: ContractRow = {};

  // строгая метка: значение после : / - / $, либо через пробел если значение начинается с цифры или «+»
  const valueStrict = (label: string): { value: string; lineIdx: number } => {
    const pattern = new RegExp(`^${escapeRegex(label.toLowerCase())}\\s*(?:(?::|-|—)\\s*|\\s+(?=[\\d+])|$)\\s*(.*)$`, "i");
    const i = lines.findIndex((l) => pattern.test(l.toLowerCase()));
    if (i === -1) return { value: "", lineIdx: -1 };
    const inline = lines[i].match(pattern)?.[1]?.trim() ?? "";
    return { value: inline || lines.slice(i + 1).find((l) => l.length > 0) || "", lineIdx: i };
  };

  // свободная метка: значение может идти через пробел с буквы (для меток, не конфликтующих с другими)
  const valueLoose = (label: string): { value: string; lineIdx: number } => {
    const pattern = new RegExp(`^${escapeRegex(label.toLowerCase())}\\s*(?:(?::|-|—)\\s*|\\s+|$)\\s*(.*)$`, "i");
    const i = lines.findIndex((l) => pattern.test(l.toLowerCase()));
    if (i === -1) return { value: "", lineIdx: -1 };
    const inline = lines[i].match(pattern)?.[1]?.trim() ?? "";
    return { value: inline || lines.slice(i + 1).find((l) => l.length > 0) || "", lineIdx: i };
  };

  const valueFor = (...labels: string[]): string =>
    labels.map((l) => valueStrict(l).value).find((v) => v) ?? "";

  const format = valueLoose("Формат").value || valueLoose("Тип документа").value;
  if (/без маркировки|натив/i.test(format)) row["Маркировка"] = "Нет";
  else if (/с маркировкой|рекламн/i.test(format)) row["Маркировка"] = "Да";
  if (selection) {
    for (const field of [documentKind, customerType]) row[field] = valueLoose(field).value;
  }

  const executor = valueStrict("Исполнитель");
  let name = (valueFor("Исполнитель (полное название)") || executor.value).replace(/^ИП\s+(?=Индивидуальный предприниматель\s)/i, "");
  let inferredType = typeFromName(name);
  if (name && PARTY_PREFIX.exec(name)?.[0] === name) {
    name = lines.slice(executor.lineIdx + 1).find(Boolean) ?? "";
    if (KNOWN_LABEL.test(name) || PARTY_PREFIX.exec(name)?.[0] === name) name = "";
    inferredType = typeFromName(name) || inferredType;
  }
  const declaredType = valueLoose("Тип исполнителя").value;
  const type = inferredType || (declaredType && normalizeExecutorType(declaredType)) || normalizeExecutorType(selection?.["Тип исполнителя"] ?? "");
  if (type) row["Тип исполнителя"] = !selection && type === "СЗ" ? "Самозанятый" : type;
  if (name) {
    if (type === "ИП" && !typeFromName(name)) name = `ИП ${name}`;
    if (type === "СЗ") name = name.replace(PARTY_PREFIX, "").trim();
    row["Исполнитель (полное название)"] = name;
    if (type !== "ООО") row["Исполнитель (кратко)"] = shortName(name.replace(PARTY_PREFIX, ""));
  }
  const signature = valueFor("Исполнитель (кратко)", "ФИО подписанта (кратко)");
  if (signature) row["Исполнитель (кратко)"] = signature;

  // адрес может занимать несколько строк: продолжаем, пока не встретится метка или пустая строка
  const extractAddress = (): string => {
    const labelPatterns = [/^адрес исполнителя\s*(?::|-|—)?\s*(.*)$/i, /^юридический адрес(?!\s+банка)\s*(?::|-|—)?\s*(.*)$/i, /^адрес\s*(?::|-|—)\s*(.*)$/i, /^адрес\s+(.+)$/i, /^данные исполнителя\s*[-:]?\s*(.*)$/i];
    let startIdx = -1;
    let value = "";
    for (const pattern of labelPatterns) {
      startIdx = lines.findIndex((l) => pattern.test(l));
      if (startIdx !== -1) {
        value = lines[startIdx].match(pattern)?.[1]?.trim() ?? "";
        break;
      }
    }
    if (startIdx === -1) return "";
    if (!value) {
      const next = lines.slice(startIdx + 1).find((l) => l.length > 0) ?? "";
      value = next;
      startIdx = lines.indexOf(next, startIdx + 1);
    }
    const parts = [value];
    for (let i = startIdx + 1; i < lines.length; i++) {
      const l = lines[i];
      if (!l || KNOWN_LABEL.test(l)) break;
      parts.push(l);
    }
    const joined = parts.join(", ").replace(/,\s*,/g, ",").replace(/,\s*$/, "").trim();
    return /^(инн|огрнип|тел|e-mail|банк|бик|р\/с|к\/с)/i.test(joined) || /^[\d\s]+$/.test(joined) ? "" : joined;
  };

  row["Расчётный счёт"] = digits(valueFor("Расчётный счёт", "Расчетный счет", "Номер счета", "Номер счёта", "р/с"));
  row["Банк исполнителя"] = (valueFor("Банк исполнителя", "Название банка") || valueLoose("Банк").value).replace(/"([^"]*)"/, "«$1»");
  row["БИК"] = digits(valueFor("БИК"));
  row["Корр. счёт"] = digits(valueFor("Корр. счёт", "Корр. счет", "Корреспондентский счёт", "Корреспондентский счет", "к/с"));
  row["ИНН исполнителя"] = digits(valueFor("ИНН исполнителя", "ИНН"));
  row["ОГРНИП исполнителя"] = digits(valueFor("ОГРНИП исполнителя", "ОГРНИП"));
  row["Адрес исполнителя"] = extractAddress();
  if (template && !template.legacy) {
    row["ОГРН исполнителя"] = digits(valueFor("ОГРН исполнителя", "ОГРН"));
    row["КПП исполнителя"] = digits(valueFor("КПП исполнителя", "КПП"));
    row["ИНН банка исполнителя"] = digits(valueFor("ИНН банка исполнителя", "ИНН банка"));
    for (const field of signerFields) row[field] = valueFor(field);
    if (requiresPassport(selection, template)) row[passportField] = valueFor(passportField, "Паспорт", "Паспорт гражданина РФ");
  }

  const project = valueFor("Проект");
  if (project) row["Проект"] = project;

  const full = valueFor("Клиент (полное название)", "Данные клиента");
  if (full) {
    row["Клиент (полное название)"] = full;
    row["Клиент (краткое название)"] = full
      .replace(/Общество с ограниченной ответственностью/i, "ООО")
      .replace(/Акционерное общество/i, "АО")
      .replace(/Индивидуальный предприниматель/i, "ИП");
  }

  const clientShort = valueFor("Клиент (краткое название)");
  if (clientShort) row["Клиент (краткое название)"] = clientShort;
  row["ИНН клиента"] = digits(valueFor("ИНН клиента"));
  row["ОГРН клиента"] = digits(valueFor("ОГРН клиента"));

  const ordLine = lines.find((l) => /обязанность.*ОРД/i.test(l));
  const ordValue = valueFor("Кто передаёт данные в ОРД") || ordLine?.replace(/.*ОРД\s*[-:]?\s*/i, "").trim();
  row["Кто передаёт данные в ОРД"] = !ordValue || /заказчик/i.test(ordValue) ? "Заказчик"
    : /мы|исполнитель/i.test(ordValue) ? "Исполнитель" : ordValue;

  const channelUrlIdx = lines.findIndex((l) => /t\.me\//i.test(l) && !/^мессенджер/i.test(l));
  if (channelUrlIdx !== -1) {
    const urlMatch = lines[channelUrlIdx].match(/(https?:\/\/t\.me\/\S+|t\.me\/\S+)/i);
    row["Ссылка на канал"] = urlMatch?.[1] ?? "";
    const isNameCandidate = (l: string) =>
      l.length > 0
      && !/t\.me\//i.test(l)
      && !KNOWN_LABEL.test(l) && !/^(окпо|октмо|оквэд|принимаем)/i.test(l)
      && !/\s-\s/.test(l);
    const sameLine = lines[channelUrlIdx]
      .replace(/(https?:\/\/t\.me\/\S+|t\.me\/\S+)/i, "")
      .replace(/публикация в канале/i, "")
      .replace(/^[-–—:\s]+/, "")
      .trim();
    row["Канал"] =
      (isNameCandidate(sameLine) ? sameLine : "")
      || lines.slice(channelUrlIdx + 1, channelUrlIdx + 3).find(isNameCandidate)
      || [...lines.slice(Math.max(0, channelUrlIdx - 3), channelUrlIdx)].reverse().find(isNameCandidate)
      || "";
  }

  const placementDate = normalized.match(/Дата публикации\s*[-:]?\s*(?:до\s*)?(\d{1,2}[./]\d{1,2}(?:[./]\d{2,4})?)/i);
  if (placementDate) row["Дата публикации"] = parsePlacementDate(placementDate[1]);
  const namedChannel = valueFor("Канал");
  if (namedChannel) row["Канал"] = namedChannel;
  const explicitLink = valueFor("Ссылка на канал");
  if (explicitLink) row["Ссылка на канал"] = explicitLink;

  const priceRaw = valueFor("Стоимость услуг", "Сумма", "Стоимость");
  if (priceRaw) row["Стоимость"] = parsePrice(priceRaw);

  const messenger = valueFor("Мессенджер исполнителя", "Мессенджер");
  if (messenger) row["Мессенджер исполнителя"] = messenger;
  const labeledEmail = valueFor("E-mail исполнителя", "e-mail", "email", "Почта") || valueLoose("Электронная почта").value;
  if (labeledEmail) row["E-mail исполнителя"] = labeledEmail;
  const emailLine = lines.find((l) => /^[\w.+-]+@[\w-]+\.[\w.]+$/.test(l));
  if (emailLine && !row["E-mail исполнителя"]) row["E-mail исполнителя"] = emailLine;

  const labeledPhone = valueFor("Телефон исполнителя", "Тел.", "Телефон") || valueLoose("Телефон").value;
  if (labeledPhone) row["Телефон исполнителя"] = labeledPhone;
  const phoneLine = lines.find((l) => /^\+\d[\d\s()-]{9,}$/.test(l));
  if (phoneLine && !row["Телефон исполнителя"]) row["Телефон исполнителя"] = phoneLine;

  if (!row["Адрес исполнителя"]) {
    const addressLine = lines.find((l) =>
      !/:$/.test(l) && !/банк|инн|огрнип|тел|e-mail/i.test(l)
      && (/^\d{6},\s/.test(l) || /(^|\s)(ул\.?|улица|пр-т|проспект|пер\.?|переулок|ш\.?|наб\.?)/i.test(l)));
    if (addressLine) row["Адрес исполнителя"] = addressLine;
  }

  const ndsValue = valueFor("НДС", "Налогообложение") || lines.find((line) => /(?:облагается|без|включая) НДС|НДС не облагается/i.test(line)) || "";
  const vat = parseVat(ndsValue, type);
  if (vat) row["НДС"] = vat;
  else if (type === "СЗ") row["НДС"] = "НДС не облагается (НПД)";
  else if (!selection && type) row["НДС"] = "НДС не облагается (УСН)";

  const today = todayInMoscow();
  row["Дата договора"] = valueFor("Дата договора") || (template?.kind === "appendix" ? "" : today);
  row["Номер"] = valueFor("Суффикс номера договора", "Номер");
  if (template?.kind === "appendix") {
    row["Номер договора"] = valueFor("Номер договора");
    row["Номер приложения"] = valueFor("Номер приложения");
    row["Дата приложения"] = valueFor("Дата приложения") || today;
  }
  row["Дата окончания размещения"] = valueFor("Дата окончания размещения");
  row["Срок размещения (дней)"] = valueFor("Срок размещения (дней)", "Срок размещения") || "30";
  row["Статус"] = "Черновик";

  return row;
}
