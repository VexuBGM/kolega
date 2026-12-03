import { bgDocuments } from "./bg-documents";

/**
 * Всички текстове на приложението на български. Друг език по-късно е още един
 * такъв файл със същите ключове.
 */
export const bg = {
  chat: {
    title: "Чат с KOLEGA",
    kolegaName: "KOLEGA",
    loading: "Зареждам разговора…",
    inputLabel: "Съобщение",
    placeholder: "Напиши съобщение…",
    send: "Изпрати",
    writing: "KOLEGA пише…",
    /** Докато пише колега, а не KOLEGA. */
    colleagueWriting: (name: string) => `${name} пише…`,
    /** Името на групата бутони, с които се избира колега. */
    choose: "Избери колега",
    /** Кратък ред, когато колега (или KOLEGA) пита друг колега. */
    asked: (from: string, to: string) => `${from} попита ${to}`,
    asks: "Попитани колеги",
    retry: "Опитай пак",
    replyFailed: "KOLEGA не успя да отговори. Съобщението ти е запазено.",
    toolsFailed:
      "Моделът не успя да свърши това: обърка се с инструментите си. Съобщението ти е запазено. Опитай пак, а ако се повтаря, смени модела.",
    sendFailed: "Съобщението не стигна до сървъра. Провери връзката и го изпрати пак.",
    loadFailed: "Разговорът не можа да се зареди. Презареди страницата.",
    /** Бутонът, който започва празен разговор (#180). */
    newChat: "Нов разговор",
    newChatFailed: "Не успях да започна нов разговор. Провери връзката и опитай пак.",
  },
  colleagues: {
    title: "Колеги",
    loading: "Зареждам…",
    missing: "Няма такъв колега.",
    failed: "Не успях да заредя колегата. Опитай пак.",
    chatTitle: (name: string) => `Чат с ${name}`,
    chatIntro: (name: string) =>
      `Тук говориш само с ${name}. Записите и паметта са общи с главния чат.`,
  },
  panel: {
    title: (name: string) => `Панел на ${name}`,
    none: "Този колега още няма панел.",
    broken: "Панелът не се събра. Ето какво не е наред:",
    catalog: "Блоковете на панела",
    preview: "Преглед на панела с примерни данни",
  },
  /** Настройките: моделите по роля и кошчето (#67), паметта (#59). */
  settings: {
    models: "Модели",
    modelsIntro: "Кой модел работи за всяка роля. Промяната важи от следващия отговор.",
    roles: {
      kolega: "KOLEGA",
      colleague: "Колегите",
      builder: "Строителят на колеги",
      codegen: "Генериране на код",
    },
    recommended: "препоръчан",
    recommendedHint: (model: string) => `Препоръчан: ${model}`,
    modelsLoading: "Зареждам моделите…",
    modelsFailed: "Моделите не можаха да се заредят. Презареди страницата.",
    chooseFailed: "Изборът не се запази. Опитай пак.",
    colleagues: "Колеги",
    colleaguesIntro: "Изтритият колега отива в кошчето за 30 дни с всичките си данни.",
    noColleagues: "Още нямаш колеги.",
    deleteColleague: "Изтрий",
    deleteColleagueLabel: (name: string) => `Изтрий ${name}`,
    confirmDelete: (name: string) =>
      `Да изтрия ли ${name}? Отива в кошчето и можеш да го върнеш до 30 дни.`,
    confirmYes: "Да, изтрий",
    confirmNo: "Отказ",
    trash: "Кошче",
    trashEmpty: "Кошчето е празно.",
    purgeOn: (date: string) => `Трие се завинаги на ${date}`,
    restore: "Върни",
    restoreLabel: (name: string) => `Върни ${name}`,
    colleaguesFailed: "Колегите не можаха да се заредят. Презареди страницата.",
    colleagueActionFailed: "Не успях. Опитай пак.",
    versions: "Версии",
    versionsLabel: (name: string) => `Версии на ${name}`,
    firstVersion: "Първата версия",
    currentVersion: "текуща",
    restoreVersion: "Върни",
    restoreVersionLabel: (version: number) => `Върни версия ${version}`,
    confirmRestoreVersion:
      "Да върна ли тази версия? Връщат се и спецификацията, и панелът. Записите, направени с по-новите версии, се скриват, но не се трият.",
    restoreVersionYes: "Да, върни",
    versionsFailed: "Версиите не можаха да се заредят.",
    link: "Настройки",
    back: "Към чата",
    title: "Настройки",
    memory: "Памет",
    memoryIntro:
      "Това KOLEGA и колегите помнят за теб между разговорите. Изтрий това, което не искаш да помнят.",
    kolegaMemory: "KOLEGA (обща памет)",
    empty: "Още нищо не помни.",
    remove: "Изтрий",
    removeLabel: (fact: string) => `Изтрий „${fact}“`,
    loading: "Зареждам паметта…",
    loadFailed: "Паметта не можа да се зареди. Презареди страницата.",
    removeFailed: "Фактът не се изтри. Опитай пак.",
  },
  /** Подредбата „Таблото отпред“: горната лента и закаченият чат. */
  layout: {
    kolegaRole: "Главен колега",
    chat: "Чат",
    /** Лентата долу на телефон: какво прави докосването. */
    openChat: "Отвори чата",
    closeChat: "Затвори чата",
    /** Авторът на последното съобщение, когато е на потребителя. */
    you: "Ти",
    resize: "Ширина на чата",
    /** Менюто вляво с колегите (#172). */
    menu: "Меню",
    openMenu: "Отвори менюто",
    closeMenu: "Затвори менюто",
  },
  home: {
    greeting: "Здравей",
    intro: "Ето колегите ти. Нов колега правиш, като го опишеш на KOLEGA.",
    newColleague: "Нов колега",
    newColleagueHint: "Опиши го на KOLEGA в чата",
  },
  health: {
    title: "Състояние",
    checking: "Проверявам…",
    serverOk: "Сървърът отговаря",
    serverDown: "Сървърът не отговаря",
    databaseOk: "Базата отговаря",
    databaseDown: "Базата не отговаря",
  },
  /** Същото съобщение е и в public/offline.html, която се показва при отваряне без мрежа. */
  offline: {
    banner: "Няма връзка. KOLEGA работи само онлайн.",
  },
  theme: {
    label: "Тема",
    system: "Системна",
    light: "Светла",
    dark: "Тъмна",
  },
  proposal: {
    accept: "Приеми",
    decline: "Откажи",
    /** Над картата в чата: кой на кого предлага запис (#66). */
    label: (from: string, to: string) => `${from} предлага на ${to}`,
    accepted: "Прието",
    declined: "Отказано",
    failed: "Не успях да запиша решението. Опитай пак.",
  },
  composer: {
    send: "Изпрати",
  },
  /** Страницата с компоненти: примерен текст. */
  showcase: {
    title: "Компоненти",
    intro: "Така изглеждат основните части на KOLEGA. Всичко тук е примерно.",
    colors: "Цветове",
    type: "Шрифт",
    display: "Unbounded за заглавия и числа",
    body: "Системен шрифт за текст",
    typeSamples: {
      "2xl": "18,4 км",
      xl: "Добро утро",
      lg: "Тренировки",
      base: "Днес имаш леко бягане по план.",
      sm: "Остават 19 дни до целта.",
      xs: "Последни 7 дни",
    },
    buttons: "Бутони",
    save: "Запиши тренировка",
    openPanel: "Отвори панела",
    back: "Назад",
    fields: "Полета",
    kilometres: "Километри",
    kilometresValue: "5,0",
    note: "Бележка",
    notePlaceholder: "Как мина?",
    cards: "Карти",
    colleagues: [
      { name: "Треньор", value: "18,4", unit: "км за 7 дни", note: "Днес: леко бягане, 5 км" },
      { name: "Финанси", value: "1 240", unit: "лв за ноември", note: "2 касови бележки чакат" },
      { name: "Организатор", value: "3", unit: "събития днес", note: "Следващо: 14:00, зъболекар" },
    ],
    chat: "Чат",
    coach: "Треньор",
    coachAsks: "Здравей. Колко бяга вчера и за колко време?",
    userAnswers: "7,5 км за 46:30. Накрая беше тежко.",
    coachSaved: "Записах го. Това е най-дългото ти бягане досега.",
    saved: "Записано: Дълго бягане · 7,5 км · 46:30",
    userAsks: "Кога да е следващото дълго?",
    coachProposes: "В неделя, 8 км с леко темпо. Да го сложа ли в графика ти?",
    proposalLabel: "Предложение към Организатора",
    proposalWhat: "Дълго бягане, 8 км",
    proposalWhen: "неделя, 6 декември, 9:00",
    composerPlaceholder: "Пиши на Треньора…",
    notSaved: "Нещо не се записа. Опитай пак.",
  },
  documents: bgDocuments,
} as const;

export const t = bg;
