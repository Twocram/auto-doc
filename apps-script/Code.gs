// Use bun run build:apps-script and paste out/Code.gs into Google Apps Script.
const CONFIG = {
  templateIds: {
    marked: "",
    unmarked: "",
    // "ad-contract-llc-ip": "ID Google Doc",
    // "native-appendix-ip-sz": "ID Google Doc",
  },
  driveFolderId: "",
};

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("Договоры")
    .addItem("Сгенерировать для текущей строки", "generateForActiveRow")
    .addToUi();
}

function generateForActiveRow() {
  const ui = SpreadsheetApp.getUi();
  const sheet = SpreadsheetApp.getActiveSheet();
  const rowNumber = sheet.getActiveCell().getRow();
  if (rowNumber < 2) {
    ui.alert("Выберите строку с данными, а не заголовок.");
    return;
  }

  const lastColumn = sheet.getLastColumn();
  const headers = sheet.getRange(1, 1, 1, lastColumn).getValues()[0].map((header) => String(header).trim());
  const statusColumn = headers.indexOf("Статус") + 1;
  const urlColumn = headers.indexOf("Ссылка на файл") + 1;
  if (!statusColumn || !urlColumn) {
    ui.alert("Добавьте колонки «Статус» и «Ссылка на файл».");
    return;
  }

  const cells = sheet.getRange(rowNumber, 1, 1, lastColumn).getValues()[0];
  const timezone = sheet.getParent().getSpreadsheetTimeZone();
  const row = Object.fromEntries(headers.map((header, i) => [header, cells[i] instanceof Date
    ? Utilities.formatDate(cells[i], timezone, "dd.MM.yyyy")
    : String(cells[i] ?? "")]));
  const status = sheet.getRange(rowNumber, statusColumn);
  const url = sheet.getRange(rowNumber, urlColumn);
  let copy;
  try {
    const errors = AutoDoc.validateRow(row);
    if (errors.length) throw new Error(errors.join("; "));
    const template = AutoDoc.selectTemplate(row);
    const templateId = CONFIG.templateIds[template.id];
    if (!templateId) throw new Error("В CONFIG.templateIds не указан ID шаблона «" + template.id + "»");

    const data = AutoDoc.templateData(row, template);
    const privateDocument = AutoDoc.requiresPassport(row, template);
    const folder = CONFIG.driveFolderId && !privateDocument ? DriveApp.getFolderById(CONFIG.driveFolderId) : DriveApp.getRootFolder();
    copy = DriveApp.getFileById(templateId).makeCopy(AutoDoc.documentTitle(data, template), folder);
    const doc = DocumentApp.openById(copy.getId());
    const body = doc.getBody();
    for (const [key, value] of Object.entries(data)) {
      body.replaceText("\\{" + key + "\\}", value.replace(/[\\$]/g, "\\$&"));
    }
    const leftover = body.getText().match(/\{[a-zA-Z]\w*\}/);
    if (leftover) throw new Error("Не удалось заполнить поле шаблона " + leftover[0]);
    body.editAsText().setBackgroundColor(null);
    doc.saveAndClose();
    deleteComments(copy.getId());
    if (!privateDocument) copy.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.EDIT);

    status.setValue("Сгенерирован");
    url.setValue(copy.getUrl());
    ui.alert("Готово: " + copy.getUrl() + (privateDocument ? "\nВладелец файла может выдать доступ на Google Drive." : ""));
  } catch (e) {
    try { copy?.setTrashed(true); } catch (_) { /* preserve original error */ }
    status.setValue("Ошибка: " + e.message);
    url.clearContent();
    ui.alert("Ошибка: " + e.message);
  }
}

// Копия может унаследовать комментарии из legacy-шаблона.
function deleteComments(fileId) {
  const token = ScriptApp.getOAuthToken();
  const auth = { headers: { Authorization: "Bearer " + token }, muteHttpExceptions: true };
  const endpoint = "https://www.googleapis.com/drive/v3/files/" + fileId + "/comments";
  const res = UrlFetchApp.fetch(endpoint + "?fields=comments(id)", auth);
  const comments = JSON.parse(res.getContentText()).comments || [];
  for (const c of comments) UrlFetchApp.fetch(endpoint + "/" + c.id, { ...auth, method: "delete" });
}
