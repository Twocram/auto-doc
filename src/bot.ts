import { Bot, InlineKeyboard, type Context } from "grammy";

import { config } from "./config";
import { activeFields, fieldError, passportField, signerFields, validateRow, type ContractRow } from "./contractData";
import { parseContractMessage, parsePrice, parseVat } from "./parseMessage";
import { appendRow } from "./sheets";
import { generateForRow } from "./pipeline";
import { lookupParties, type PartyInfo } from "./companyLookup";
import { availableOptions, normalizeExecutorType, requiresPassport, selectTemplate, templateAxes } from "./templates";

type Session = {
  stage: "selecting" | "awaitMessage" | "collecting" | "lookup" | "pick" | "review" | "editMenu" | "editing";
  row: ContractRow;
  promptId?: number;
  field?: string;
  dateConfirmed?: boolean;
  lookedUp?: string;
  candidates?: PartyInfo[];
};

const cancel = (kb = new InlineKeyboard()) => kb.text("❌ Отмена", "flow:cancel");
const sessionKey = (ctx: Context) => `${ctx.chat?.id}:${ctx.from?.id}`;
const dateToConfirm = (row: ContractRow) => selectTemplate(row).kind === "appendix" ? "Дата приложения" : "Дата договора";
const clientIds = ["ИНН клиента", "ОГРН клиента"];

async function prompt(ctx: Context, session: Session, text: string, keyboard = cancel()): Promise<void> {
  session.promptId = undefined;
  session.promptId = (await ctx.reply(text, { reply_markup: keyboard })).message_id;
}

async function consumeCallback(ctx: Context, session: Session): Promise<void> {
  session.promptId = undefined;
  await ctx.answerCallbackQuery();
  await ctx.editMessageReplyMarkup().catch(() => {});
}

function fieldPrompt(field: string, row: ContractRow): string {
  const labels: Record<string, string> = {
    "Номер": "Суффикс номера договора (например, С1; дата добавится автоматически)",
    "Номер договора": "Полный номер основного договора, как в оригинале (без знака №)",
    "Номер приложения": "Номер приложения (без знака №)",
    "Дата договора": `${selectTemplate(row).kind === "appendix" ? "Дата основного договора" : "Дата договора"} (ДД.ММ.ГГГГ)`,
    "Дата приложения": "Дата приложения (ДД.ММ.ГГГГ)",
    "Дата публикации": "Дата публикации (ДД.ММ.ГГГГ)",
    "Исполнитель (кратко)": "Фамилия и инициалы для подписи (например, Иванов И. И.)",
    [signerFields[0]]: "Должность подписанта для подписи (например, Генеральный директор)",
    [signerFields[1]]: "Должность и ФИО подписанта в родительном падеже (например, генерального директора Иванова Ивана Ивановича)",
    [signerFields[2]]: "Основание полномочий после «на основании» (например, Устава или доверенности от …)",
    [passportField]: "Паспорт исполнителя: серия, номер, кем и когда выдан" + (selectTemplate(row).advertising ? "" : ", код подразделения"),
  };
  return labels[field] ?? field;
}

async function showPreview(ctx: Context, session: Session): Promise<void> {
  session.stage = "review";
  const details = activeFields(session.row)
    .filter((field) => session.row[field]?.trim())
    .map((field) => `${field}: ${field === passportField ? "заполнено, значение скрыто" : session.row[field]}`);
  const intro = selectTemplate(session.row).kind === "contract"
    ? "Проверьте данные договора с приложением № 1:"
    : "Проверьте данные отдельного приложения:";
  let text = intro + "\n";
  for (const detail of details) {
    if (text.length + detail.length > 3900) {
      await ctx.reply(text);
      text = "";
    }
    text += `\n${detail.slice(0, 3800)}`;
  }
  await prompt(ctx, session, text, cancel(new InlineKeyboard()
    .text("✅ Сгенерировать", "review:generate")
    .text("✏️ Исправить", "review:edit").row()));
}

async function askNext(ctx: Context, session: Session, isCurrent: () => boolean): Promise<void> {
  const row = session.row;
  const confirmation = dateToConfirm(row);
  if (!session.dateConfirmed && !fieldError(row, confirmation)) {
    session.stage = "collecting";
    session.field = confirmation;
    await prompt(ctx, session, `${confirmation}: ${row[confirmation]}. Подтвердите или пришлите другую дату в формате ДД.ММ.ГГГГ.`,
      cancel(new InlineKeyboard().text(`Оставить ${row[confirmation]} (Мск)`, "datekeep").row()));
    return;
  }

  const field = activeFields(row).find((name) => fieldError(row, name));
  if (!field) return showPreview(ctx, session);
  const query = row["Клиент (краткое название)"];
  if (clientIds.includes(field) && query && !row[field]?.trim() && session.lookedUp !== query) {
    session.stage = "lookup";
    session.promptId = undefined;
    session.lookedUp = query;
    await ctx.reply("Ищу ИНН/ОГРН клиента в ЕГРЮЛ…");
    const parties = (await lookupParties(query)).filter(({ inn, ogrn }) =>
      (!row["ИНН клиента"] || row["ИНН клиента"] === inn) && (!row["ОГРН клиента"] || row["ОГРН клиента"] === ogrn));
    if (!isCurrent()) return;
    if (parties.length === 1) {
      row["ИНН клиента"] = parties[0].inn;
      row["ОГРН клиента"] = parties[0].ogrn;
      await ctx.reply(`Нашёл: ${parties[0].name}\nИНН ${parties[0].inn}, ОГРН ${parties[0].ogrn} — проверьте в превью.`);
      if (isCurrent()) await askNext(ctx, session, isCurrent);
      return;
    }
    if (parties.length > 1) {
      session.candidates = parties;
      session.stage = "pick";
      const kb = new InlineKeyboard();
      parties.forEach((party, i) => kb.text(`${party.inn} — ${party.name.slice(0, 40)}`, `pick:${i}`).row());
      kb.text("Ввести вручную", "pick:manual").row();
      await prompt(ctx, session, "Нашлось несколько компаний — выберите нужную:", cancel(kb));
      return;
    }
  }
  session.stage = "collecting";
  session.field = field;
  const error = row[field]?.trim() ? `${fieldError(row, field)}.\n` : "";
  await prompt(ctx, session, `${error}${fieldPrompt(field, row)}:`);
}

async function askTemplate(ctx: Context, session: Session): Promise<void> {
  const index = templateAxes.findIndex(({ field }) => !session.row[field]);
  const { question, options } = templateAxes[index];
  const available = availableOptions(session.row, index);
  const unavailable = Object.entries(options).filter(([key]) => !available.some(([id]) => id === key)).map(([, label]) => label);
  const kb = new InlineKeyboard();
  for (const [id, label] of available) kb.text(label, `select:${index}:${id}`);
  const previous = templateAxes.slice(0, index).map(({ field }) => session.row[field]).join(" / ");
  const info = unavailable.length ? `\nДля этого сочетания нет шаблона: ${unavailable.join(", ")}.` : "";
  if (index > 0) kb.row().text("« Назад", "select:back");
  await prompt(ctx, session, `${previous ? previous + "\n\n" : ""}${question}${info}`, cancel(kb.row()));
}

async function askForDetails(ctx: Context, session: Session): Promise<void> {
  const template = selectTemplate(session.row);
  session.stage = "awaitMessage";
  const dates = template.kind === "appendix"
    ? "Номер договора (полный), дата договора, номер и дата приложения"
    : "Дата договора, номер (суффикс, например С1)";
  const sensitive = requiresPassport(session.row, template)
    ? "\nДля договора нужен паспорт исполнителя. Добавьте его только в этом личном чате или заполните строку напрямую в закрытой таблице."
    : "";
  await prompt(ctx, session, `${templateAxes.map(({ field }) => session.row[field]).join(" / ")}\n\n` +
    `Пришлите известные данные одним сообщением — остальное уточню:\n${dates}\n` +
    "Исполнитель: имя/название, реквизиты и контакты\n" +
    (template.advertising ? "Проект и данные клиента (рекламодателя)\n" : "") +
    "Публикация в канале: название и ссылка\nДата публикации и срок размещения\nСтоимость услуг и НДС" + sensitive,
  cancel(new InlineKeyboard().text("« Параметры шаблона", "select:restart").row()));
}

const privateNotice = "\nДокумент с паспортными данными: доступ по ссылке не открывался. Владелец файла может выдать доступ на Google Drive.";

async function runGeneration(ctx: Context, row: ContractRow): Promise<void> {
  await ctx.reply("Генерирую документ…");
  try {
    const rowNumber = await appendRow(row);
    const result = await generateForRow(rowNumber);
    if ("error" in result) {
      await ctx.reply(`Строка ${rowNumber} записана, но генерация не удалась: ${result.error}\n\nИсправьте данные в таблице и запустите /generate ${rowNumber}`);
    } else {
      await ctx.reply(`Готово: ${result.url}\n\nСтрока ${rowNumber} в таблице обновлена.${result.privateDocument ? privateNotice : ""}`);
    }
  } catch (e) {
    await ctx.reply(`Ошибка записи в таблицу: ${(e as Error).message}`);
  }
}

export function createBot(options: Pick<typeof config, "telegramToken" | "telegramAllowedIds"> = config): Bot {
  const bot = new Bot(options.telegramToken);
  const sessions = new Map<string, Session>();
  const get = (ctx: Context) => sessions.get(sessionKey(ctx));
  const next = (ctx: Context, session: Session) => askNext(ctx, session, () => get(ctx) === session);
  const start = async (ctx: Context) => {
    if (!ctx.from) return;
    const session: Session = { stage: "selecting", row: {} };
    sessions.set(sessionKey(ctx), session);
    await askTemplate(ctx, session);
  };
  const current = async (ctx: Context, stage?: Session["stage"]) => {
    const session = get(ctx);
    if (!session || !session.promptId || session.promptId !== ctx.callbackQuery?.message?.message_id || (stage && session.stage !== stage)) {
      await ctx.answerCallbackQuery("Кнопка устарела. Продолжите с последнего шага или начните заново: /new");
      return;
    }
    return session;
  };

  bot.command("start", async (ctx) => {
    await ctx.reply("/new — сформировать документ\n/generate <строка> — перегенерировать документ по строке\n/cancel — отменить создание", {
      reply_markup: new InlineKeyboard().text("📄 Сформировать документ", "new"),
    });
  });
  bot.command("new", start);
  bot.callbackQuery("new", async (ctx) => {
    await ctx.answerCallbackQuery();
    await start(ctx);
  });
  bot.callbackQuery("select:restart", async (ctx) => {
    const session = await current(ctx);
    if (!session) return;
    await consumeCallback(ctx, session);
    await start(ctx);
  });

  bot.command("cancel", async (ctx) => {
    sessions.delete(sessionKey(ctx));
    await ctx.reply("Создание документа отменено. Чтобы начать заново — /new.");
  });
  bot.callbackQuery("flow:cancel", async (ctx) => {
    const session = await current(ctx);
    if (!session) return;
    sessions.delete(sessionKey(ctx));
    await ctx.answerCallbackQuery();
    await ctx.editMessageText("Создание документа отменено. Чтобы начать заново — /new.");
  });

  bot.callbackQuery("select:back", async (ctx) => {
    const session = await current(ctx, "selecting");
    if (!session) return;
    const index = templateAxes.findIndex(({ field }) => !session.row[field]);
    if (index < 1) return ctx.answerCallbackQuery();
    delete session.row[templateAxes[index - 1].field];
    await consumeCallback(ctx, session);
    await askTemplate(ctx, session);
  });
  bot.callbackQuery(/^select:(\d):([a-z]+)$/, async (ctx) => {
    const session = await current(ctx, "selecting");
    if (!session) return;
    const index = templateAxes.findIndex(({ field }) => !session.row[field]);
    const choice = index === Number(ctx.match[1]) && availableOptions(session.row, index).find(([id]) => id === ctx.match[2]);
    if (!choice) return ctx.answerCallbackQuery("Нет шаблона для этого сочетания.");
    const picked = { ...session.row, [templateAxes[index].field]: choice[1] };
    const last = index === templateAxes.length - 1;
    if (last && requiresPassport(picked) && (ctx.chat?.type !== "private" || !options.telegramAllowedIds.includes(ctx.from.id))) {
      await ctx.answerCallbackQuery({
        text: "Договор с паспортными данными доступен в личном чате для разрешённых пользователей или напрямую из закрытой таблицы.",
        show_alert: true,
      });
      return;
    }
    session.row = picked;
    await consumeCallback(ctx, session);
    if (last) await askForDetails(ctx, session);
    else await askTemplate(ctx, session);
  });

  bot.command("generate", async (ctx) => {
    const rowNumber = Number(ctx.match);
    if (!Number.isInteger(rowNumber) || rowNumber < 2) {
      await ctx.reply("Укажите номер строки: /generate 2");
      return;
    }
    await ctx.reply(`Генерирую по строке ${rowNumber}…`);
    const result = await generateForRow(rowNumber);
    await ctx.reply("error" in result ? `Ошибка: ${result.error}` : `Готово: ${result.url}${result.privateDocument ? privateNotice : ""}`);
  });

  bot.callbackQuery("review:generate", async (ctx) => {
    const session = await current(ctx, "review");
    if (!session) return;
    const errors = validateRow(session.row);
    await consumeCallback(ctx, session);
    if (errors.length) return next(ctx, session);
    if (get(ctx) !== session) return;
    sessions.delete(sessionKey(ctx));
    await runGeneration(ctx, session.row);
  });
  bot.callbackQuery("review:edit", async (ctx) => {
    const session = await current(ctx, "review");
    if (!session) return;
    await consumeCallback(ctx, session);
    session.stage = "editMenu";
    const kb = new InlineKeyboard();
    const selection = new Set<string>(templateAxes.map(({ field }) => field));
    activeFields(session.row).forEach((field, i) => {
      if (!selection.has(field)) kb.text(field, `edit:${i}`).row();
    });
    kb.text("« К превью", "edit:back").text("Сменить шаблон", "select:restart").row();
    await prompt(ctx, session, "Какое поле исправить?", cancel(kb));
  });
  bot.callbackQuery("edit:back", async (ctx) => {
    const session = await current(ctx, "editMenu");
    if (!session) return;
    await consumeCallback(ctx, session);
    await showPreview(ctx, session);
  });
  bot.callbackQuery(/^edit:(\d+)$/, async (ctx) => {
    const session = await current(ctx, "editMenu");
    if (!session) return;
    const field = activeFields(session.row)[Number(ctx.match[1])];
    if (!field || templateAxes.some((axis) => axis.field === field)) return ctx.answerCallbackQuery("Поле не найдено");
    await consumeCallback(ctx, session);
    session.stage = "editing";
    session.field = field;
    const value = field === passportField ? "скрыто" : session.row[field] || "—";
    await prompt(ctx, session, `${fieldPrompt(field, session.row)}.\nТекущее значение: ${value}\nПришлите новое значение (для очистки необязательного поля — «-»):`);
  });
  bot.callbackQuery(/^pick:(\d+|manual)$/, async (ctx) => {
    const session = await current(ctx, "pick");
    if (!session) return;
    const party = session.candidates?.[Number(ctx.match[1])];
    if (!party && ctx.match[1] !== "manual") return ctx.answerCallbackQuery("Вариант не найден");
    if (party) {
      session.row["ИНН клиента"] = party.inn;
      session.row["ОГРН клиента"] = party.ogrn;
    }
    await consumeCallback(ctx, session);
    await next(ctx, session);
  });
  bot.callbackQuery("datekeep", async (ctx) => {
    const session = await current(ctx, "collecting");
    if (!session) return;
    if (session.field !== dateToConfirm(session.row) || session.dateConfirmed) return ctx.answerCallbackQuery();
    session.dateConfirmed = true;
    await consumeCallback(ctx, session);
    await next(ctx, session);
  });

  bot.on("message:text", async (ctx) => {
    const session = get(ctx);
    if (!session) return;
    const text = ctx.message.text.trim();
    if ((session.stage === "collecting" || session.stage === "editing") && session.field) {
      const field = session.field;
      const value = text === "-" ? "" : field === "Стоимость" ? parsePrice(text)
        : field === "НДС" ? parseVat(text, session.row["Тип исполнителя"]) : text;
      const updated = { ...session.row, [field]: value };
      const error = fieldError(updated, field);
      if (error) {
        await ctx.reply(error + ". Попробуйте ещё раз:");
        return;
      }
      if (session.stage === "editing" && value !== session.row[field] && /(полное|краткое) название/.test(field) && field.startsWith("Клиент")) {
        if (field === "Клиент (полное название)") delete updated["Клиент (краткое название)"];
        for (const id of clientIds) delete updated[id];
        session.lookedUp = undefined;
      }
      session.row = updated;
      if (field === dateToConfirm(updated)) session.dateConfirmed = true;
      await next(ctx, session);
      return;
    }

    if (session.stage === "awaitMessage") {
      const parsed = parseContractMessage(text, session.row);
      const template = selectTemplate(session.row);
      const mismatch = templateAxes.slice(1).some(({ field }) => {
        const value = field === "Тип исполнителя" ? normalizeExecutorType(parsed[field] ?? "") : parsed[field];
        return value && value.toLowerCase() !== session.row[field].toLowerCase();
      });
      if (mismatch || (parsed["Маркировка"] && (parsed["Маркировка"] === "Да") !== template.advertising)) {
        await ctx.reply("Параметры в сообщении не совпадают с выбранным шаблоном. Исправьте данные или измените параметры через /new.");
        return;
      }
      const row = { ...parsed, ...session.row };
      const fields = activeFields(row, template);
      if (!["Исполнитель (полное название)", "Канал", "Стоимость", "Дата публикации", "Клиент (полное название)"].some((field) => fields.includes(field) && row[field]?.trim())) {
        await ctx.reply("Не удалось распознать данные. Пришлите хотя бы одно известное поле, например «Исполнитель: …» или «Канал: …».");
        return;
      }
      session.row = Object.fromEntries([...fields, "Статус"].map((field) => [field, row[field] ?? ""]));
      await next(ctx, session);
      return;
    }

    if (session.stage === "selecting") await ctx.reply("Выберите вариант кнопками под вопросом или /cancel для выхода.");
    if (session.stage === "review" || session.stage === "editMenu" || session.stage === "pick") await ctx.reply("Выберите действие кнопками или /cancel для выхода.");
  });

  return bot;
}
