import { expect, test } from "bun:test";
import type { InlineKeyboardMarkup, Message, User } from "grammy/types";
import { createBot } from "../src/bot";

function harness(allowed = false) {
  const from: User = { id: 101, is_bot: false, first_name: "Тест" };
  const chat = { id: from.id, type: "private" as const, first_name: from.first_name };
  const bot = createBot({ telegramToken: "123:test", telegramAllowedIds: allowed ? [from.id] : [] });
  const me = { id: 123, is_bot: true as const, first_name: "Test Bot", username: "example_bot" };
  bot.botInfo = {
    ...me, can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false,
    can_connect_to_business: false, has_main_web_app: false, has_topics_enabled: false,
    allows_users_to_create_topics: false, can_manage_bots: false, supports_join_request_queries: false,
  };
  let counter = 1;
  let answer = "";
  const replies: Message.TextMessage[] = [];
  bot.api.config.use(async (prev, method, payload) => {
    let result: Message.TextMessage | true = true;
    if (method === "sendMessage") {
      const args = payload as { text: string; reply_markup?: InlineKeyboardMarkup };
      result = { message_id: ++counter, chat, from: me, text: args.text, reply_markup: args.reply_markup, date: 0 };
      replies.push(result);
    } else if (method === "answerCallbackQuery") {
      answer = (payload as { text?: string }).text ?? "";
    } else if (method !== "editMessageReplyMarkup" && method !== "editMessageText") {
      throw new Error(`Неожиданный запрос Telegram: ${method}`);
    }
    return { ok: true, result } as Awaited<ReturnType<typeof prev>>;
  });

  const last = () => replies.at(-1)!;
  const choices = () => last().reply_markup?.inline_keyboard.flat().map((button) => button.text);
  async function text(text: string) {
    await bot.handleUpdate({ update_id: ++counter, message: {
      message_id: ++counter, date: 0, from, chat, text,
      ...(text.startsWith("/") ? { entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0].length }] } : {}),
    } });
  }
  async function click(data: string, message = last()) {
    await bot.handleUpdate({ update_id: ++counter, callback_query: { id: String(counter), from, message, chat_instance: "test", data } });
  }
  return { text, click, last, choices, answer: () => answer };
}

const llcDetails = `Номер договора: Реестр-42/7
Дата договора: 05.01.2027
Номер приложения: 12
Дата приложения: 12.02.2027
Исполнитель: ООО «Пример»
ФИО подписанта (кратко): Петров И. И.
Должность подписанта исполнителя: Генеральный директор
Представитель исполнителя (род. падеж): генерального директора Петрова Ивана Ивановича
Основание полномочий исполнителя: Устава
Канал: Тестовый блог
Дата публикации: 15.02.2027
Стоимость: 42 000
НДС: 7%`;

test("бот спрашивает параметры по порядку и предлагает оба новых договора", async () => {
  const bot = harness();
  await bot.text("/new");
  expect(bot.last().text).toContain("Какой тип документа?");
  await bot.click("select:0:ad");
  expect(bot.choices()).toContain("Договор");
  await bot.click("select:1:contract");
  expect(bot.choices()).toContain("ИП");
  await bot.click("select:2:ip");
  expect(bot.choices()).toContain("СЗ");
  await bot.click("select:3:sz");
  expect(bot.answer()).toContain("личном чате для разрешённых пользователей");

  await bot.text("/new");
  for (const data of ["select:0:native", "select:1:contract", "select:2:ip"]) await bot.click(data);
  expect(bot.choices()).toContain("ООО");
  await bot.click("select:3:llc");
  expect(bot.last().text).toContain("Нативный / Договор / ИП / ООО");
  expect(bot.last().text).toContain("Пришлите известные данные");
});

test("бот собирает нативное приложение к действующему договору и проверяет правки", async () => {
  const bot = harness();
  await bot.text("/new");
  for (const data of ["select:0:native", "select:1:appendix", "select:2:ip", "select:3:llc"]) await bot.click(data);
  await bot.text("Исполнитель: ИП Образцов Иван Петрович");
  expect(bot.last().text).toContain("не совпадают с выбранным шаблоном");
  await bot.text(llcDetails);
  expect(bot.last().text).toContain("Дата приложения: 12.02.2027");
  await bot.click("datekeep");
  const review = bot.last();
  expect(review.text).toContain("Номер договора: Реестр-42/7");
  expect(review.text).toContain("Номер приложения: 12");
  expect(review.text).not.toMatch(/ИНН исполнителя|Паспорт|ОРД/);
  await bot.click("review:edit");
  const button = bot.last().reply_markup!.inline_keyboard.flat().find((button) => button.text === "Дата приложения")!;
  await bot.click("callback_data" in button ? button.callback_data : "");
  await bot.text("31.02.2027");
  expect(bot.last().text).toContain("Некорректная дата");
  await bot.text("17.02.2027");
  expect(bot.last().text).toContain("Дата приложения: 17.02.2027");
  await bot.text("/new");
  await bot.click("review:generate", review);
  expect(bot.answer()).toContain("устарела");
  expect(bot.last().text).toContain("Какой тип документа?");
});

test.each(["ad", "native"])("паспорт договора СЗ скрыт в превью (%s)", async (family) => {
  const bot = harness(true);
  await bot.text("/new");
  for (const data of [`select:0:${family}`, "select:1:contract", "select:2:ip", "select:3:sz"]) await bot.click(data);
  const advertiser = family === "ad" ? `
Проект: Тестовый проект
Данные клиента: ООО «Пример»
ИНН клиента: 0000000001
ОГРН клиента: 0000000000001
Ссылка на канал: https://t.me/example_channel` : "";
  await bot.text(`Номер: С1
Дата договора: 01.02.2027
Исполнитель: Самозанятая Образцова Анна Ивановна
ИНН: 000000000001
Адрес: г. Тестовый, ул. Примерная, 1
Паспорт: скрытые тестовые данные
Канал: Тестовый блог
Дата публикации: 15.02.2027
Стоимость: 42 000${advertiser}`);
  await bot.click("datekeep");
  expect(bot.last().text).toContain("Паспорт исполнителя: заполнено, значение скрыто");
  expect(bot.last().text).not.toContain("скрытые тестовые данные");
  expect(bot.last().text).toContain("НДС не облагается (НПД)");
});
