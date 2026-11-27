import Docxtemplater from "docxtemplater";
import PizZip from "pizzip";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { templateData, validateRow, type ContractRow } from "./contractData";
import { documentTitle, requiresPassport, selectTemplate } from "./templates";

export function prepareDocument(row: ContractRow): { docx: Buffer; fileName: string; privateDocument: boolean } {
  const errors = validateRow(row);
  if (errors.length) throw new Error(`Ошибка: ${errors.join("; ")}`);

  const template = selectTemplate(row);
  const data = templateData(row, template);
  const directory = process.env.AUTO_DOC_V2_TEMPLATE_DIR;
  const path = directory && !template.legacy ? join(directory, basename(template.path)) : template.path;
  const zip = new PizZip(readFileSync(path));
  const doc = new Docxtemplater(zip, {
    paragraphLoop: true,
    linebreaks: true,
    nullGetter: (part) => { throw new Error(`Нет значения для поля шаблона {${part.value}}`); },
  });
  doc.render(data);
  const outZip = doc.getZip();
  const xml = outZip.file("word/document.xml")!.asText()
    .replace(/<w:(?:highlight|commentRangeStart|commentRangeEnd|commentReference)\b[^>]*\/>/g, "");
  outZip.file("word/document.xml", xml);
  for (const file of outZip.file(/^word\/comments\w*\.xml$/)) outZip.remove(file.name);
  for (const part of ["word/_rels/document.xml.rels", "[Content_Types].xml"]) {
    const file = outZip.file(part);
    if (file) outZip.file(part, file.asText().replace(/<(?:Relationship|Override)\b[^>]*"(?:[^"<>]*\/)?comments\w*\.xml"[^>]*\/>/g, ""));
  }
  return {
    docx: outZip.generate({ type: "nodebuffer" }),
    fileName: documentTitle(data, template),
    privateDocument: requiresPassport(row, template),
  };
}

if (import.meta.main) {
  const sample: ContractRow = {
    "Маркировка": "Да",
    "Дата договора": "25.09.2026",
    "Номер": "С1",
    "Проект": "RMR",
    "Клиент (полное название)": "Общество с ограниченной ответственностью «РЭДМЭДРОБОТ МСК»",
    "Клиент (краткое название)": "ООО «РЭДМЭДРОБОТ МСК»",
    "ИНН клиента": "7703435262",
    "ОГРН клиента": "5177746084632",
    "Канал": "Not Boring Tech",
    "Ссылка на канал": "https://t.me/notboring_tech",
    "Дата публикации": "28.09.2026",
    "Дата окончания размещения": "28.10.2026",
    "Срок размещения (дней)": "30",
    "Стоимость": "29700",
    "НДС": "НДС не облагается (УСН)",
    "Кто передаёт данные в ОРД": "Заказчик",
    "Тип исполнителя": "ИП",
    "Исполнитель (полное название)": "Индивидуальный предприниматель Стефанов Арсений Русланович",
    "Исполнитель (кратко)": "Стефанов А.Р.",
    "ИНН исполнителя": "773582532931",
    "ОГРНИП исполнителя": "320774600202420",
    "Адрес исполнителя": "124365, г. Москва, г. Зеленоград, д. 446, кв. 128",
    "Банк исполнителя": "ООО «Банк Точка»",
    "Расчётный счёт": "40802810001500095086",
    "Корр. счёт": "30101810745374525104",
    "БИК": "044525104",
    "E-mail исполнителя": "",
    "Мессенджер исполнителя": "@stefanov",
    "Телефон исполнителя": "+7 900 000-00-00",
    "Статус": "Черновик",
    "Ссылка на файл": "",
  };
  const { docx } = prepareDocument(sample);
  mkdirSync("out", { recursive: true });
  writeFileSync("out/test.docx", docx);
  console.log("written out/test.docx", docx.length, "bytes");
}
