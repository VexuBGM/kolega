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
    retry: "Опитай пак",
    replyFailed: "KOLEGA не успя да отговори. Съобщението ти е запазено.",
    sendFailed: "Съобщението не стигна до сървъра. Провери връзката и го изпрати пак.",
    loadFailed: "Разговорът не можа да се зареди. Презареди страницата.",
  },
  health: {
    title: "Състояние",
    checking: "Проверявам…",
    serverOk: "Сървърът отговаря",
    serverDown: "Сървърът не отговаря",
    databaseOk: "Базата отговаря",
    databaseDown: "Базата не отговаря",
  },
} as const;

export const t = bg;
