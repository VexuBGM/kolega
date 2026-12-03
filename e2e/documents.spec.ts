/// <reference lib="dom" />
import { expect, type Page, test } from "@playwright/test";
import { makeTextPdf } from "../apps/server/src/documents/test-pdf.ts";

// Документ при колега през истинското приложение. Моделът е ехо моделът, а текстът се вади
// с фалшивия извличач (KOLEGA_EXTRACTOR=fake в playwright.config.ts): без Docling.
// Върви след останалите тестове в браузър, защото говори в същия чат.

const PAGES = [
  "План за тренировки.",
  "Седмица първа: леко бягане.",
  "Седмица трета: интервали 6 по 400 метра.",
  "Седмица четвърта: дълго бягане.",
  "Седмица пета: почивка.",
];

test.beforeEach(async ({ context }) => {
  await context.route(
    (url) => url.hostname !== "localhost",
    (route) => {
      throw new Error(`Отказана заявка извън машината: ${route.request().url()}`);
    },
  );
});

const texts = (page: Page) => page.getByTestId("chat-message-text");
const input = (page: Page) => page.getByRole("textbox", { name: "Съобщение" });

async function say(page: Page, text: string) {
  await input(page).fill(text);
  await input(page).press("Enter");
}

async function attach(page: Page, name: string, buffer: Buffer) {
  // Чака чатът да свърши с отговора: дотогава прикачването е спряно.
  await expect(page.getByRole("button", { name: "Прикачи документ" })).toBeEnabled();
  await page.getByTestId("attach-input").setInputFiles({ name, mimeType: "", buffer });
}

test("документ при Треньора: обработка, отговор с линк към страница 3, кошче", async ({ page }) => {
  await page.goto("/");
  await expect(texts(page).first()).toBeVisible();
  await say(page, "Треньор, здравей");
  // Разговорът е с Треньора: документът отива при него.
  await expect(texts(page).last()).toContainText("Чух те: „Треньор, здравей“");

  await test.step("качвам PDF от 5 страници: „обработва се“, после колегата казва, че е готов", async () => {
    await attach(page, "plan.pdf", Buffer.from(makeTextPdf(PAGES)));
    await expect(texts(page).filter({ hasText: "Получих „plan.pdf“. Обработва се" })).toHaveCount(
      1,
    );
    await expect(texts(page).last()).toHaveText("„plan.pdf“ е готов. Питай ме какво пише в него.");
  });

  await test.step("питам за страница 3: отговорът има линк, който отваря документа на нея", async () => {
    await say(page, "Треньор, какво пише за интервали?");
    const link = texts(page).last().getByRole("link", { name: "Отвори документа на страница 3" });
    await expect(link).toBeVisible();
    await link.click();
    await expect(page).toHaveURL(/\/dokumenti\/[\w-]+\?str=3$/);
    const third = page.getByRole("region", { name: "Страница 3" });
    await expect(third).toHaveAttribute("aria-current", "page");
    await expect(third).toContainText("интервали 6 по 400 метра");
    await expect(third).toBeInViewport();
  });

  await test.step("друг формат се отказва с ясно съобщение", async () => {
    await page.goto("/");
    await attach(page, "program.exe", Buffer.from("MZ"));
    await expect(page.getByRole("alert")).toContainText("Този формат не се приема");
  });

  await test.step("в настройките: изтривам с потвърждение и връщам от кошчето", async () => {
    // Настройките са долу в менюто (#172).
    await page.getByRole("button", { name: "Отвори менюто" }).click();
    await page.getByRole("link", { name: "Настройки" }).click();
    await expect(page).toHaveURL(/\/nastroiki$/);
    const coach = page.getByRole("region", { name: "Документи на Треньор" });
    const documents = coach.getByRole("list", { name: "Документи", exact: true });
    const trash = coach.getByRole("list", { name: "Кошче за документи" });
    await expect(documents).toContainText("plan.pdf");

    await documents.getByRole("button", { name: "Изтрий документа „plan.pdf“" }).click();
    await coach.getByRole("alertdialog").getByRole("button", { name: "Изтрий" }).click();
    await expect(trash).toContainText("plan.pdf");
    await expect(documents).not.toContainText("plan.pdf");

    await trash.getByRole("button", { name: "Върни документа „plan.pdf“" }).click();
    await expect(documents).toContainText("plan.pdf");
  });
});
