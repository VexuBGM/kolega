/// <reference lib="dom" />
import { expect, type Page, test } from "@playwright/test";

// Целият файл говори с един и същ чат в една база, затова е един тест със стъпки.
// Моделът е фалшивият „fake:echo“ от playwright.config.ts: без мрежа и без ключ.

const question = "Защо небето е синьо?";
const answerTo = (text: string) =>
  `Чух те: „${text}“. Аз съм фалшивият модел за проби и отговарям без истински AI.`;
/** Съобщение с този знак кара фалшивия модел да падне при първия опит. */
const failing = "[грешка] Колко е 2 + 2?";
/** Съобщение с този знак кара фалшивия модел да вика tool, който не съществува. */
const confused = "[инструмент] Запиши 30 минути бягане.";

test.beforeEach(async ({ context }) => {
  // Страницата не бива да иска нищо извън тази машина.
  await context.route(
    (url) => url.hostname !== "localhost",
    (route) => {
      throw new Error(`Отказана заявка извън машината: ${route.request().url()}`);
    },
  );
});

const messages = (page: Page) => page.getByTestId("chat-message");
const input = (page: Page) => page.getByRole("textbox", { name: "Съобщение" });

async function shown(page: Page) {
  return messages(page).evaluateAll((elements) =>
    elements.map((element) => [
      element.getAttribute("data-role"),
      element.querySelector('[data-testid="chat-message-text"]')?.textContent,
    ]),
  );
}

/** Записва всяко състояние на отговора, докато се пише, за да се види, че расте на части. */
async function watchStreaming(page: Page) {
  await page.evaluate(() => {
    const seen: string[] = [];
    Object.assign(window, { seenWhileStreaming: seen });
    new MutationObserver(() => {
      const text = document.querySelector(
        '[data-testid="chat-message"][data-streaming="true"] [data-testid="chat-message-text"]',
      )?.textContent;
      if (text && seen.at(-1) !== text) {
        seen.push(text);
      }
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
}

test("чат с KOLEGA през истинското приложение", async ({ page }) => {
  let intro = "";

  await test.step("при празна база KOLEGA се представя с 3 примера за колеги", async () => {
    await page.goto("/");

    await expect(messages(page)).toHaveCount(1);
    await expect(messages(page).first()).toHaveAttribute("data-role", "assistant");
    for (const text of ["KOLEGA", "Треньор", "Финанси", "Организатор"]) {
      await expect(messages(page).first()).toContainText(text);
    }
    intro = (await shown(page))[0]?.[1] ?? "";
  });

  await test.step("при втора посета представянето не се повтаря", async () => {
    await page.reload();

    await expect(messages(page)).toHaveCount(1);
    expect(await shown(page)).toEqual([["assistant", intro]]);
  });

  await test.step("отговорът се появява на части, докато се пише", async () => {
    await watchStreaming(page);
    await input(page).fill(question);
    await page.getByRole("button", { name: "Изпрати" }).click();

    await expect(messages(page)).toHaveCount(3);
    await expect(messages(page).last()).not.toHaveAttribute("data-streaming");
    expect(await shown(page)).toEqual([
      ["assistant", intro],
      ["user", question],
      ["assistant", answerTo(question)],
    ]);

    const seen = await page.evaluate(
      () => (window as unknown as { seenWhileStreaming: string[] }).seenWhileStreaming,
    );
    // Поне две различни междинни състояния, всяко е начало на крайния отговор и расте.
    const partial = seen.filter((text) => text !== answerTo(question));
    expect(partial.length).toBeGreaterThanOrEqual(2);
    for (const [index, text] of seen.entries()) {
      expect(answerTo(question).startsWith(text), text).toBe(true);
      expect(text.length).toBeGreaterThan(seen[index - 1]?.length ?? 0);
    }
  });

  await test.step("след презареждане разговорът е същият", async () => {
    await page.reload();

    await expect(messages(page)).toHaveCount(3);
    expect(await shown(page)).toEqual([
      ["assistant", intro],
      ["user", question],
      ["assistant", answerTo(question)],
    ]);
  });

  await test.step("при грешка от модела има съобщение на български и нищо не се губи", async () => {
    await input(page).fill(failing);
    await input(page).press("Enter");

    await expect(page.getByRole("alert")).toContainText("KOLEGA не успя да отговори");
    await expect(messages(page)).toHaveCount(4);
    expect((await shown(page)).at(-1)).toEqual(["user", failing]);

    // И след презареждане въпросът е там и може да се прати пак.
    await page.reload();
    await expect(messages(page)).toHaveCount(4);
    expect((await shown(page)).at(-1)).toEqual(["user", failing]);
    await expect(page.getByRole("alert")).toContainText("KOLEGA не успя да отговори");
  });

  await test.step("„Опитай пак“ отговаря на същото съобщение", async () => {
    await page.getByRole("button", { name: "Опитай пак" }).click();

    await expect(messages(page)).toHaveCount(5);
    await expect(messages(page).last()).not.toHaveAttribute("data-streaming");
    await expect(page.getByRole("alert")).toHaveCount(0);

    await page.reload();
    await expect(messages(page)).toHaveCount(5);
    expect(await shown(page)).toEqual([
      ["assistant", intro],
      ["user", question],
      ["assistant", answerTo(question)],
      ["user", failing],
      ["assistant", answerTo(failing)],
    ]);
  });

  // Колегата „Треньор“ идва от примерната спецификация, с която тръгва `pnpm dev`.
  const authors = (page: Page) =>
    messages(page).evaluateAll((elements) =>
      elements
        .filter((element) => element.getAttribute("data-role") === "assistant")
        .map((element) => element.getAttribute("data-author")),
    );

  await test.step("пиша името на колега и отговаря той, с името си над съобщението", async () => {
    await input(page).fill("Треньор");
    await input(page).press("Enter");

    // Предаване: чатът с KOLEGA води при колегата и разговорът продължава в неговия чат (#72).
    await expect(page).toHaveURL(/\/kolegi\/[^/?]+$/);
    await expect(page.getByRole("heading", { level: 1, name: "Треньор" })).toBeVisible();
    await expect(messages(page)).toHaveCount(7);
    await expect(messages(page).last()).not.toHaveAttribute("data-streaming");
    await expect(messages(page).last()).toHaveAttribute("data-author", "Треньор");
    expect(await authors(page)).toEqual(["KOLEGA", "KOLEGA", "KOLEGA", "Треньор"]);
  });

  await test.step("след презареждане се вижда кой е отговорил и разговорът е още при колегата", async () => {
    await page.reload();

    await expect(messages(page)).toHaveCount(7);
    expect(await authors(page)).toEqual(["KOLEGA", "KOLEGA", "KOLEGA", "Треньор"]);

    await input(page).fill("днес бягах 5 км за 30 минути");
    await input(page).press("Enter");

    await expect(messages(page)).toHaveCount(9);
    await expect(messages(page).last()).not.toHaveAttribute("data-streaming");
    await expect(messages(page).last()).toHaveAttribute("data-author", "Треньор");
  });

  await test.step("пиша „KOLEGA“ и разговорът се връща при него", async () => {
    await input(page).fill("KOLEGA, тук ли си?");
    await input(page).press("Enter");

    await expect(messages(page)).toHaveCount(11);
    await expect(messages(page).last()).not.toHaveAttribute("data-streaming");
    await expect(messages(page).last()).toHaveAttribute("data-author", "KOLEGA");

    await page.reload();
    await expect(messages(page)).toHaveCount(11);
    expect(await authors(page)).toEqual([
      "KOLEGA",
      "KOLEGA",
      "KOLEGA",
      "Треньор",
      "Треньор",
      "KOLEGA",
    ]);
  });

  await test.step("модел, който бърка tools и след поправките, дава разбираемо съобщение", async () => {
    await input(page).fill(confused);
    await input(page).press("Enter");

    await expect(page.getByRole("alert")).toContainText("обърка се с инструментите си");
    await expect(page.getByRole("alert")).toContainText("Съобщението ти е запазено");
    await expect(page.getByRole("button", { name: "Опитай пак" })).toBeVisible();
    await expect(messages(page)).toHaveCount(12);
    expect((await shown(page)).at(-1)).toEqual(["user", confused]);
  });

  // Паметта е тук, а не в свой файл: тя се пълни през същия разговор в същата база.
  const knee = "имам контузия на коляното";
  const coachMemory = () => page.getByRole("group", { name: "Треньор" });

  await test.step("казвам на Треньора за контузия и в настройките му виждам този факт", async () => {
    // С този знак ехо моделът записва текста след него в паметта на колегата.
    await input(page).fill(`Треньор, [запомни] ${knee}`);
    await input(page).press("Enter");
    await expect(messages(page)).toHaveCount(14);
    await expect(messages(page).last()).toHaveAttribute("data-author", "Треньор");
    await expect(messages(page).last()).not.toHaveAttribute("data-streaming");

    // Настройките са долу в менюто (#172).
    await page.getByRole("button", { name: "Отвори менюто" }).click();
    await page.getByRole("link", { name: "Настройки" }).click();
    await expect(page).toHaveURL(/\/nastroiki$/);
    await expect(coachMemory().getByText(knee)).toBeVisible();
    await expect(page.getByRole("group", { name: "KOLEGA (обща памет)" })).not.toContainText(knee);
  });

  await test.step("изтривам факта от настройките и той не се връща след презареждане", async () => {
    await coachMemory()
      .getByRole("button", { name: `Изтрий „${knee}“` })
      .click();
    await expect(coachMemory().getByText(knee)).toHaveCount(0);

    await page.reload();
    await expect(coachMemory()).toContainText("Още нищо не помни.");

    // Менюто остава отворено на лаптоп (помни се), затова линкът е на място.
    await page.getByRole("link", { name: "KOLEGA", exact: true }).click();
    await expect(messages(page)).toHaveCount(14);
  });
});
