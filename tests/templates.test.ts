import { describe, expect, test } from "bun:test";
import PizZip from "pizzip";
import { requiredHeaders, validateRow, type ContractRow } from "../src/contractData";
import { prepareDocument } from "../src/generate";
import { parseContractMessage } from "../src/parseMessage";
import { availableOptions, selectTemplate, templateAxes, templateIds } from "../src/templates";

function dataFor(id: string): ContractRow {
  const [family, kind, customer, executor] = id.split("-");
  return {
    "Тип документа": family === "ad" ? "Рекламный" : "Нативный",
    "Вид документа": kind === "contract" ? "Договор" : "Приложение",
    "Тип заказчика": customer === "ip" ? "ИП" : "ООО",
    "Тип исполнителя": executor === "ip" ? "ИП" : executor === "sz" ? "СЗ" : "ООО",
    "Дата договора": "31.01.2027",
    ...(kind === "contract" ? {
      "Номер": "Т9",
      "Адрес исполнителя": "г. Пример, ул. Тестовая, 7",
      "ИНН исполнителя": "000012340001",
      "ОГРНИП исполнителя": executor === "ip" ? "000040000000011" : "",
      "Паспорт исполнителя": executor === "sz" ? "Тестовые паспортные данные" : "",
      "КПП исполнителя": executor === "llc" ? "000000022" : "",
      "ОГРН исполнителя": executor === "llc" ? "0000400000033" : "",
      "Банк исполнителя": "Банк Тест",
      "Расчётный счёт": "00000000000000000021",
      "Корр. счёт": "00000000000000000321",
      "БИК": "000000031",
      "ИНН банка исполнителя": family === "native" ? "0000000041" : "",
    } : { "Номер договора": "Д-77/К", "Номер приложения": "7", "Дата приложения": "06.02.2027" }),
    "Исполнитель (полное название)": executor === "llc" ? "ООО «Пример & Партнёры»" : `${executor === "ip" ? "ИП " : ""}Образцов Иван Петрович`,
    "Исполнитель (кратко)": "Образцов И. П.",
    ...(executor === "llc" ? {
      "Должность подписанта исполнителя": "Директор отдела",
      "Представитель исполнителя (род. падеж)": "директора отдела Образцова Ивана Петровича",
      "Основание полномочий исполнителя": "доверенности № 42",
    } : {}),
    "Канал": "Тестовый канал",
    "Ссылка на канал": "https://t.me/example_channel",
    "Дата публикации": "13.02.2027",
    "Срок размещения (дней)": "12",
    "Стоимость": "29700",
    "НДС": executor === "sz" ? "НДС не облагается (НПД)" : executor === "ip" ? "НДС не облагается (УСН)" : "Включая НДС 7%",
    "E-mail исполнителя": "executor@example.test",
    "Мессенджер исполнителя": "@reference_executor",
    "Телефон исполнителя": "+79001234567",
    ...(family === "ad" ? {
      "Клиент (полное название)": "Общество с ограниченной ответственностью «Рекламодатель тест»",
      "Клиент (краткое название)": "ООО «Рекламодатель тест»",
      "ИНН клиента": "0000000011",
      "ОГРН клиента": "0000000000032",
      "Кто передаёт данные в ОРД": "Исполнитель",
      "Проект": "Проект пример",
    } : {}),
  };
}

function extract(docx: Buffer) {
  const zip = new PizZip(docx);
  const xml = zip.file("word/document.xml")!.asText();
  const text = [...xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join("");
  return { zip, xml, text };
}

describe("каталог шаблонов", () => {
  test("доступны все 24 сочетания, неполные строки не используют legacy", () => {
    const ids: string[] = [];
    for (const family of ["ad", "native"]) for (const kind of ["contract", "appendix"]) {
      for (const customer of ["ip", "llc"]) for (const executor of ["ip", "llc", "sz"]) {
        const id = `${family}-${kind}-${customer}-${executor}`;
        const row = dataFor(id);
        expect(selectTemplate(row).id).toBe(id);
        expect(availableOptions(row, 3).map(([key]) => key)).toEqual(["ip", "sz", "llc"]);
        ids.push(id);
      }
    }
    expect<string[]>(templateIds.toSorted()).toEqual(ids.toSorted());
    expect(validateRow({ "Маркировка": "Да", "Тип документа": "Нативный" })).toEqual(["«Вид документа»: укажите Договор / Приложение"]);
    expect(selectTemplate({ "Маркировка": "Нет", "Тип исполнителя": "Самозанятый" }).id).toBe("unmarked");
    expect(availableOptions({}, 0)).toEqual(Object.entries(templateAxes[0].options));
  });

  for (const id of templateIds) test(`рендер ${id}`, () => {
    const row = dataFor(id);
    expect(validateRow(row)).toEqual([]);
    const doc = prepareDocument(row);
    const { text, xml, zip } = extract(doc.docx);
    const isContract = row["Вид документа"] === "Договор";
    const isAd = row["Тип документа"] === "Рекламный";
    const executor = row["Тип исполнителя"];
    expect(text).not.toMatch(/\{\w+\}|\[[^\]]+\]|00\.00\.00|(?:^|\D)2026(?:\D|$)|undefined|_{2,} (?:\(ФИО\)|\/)\s*ФИО/);
    expect(xml).not.toMatch(/w:comment(?:Range|Reference)|w:highlight/);
    expect(zip.file(/^word\/comments/)).toHaveLength(0);
    expect(text).toContain(row["Тип заказчика"] === "ИП" ? "ЗаказчикИндивидуальный предприниматель Ерохнович" : "ЗаказчикОбщество с ограниченной ответственностью «Рассвет.Диджитал»");
    expect(text).toContain("Тестовый канал");
    expect(text).toContain("https://t.me/example_channel");
    expect(text).toContain("13.02.2027");
    expect(text).toContain("12 дней");
    expect(text).toContain("Двадцать девять тысяч семьсот");
    expect(text).toContain("executor@example.test@reference_executor+7 (900) 123-45-67");
    expect(text).toContain("Образцов И. П.");
    if (isContract) {
      expect(doc.fileName).toBe("Договор 31012027-Т9");
      expect(text).toStartWith("Договор № 31012027-Т9");
      expect(text).toContain("Приложение № 1к Договору № 31012027-Т9 от «31» января 2027 г.");
      expect(text).toContain("р/с 00000000000000000021");
      expect(text).toContain("ИНН: 000012340001");
      if (!isAd) expect(text).toContain("ИНН банка: 0000000041");
    } else {
      expect(doc.fileName).toBe("Приложение № 7 к договору Д-77/К");
      expect(text).toStartWith("Приложение № 7к Договору № Д-77/К от «31» января 2027 г.г. Москва«6» февраля 2027 г.");
      expect(text).not.toContain("Банковские реквизиты");
    }
    if (isAd) {
      expect(text).toContain("Проект пример");
      expect(text).toContain("ОРД принимает на себя Исполнитель");
      expect(text).toContain("ООО «Рекламодатель тест»");
      expect(text).toContain("25.02.2027");
    } else {
      expect(text).not.toContain("ОРД");
      expect(text).toContain("Информационное сопровождение");
    }
    expect(doc.privateDocument).toBe(isContract && executor === "СЗ");
    if (executor === "СЗ") {
      expect(text).toContain("предоставить Заказчику чек");
      if (isContract) expect(text).toContain("Тестовые паспортные данные");
      else expect(text).not.toContain("Паспорт");
    } else if (executor === "ООО") {
      expect(text).toContain("«Пример &amp; Партнёры», в лице директора отдела Образцова Ивана Петровича, действующего на основании доверенности № 42");
      expect(text).toContain("Директор отдела");
      expect(text).toContain("включает НДС по ставке 7%.");
      if (isContract) {
        expect(text).toContain("КПП: 000000022");
        expect(text).toContain("ОГРН: 0000400000033");
      }
    } else {
      expect(text).toContain("Индивидуальный предприниматель Образцов Иван Петрович");
      expect(text).toContain("346.11 НК РФ");
      if (isContract) expect(text).toContain("ОГРНИП: 000040000000011");
    }
  });

  test("legacy-шаблоны не требуют новых колонок", async () => {
    const row: ContractRow = {
      ...parseContractMessage(await Bun.file("fixtures/format1-original.txt").text()),
      "Номер": "С1", "ИНН клиента": "0000000001", "ОГРН клиента": "0000000000001",
    };
    for (const marking of ["Да", "Нет"]) {
      row["Маркировка"] = marking;
      expect(validateRow(row)).toEqual([]);
      const doc = prepareDocument(row);
      expect(doc.fileName).toEndWith("-С1");
      expect(extract(doc.docx).zip.file(/^word\/comments/)).toHaveLength(0);
    }
  });

  test("поля и проверки зависят от сочетания", () => {
    const appendix = dataFor("native-appendix-ip-sz");
    expect(requiredHeaders(appendix)).not.toContain("Паспорт исполнителя");
    expect(requiredHeaders(appendix)).not.toContain("ИНН клиента");
    expect(requiredHeaders(appendix)).not.toContain("ИНН исполнителя");
    expect(validateRow({ ...appendix, "Номер договора": "", "Дата договора": "31.02.2027" })).toEqual([
      "Некорректная дата: «31.02.2027» (ожидается ДД.ММ.ГГГГ)", "нет поля «Номер договора»",
    ]);
    expect(validateRow({ ...appendix, "НДС": "Включая НДС 7%" })[0]).toContain("НПД");
    const contract = dataFor("native-contract-ip-llc");
    expect(validateRow({ ...contract, "ОГРН исполнителя": "", "НДС": "Включая НДС" })).toEqual([
      "нет поля «ОГРН исполнителя»", "НДС: укажите «НДС не облагается (УСН)» или «Включая НДС <ставка>%»",
    ]);
    expect(validateRow({ ...dataFor("ad-contract-ip-sz"), "Паспорт исполнителя": "" })).toEqual(["нет поля «Паспорт исполнителя»"]);
    const advertising = { ...dataFor("ad-appendix-ip-llc"), "Срок размещения (дней)": "бессрочно" };
    expect(extract(prepareDocument(advertising).docx).text).toContain("бессрочно");
    expect(validateRow({ ...advertising, "Дата окончания размещения": "01.03.2027" })).toEqual(["Для бессрочного размещения очистите дату окончания"]);
  });
});
