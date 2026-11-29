# Генериран UI от каталог компоненти

Issue: [#12](https://github.com/VexuBGM/kolega/issues/12). Проучено на 2026-11-29.

## Въпрос

Какви подходи позволяват на AI да опише **изглед** декларативно (JSON/спецификация), който приложението рендерира от фиксиран каталог компоненти? Колко безопасни, преносими между модели (вкл. по-слаби локални) и разширяеми са? Може ли изгледът да се запази и после да се редактира през чата?

## Кратък отговор

- Има три семейства подходи. Само първите две отговарят на правилото за v1 „AI не пише свободен код“:
  1. **Tool call → готов компонент.** Моделът извиква tool с типизирани аргументи и приложението рендерира един предварително написан компонент. Примери: Vercel AI SDK UI, CopilotKit `useComponent`.
  2. **Декларативна спецификация от каталог.** Моделът съставя дърво от компоненти от каталога като данни. Примери: Google A2UI, Vercel `json-render`, OpenUI Lang (Thesys).
  3. **Свободен HTML/JS в sandboxed iframe.** Примери: MCP Apps (бившият MCP-UI), OpenAI Apps SDK widgets. **Не става за v1:** това е точно свободен код, само че изолиран.
- **Препоръка за KOLEGA:** собствена тънка спецификация в стила на A2UI/json-render. Тя е плосък списък от елементи с `id` и деца по `id`, валидира се със Zod/JSON Schema и пази данните отделно (data binding по път). Ще пишем на TypeScript.
  - Причината за плоската форма: constrained decoding при Claude **не поддържа рекурсивни schemas**, а при llama.cpp вложените `$ref` са счупени. Плоската форма е нерекурсивна, затова моделът може да бъде ограничен по граматика дори при локални модели.
  - `json-render` (Apache-2.0, Zod, React) е най-близо до готова библиотека. A2UI v1.0 е най-пълната отворена спецификация, но е по-тежка.
  - Изборът между тях е отделно решение за имплементацията.
- **Запазване и редакция.** Тъй като изгледът е чист JSON, той се пази в базата като документ на модула. Моделът го редактира, като получи текущата спецификация и върне нова версия (или patch по `id`). Нито една от библиотеките не дава това наготово: това е наша логика, но формата го прави лесно.

## Подходи един по един

### 1. Vercel AI SDK: `streamUI` (RSC) срещу AI SDK UI

- AI SDK RSC, където е `streamUI`, е **експериментален**. Vercel пишат: "We recommend using AI SDK UI for production." ([AI SDK RSC overview](https://ai-sdk.dev/docs/ai-sdk-rsc/overview)). Освен това е обвързан с React Server Components и Next.js.
- В AI SDK UI generative UI е „свързване на резултата от tool call с React компонент“. Tool-ът се дефинира с `inputSchema` (Zod) в `streamText`. На клиента `useChat` дава `message.parts` с тип `tool-<name>` и състояния `input-available` / `output-available` / `output-error` ([Generative User Interfaces](https://ai-sdk.dev/docs/ai-sdk-ui/generative-user-interfaces)).
- **Безопасност:** висока. Моделът дава само аргументи, а компонентът е наш код.
- **Преносимост:** добра. AI SDK е model-agnostic и има провайдъри за Anthropic, OpenAI и OpenAI-compatible (Ollama, llama.cpp server). Това е общо знание за AI SDK, не идва от горните страници.
- **Ограничение:** един tool е един фиксиран компонент. Няма композиция („графика + списък в карта“), освен ако не я опишем сами в аргументите. Добре е като транспорт, но не е формат на изглед.

### 2. Google A2UI

- Отворен протокол с лиценз Apache 2.0, текуща версия v1.0 ([a2ui.org](https://a2ui.org/), [GitHub](https://github.com/google/A2UI)). Описва UI като данни, валидира входа и изхода спрямо schema и забранява изпълним код ("disallowing arbitrary executable code", README).
- **Каталог.** JSON документ с `catalogId`, `components` (всеки компонент е JSON Schema) и `functions`. Клиентът обявява `supportedCatalogIds`, а агентът избира каталог за всяка повърхност. Ако няма съвпадение, агентът не праща UI. Има базов каталог с 18 компонента и 14 функции, но той не е задължителен. Компонентите могат да ограничават `allowedParents`/`allowedChildren` ([Catalogs](https://a2ui.org/concepts/catalogs/)).
- **Формат.** Съобщенията са `createSurface`, `updateComponents`, `updateDataModel` и `deleteSurface`. Компонентите са **плосък списък** с `id`, като родител сочи децата си по `id` (adjacency list). Задължителен е компонент `root`, а редът на пристигане няма значение. Данните са отделен data model с bindings по JSON Pointer (`{"@path": "/..."}`). Действията на потребителя се връщат към агента като `action`. Има и кодове за грешки като `VALIDATION_FAILED` и `UNALLOWED_CHILD` ([Spec v1.0](https://a2ui.org/specification/v1.0-a2ui/)).
- **Транспорт:** не зависи от транспорта (AG-UI, A2A, MCP, SSE, WebSocket). Има renderers за React, Lit, Angular, Flutter, SwiftUI и Compose.
- **Оценка.** Безопасността е висока (клиентът притежава каталога) и разширяемостта е отлична (собствени каталози). Протоколът е сравнително тежък: surfaces, функции от двете страни и версии v0.9/v1.0 с различен синтаксис. Генераторът от SDK-то ползва каталога и за system prompt, и за валидация на изхода на модела ([Catalogs](https://a2ui.org/concepts/catalogs/)).

### 3. Vercel Labs `json-render`

- Библиотека с лиценз Apache-2.0 и около 20k звезди ([GitHub](https://github.com/vercel-labs/json-render)). Части от нея са маркирани experimental.
- **Каталог.** `defineCatalog(schema, { components, actions })`, като всеки компонент има Zod `props` и `description`. `defineRegistry(catalog, { components })` връзва каталога с реалния React код, а `<Renderer spec registry />` рендерира.
- **Подсказка към модела.** `catalog.prompt()` генерира system prompt от каталога.
- **Формат и поведение.** Спецификацията е плоска: `root` плюс речник `elements`. Стриймингът минава през `createSpecStreamCompiler()`. Състоянието се връзва с `$state`/`$bindState`, а `visible`, `$cond` и `$computed` дават условна логика. Действията се декларират в каталога (напр. `setState`).
- **Renderers:** React, Vue, Svelte, Solid, React Native, shadcn/ui (36 готови компонента), PDF, email и др.
- **Оценка.** Почти точно това, което KOLEGA иска. Пише се на TypeScript и Zod, а каталогът е и валидатор, и prompt. Рискът е, че проектът е „Labs“ и API-то още се променя.

### 4. CopilotKit

- CopilotKit разделя generative UI на три вида ([CopilotKit generative-ui repo](https://github.com/CopilotKit/generative-ui), [Google Developers Blog](https://developers.googleblog.com/build-generative-ui-apps-with-a2ui-copilotkit-agents/)):
  - **Static:** агентът избира готов компонент и го пълни с данни (`useComponent` с име, Zod schema и компонент, [docs](https://docs.copilotkit.ai/generative-ui)).
  - **Declarative:** A2UI или Open-JSON-UI.
  - **Open-ended:** MCP Apps.
- Отдолу транспортът е протоколът AG-UI.
- **Оценка.** Това е по-скоро интеграционна рамка (runtime, чат, агенти), отколкото формат. Полезна е като референция. Ако я приемем, ще вземе и решения за архитектурата на агента, които са извън този въпрос.

### 5. MCP Apps (бившият MCP-UI)

- Официално разширение на MCP. Tool-ът сочи `ui://` ресурс през `_meta.ui.resourceUri`. Ресурсът е **HTML/JS**, който хостът пуска в sandboxed iframe, а комуникацията е JSON-RPC през `postMessage` ([MCP Apps overview](https://modelcontextprotocol.io/extensions/apps/overview)).
- MCP-UI е „стандартизиран в MCP Apps“ и пакетите му (`@mcp-ui/client`/`server`) вече са референтна имплементация ([mcpui.dev](https://mcpui.dev/)).
- **Оценка.** Изолацията е добра, но съдържанието е произволен код. Това нарушава правилото за v1. Може да е интересно по-късно за изгледи от външни MCP сървъри. A2UI има и ръководство как A2UI повърхност да вгради MCP App.

### 6. OpenAI Apps SDK widgets

- Изградени са върху MCP Apps. Widget-ът е ресурс `text/html;profile=mcp-app` в iframe и чете `structuredContent` от резултата на tool. `window.openai` е само разширение за ChatGPT, а за нов код OpenAI препоръчват стандартния bridge ([Apps SDK: ChatGPT UI](https://developers.openai.com/apps-sdk/build/chatgpt-ui)).
- `widgetState` е състояние на една инстанция и „не е source of truth“.
- **Оценка.** Същото като MCP Apps: свободен код, а и е насочено към ChatGPT като хост. Не е за v1.

### 7. Thesys C1 → OpenUI

- C1 вече се казва **OpenUI Cloud** ("Formerly C1 API") и е хостнат продукт. Private deployment се предлага само за enterprise ([thesys.dev](https://www.thesys.dev/)).
- Отворената част е **OpenUI** (MIT): собствен компактен език OpenUI Lang, който по техни твърдения е до 67% по-малко токени от JSON. Компонентите се дефинират със Zod, а `@openuidev/react-lang` генерира prompt и рендерира стрийма ([GitHub thesysdev/openui](https://github.com/thesysdev/openui), [openui.com/docs](https://www.openui.com/docs)).
- **Оценка.** Хостнатият C1 не е self-hostable по подразбиране и затова отпада. Езикът OpenUI е интересен за икономия на токени, но собствен DSL не може да се ограничи с JSON Schema при constrained decoding. Затова е по-рисков при слаби модели.

## Преносимост към по-слаби и локални модели

Най-надеждният начин слаб модел да не „излезе“ от каталога е **constrained decoding** по JSON Schema:

- **Claude:** `output_config.format` с `json_schema` или `strict: true` на tool гарантира валиден по schema изход ("Always valid… No retries needed for schema violations"). Има ограничения ([Structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)):
  - **рекурсивни schemas не се поддържат**;
  - `oneOf` не се поддържа (ползва се `anyOf`);
  - `additionalProperties` трябва да е `false`;
  - няма `minimum`/`maxLength`.
- **llama.cpp:** преобразува подмножество на JSON Schema в GBNF (`response_format` в server-а). Ограничения ([grammars/README](https://github.com/ggml-org/llama.cpp/blob/master/grammars/README.md)):
  - "Nested `$ref`s are broken";
  - не може `properties` заедно с `anyOf` в един тип;
  - неподдържаните части се пропускат **тихо**.
- **Ollama:** параметър `format` с JSON Schema. Документацията препоръчва schema-та да се сложи и в prompt-а, а изходът пак да се валидира ([Ollama structured outputs](https://docs.ollama.com/capabilities/structured-outputs)).

**Извод.** Вложено дърво `{type, children:[{type, children:[…]}]}` изисква рекурсивна schema, която Claude отказва, а llama.cpp не я обработва надеждно. Плоският списък на A2UI и json-render е нерекурсивен: елементите са `anyOf` от типовете в каталога, а децата са масив от `id` низове. Такава schema работи с constrained decoding и при двата доставчика. Връзките по `id` (че `id` съществува, без цикли, `allowedChildren`) се проверяват след генерирането със Zod. При грешка моделът получава грешката и опитва пак.

## Запазване и редакция през чата

- Нито една от разгледаните библиотеки не дава наготово „персистентен изглед, който се редактира с думи“. A2UI и json-render описват рендерирането и стрийминга, не съхранението.
- Декларативният формат обаче прави това лесно:
  1. Изгледът е JSON документ, който се пази към модула и се версионира.
  2. При „добави графика на седмичните километри“ моделът получава текущата спецификация и каталога. Връща или цялата нова спецификация, или операции по `id`. A2UI вече мисли в този стил с `updateComponents` и `updateDataModel` по JSON Pointer.
  3. Валидираме и записваме. Старата версия остава, за да може да се върне.
- **Данните да не се вграждат в изгледа.** Изгледът трябва да сочи към данните на модула чрез binding (`@path` / `$state`). Така изгледът е стабилен, а данните се сменят без моделът да пипа спецификацията. В OpenAI Apps SDK пък изрично казват, че widget state не е source of truth.

## Сравнение

| Подход | Свободен код? | Self-host | Model-agnostic | Разширяем каталог | Подходящ за v1 |
|---|---|---|---|---|---|
| AI SDK UI (tool → компонент) | Не | Да | Да | Да (нов tool) | Да, като транспорт |
| AI SDK RSC `streamUI` | Не | Да | Да | Да | Не (experimental, RSC) |
| A2UI v1.0 | Не | Да | Да | Да (каталози) | Да, като референтна спецификация |
| json-render | Не | Да | Да | Да (Zod) | Да, най-близо до готово |
| CopilotKit | Зависи от режима | Да | Да | Да | Частично (тежка рамка) |
| OpenUI Lang / C1 | Не / хостнат | OpenUI да, C1 не | Да | Да | Рисково (DSL извън JSON Schema) |
| MCP Apps / MCP-UI | Да (iframe) | Да | Да | n/a | Не |
| OpenAI Apps SDK | Да (iframe) | Хост е ChatGPT | Не | n/a | Не |

## Отворени въпроси (кандидати за отделни issues)

- json-render като зависимост или собствена тънка спецификация, вдъхновена от A2UI/json-render?
- Какъв е минималният каталог за v1 (списък, графика, календар, карта за прогрес…) и schema-та на всеки компонент?
- Формат на редакцията: цяла нова спецификация или patch операции по `id`?
- Бенчмарк: колко често локален модел (напр. през Ollama/llama.cpp) генерира валидна спецификация с и без constrained decoding.
