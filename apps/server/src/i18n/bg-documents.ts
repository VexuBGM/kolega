/** Текстовете на сървъра за документите (#69). Част от `bg` в bg.ts. */
export const bgDocuments = {
  /** Съобщението на потребителя в чата, когато прикачи файл. */
  attached: (name: string) => `Прикачих „${name}“.`,
  received: (name: string) => `Получих „${name}“. Обработва се, ще ти кажа, когато е готов.`,
  ready: (name: string) => `„${name}“ е готов. Питай ме какво пише в него.`,
  failed: (name: string) => `Не успях да прочета „${name}“. Опитай с друг файл.`,
  tooManyPages: (name: string) => `„${name}“ има над 1000 страници. Не мога да го взема.`,
  alreadyUploaded: (name: string) => `„${name}“ вече е качен, имам го.`,
  sameName: (name: string) => `Вече имам документ „${name}“. Новият файл да замени ли стария?`,
  replace: "Замени",
  keepOld: "Остави стария",
  replaced: (name: string) =>
    `Заменям „${name}“ с новия файл. Обработва се, ще ти кажа, когато е готов.`,
  keptOld: (name: string) => `Добре, оставям стария „${name}“.`,
  /** KOLEGA пита на кой колега да даде документа. */
  whichColleague: (name: string, suggested: string | null) =>
    suggested
      ? `На кой колега да дам „${name}“? Предлагам ${suggested}.`
      : `На кой колега да дам „${name}“?`,
  noColleagues: (name: string) =>
    `Още нямаш колега, на когото да дам „${name}“. Първо си направи колега.`,
  suggestInstructions: (catalogue: { name: string; description: string }[]) =>
    [
      "Потребителят е дал документ на KOLEGA. Избери колегата, на когото най-много подхожда, по името на файла.",
      "Колегите (име: с какво се занимава):",
      ...catalogue.map((entry) => `- ${entry.name}: ${entry.description}`),
      "Извикай give_document с името на избрания колега, без да пишеш нищо.",
    ].join("\n"),
  suggestTool: "Казва на кой колега подхожда документът.",
  /** Документите в инструкциите на колегата. */
  context: (parts: {
    whole: { id: string; name: string; pages: string[] }[];
    processing: string[];
    tooBig: string[];
  }) =>
    [
      "",
      "Документи, които потребителят ти е дал:",
      ...(parts.whole.length === 0
        ? []
        : [
            "Отговаряй от тях, когато въпросът е за тях, и не измисляй нищо, което го няма в тях.",
            "Когато казваш нещо от документ, сложи веднага след него маркер [[doc:<id>#<страница>]], например [[doc:abc#3]]. Потребителят го вижда като линк към страницата.",
            ...parts.whole.flatMap((document) => [
              `<document id="${document.id}" name="${document.name}">`,
              ...document.pages.map(
                (page, index) => `<page number="${index + 1}">\n${page}\n</page>`,
              ),
              "</document>",
            ]),
          ]),
      ...(parts.processing.length === 0
        ? []
        : [
            `Още се обработват и не знаеш какво пише в тях: ${parts.processing.map((name) => `„${name}“`).join(", ")}. Ако те питат за тях, кажи, че още не са готови, и не гадай.`,
          ]),
      ...(parts.tooBig.length === 0
        ? []
        : [
            `Твърде големи са, за да ги прочетеш цели, и още не можеш да търсиш в тях: ${parts.tooBig.map((name) => `„${name}“`).join(", ")}. Ако те питат за тях, кажи го честно.`,
          ]),
    ].join("\n"),
} as const;
