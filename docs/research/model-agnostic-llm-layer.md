# Слой за различни AI модели

Проучване по [issue #11](https://github.com/VexuBGM/kolega/issues/11). Дата: 2026-11-29.

**Въпрос:** Как един TypeScript код да работи с Claude, локални модели (Ollama, vLLM, llama.cpp) и други доставчици? Колко надеждни са tool calling и structured output при локалните модели, какъв хардуер искат и как се справят с български?

## Накратко

1. **Препоръка: Vercel AI SDK (`ai`) като единствен слой за модели в кода.** Apache-2.0, чист TypeScript, официален provider за Anthropic и общ provider за всеки OpenAI-compatible сървър (vLLM, llama.cpp, LM Studio, Ollama). Неговата provider спецификация се ползва и от Mastra, т.е. е де факто стандарт в TS екосистемата.
2. **Claude да минава през нативния `@ai-sdk/anthropic`, не през OpenAI-compatible слоя на Anthropic.** Anthropic сами казват, че compatibility слоят е за тестове, а не за продукция: игнорира `strict`, няма prompt caching и не връща thinking.
3. **Локалните модели работят, но tool calling е видимо по-слаб от Claude.** В BFCL V4 Claude Opus 4.5 има 77.5%, а най-добрият локално-реалистичен модел (Qwen3-32B) има 48.7%. Затова кодът трябва да валидира всяко tool call и да може да го поправя (AI SDK го поддържа).
4. **Хардуер:** модел около 30B параметъра (Qwen3.5-27B/35B-A3B, Gemma 4 26B/31B) в Q4 иска около 17–22 GB само за теглата, т.е. една GPU с 24–32 GB VRAM. Малките модели (4–9B) тръгват на 8 GB, но tool calling при тях е ненадежден.
5. **Български:** Qwen3 изрично изброява български сред поддържаните езици. Gemma 4 е трениран на 140+ езика. BgGPT (INSAIT, върху Gemma 3) е специализиран за български, но не документира tool calling. **Не намерихме независим и актуален benchmark за български**, затова KOLEGA трябва да си направи собствен малък eval.
6. **LiteLLM proxy е по избор за по-късно**, ако ни трябват централни ключове, бюджети и fallback между доставчици. Не е нужен за старта, защото е отделна Python услуга за поддръжка.

## 1. Подходи

| Подход | Какво е | Плюсове | Минуси за KOLEGA |
|---|---|---|---|
| **Vercel AI SDK** (`ai` 7.x) | TS библиотека с унифициран API (`generateText`, `streamText`, tools, structured output) и отделни provider пакети | Apache-2.0 [1]; официален `@ai-sdk/anthropic` [2]; `@ai-sdk/openai-compatible` за всеки OpenAI-compatible сървър [3]; помощни средства за ненадеждни модели (repair, типизирани грешки) [4] | Трябва да следим major версиите (сега 7.x) |
| **Директно OpenAI-compatible API** (един клиент, различен `baseURL`) | Почти всички локални сървъри имат `/v1/chat/completions` | Най-малко зависимости | Губим нативните Claude функции: Anthropic игнорира `strict`, няма prompt caching, thinking не се връща [5] |
| **LiteLLM proxy** | Отделен gateway сървър пред 100+ доставчици, с OpenAI-format API [6] и Anthropic `/v1/messages` за всички доставчици [7] | Virtual keys, бюджети, spend tracking, fallback, load balancing, логове [6]; self-hosted (Docker/Helm) | Отделна услуга на Python (с Rust ядро) [8], още една движеща се част; SSO и audit logs са под търговски лиценз [6][8] |
| **LangChain.js** (`langchain` 1.x) | Голяма рамка за вериги и агенти | `ChatAnthropic`, `ChatOllama`, `ChatOpenAI` поддържат tool calling и `withStructuredOutput()` [9] | Много абстракции; за нашия обхват е повече, отколкото ни трябва |
| **Mastra** (`@mastra/core` 1.x) | TS рамка за агенти: model router с низове `provider/model`, tools, memory, Studio [10][11] | Fallback вериги; локални модели през OpenAI-compatible `url` [11]; приема и AI SDK provider-и [11]. В npm зависимостите си ползва `@ai-sdk/provider` v5–v7 [12] | Рамка, а не само слой за модели. Изборът ѝ е отделно решение (агентна архитектура), не част от този тикет |

**Извод:** AI SDK покрива слоя за модели. Mastra стои *над* AI SDK, така че ако по-късно изберем Mastra за агентите, провайдърите не се пренаписват. LiteLLM може да се сложи *пред* който и да е от тях, без промяна в кода (само `baseURL`).

### Как изглежда на практика (скица)

```ts
import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';

// Избор по конфигурация (.env), не по код
const claude = createAnthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
const local = createOpenAICompatible({
  name: 'local',
  baseURL: process.env.LOCAL_LLM_URL!, // vLLM / llama.cpp / Ollama / LM Studio
  supportsStructuredOutputs: true,     // само ако сървърът поддържа json_schema
});
```

`supportsStructuredOutputs` и `strictJsonSchema` (по подразбиране `true`) включват constrained decoding, когато сървърът го поддържа [3].

## 2. Локални runtime-и

| Runtime | Tool calling | Structured output | Капани |
|---|---|---|---|
| **Ollama** | `tools` в `/api/chat`, паралелни calls, стрийминг [13]. OpenAI `/v1/chat/completions` и `/v1/responses` поддържат tools, но **без `tool_choice`** [14]. Има и Anthropic `/v1/messages` (без `tool_choice`, без prompt caching) [15] | `format` с JSON schema, а през OpenAI API `response_format` [16] | **Контекстът по подразбиране е само 4096 токена** [17]. Дълъг system prompt + tools се отрязват. Трябва `OLLAMA_CONTEXT_LENGTH`. Паралелните заявки делят контекста [17] |
| **vLLM** | Нужни са `--enable-auto-tool-choice` и `--tool-call-parser`. Режими `auto`, `required`, named, `none`. При `required`/named е гарантирано само, че call-ът се parse-ва, „не че е качествен“ [18] | `response_format: json_schema` / `structured_outputs` с xgrammar или guidance backend [19] | Parser-ът се избира според семейството на модела (Qwen3.5 ползва `qwen3_coder` [20]). Llama 3 няма паралелни calls и понякога връща масиви като string; Mistral 7B се затруднява с паралелни calls [18] |
| **llama.cpp** (`llama-server`) | OpenAI-style с `--jinja`. Нативни handler-и за Llama 3.x, Qwen 2.5, Hermes, Mistral Nemo, Functionary, GPT-OSS и др.; за останалите има Generic fallback, който харчи повече токени [21] | Grammar/JSON schema (не е описано в документа за function calling) | **Силното квантизиране на KV cache (`-ctk q4_0`) влошава tool calling значително** [21]. Паралелните calls са изключени по подразбиране [21] |

**За KOLEGA:** Ollama е най-лесен за разработка и малки инсталации. vLLM е за сериозен in-house сървър с много потребители. И двата се ползват през един и същ `@ai-sdk/openai-compatible`. Има и community provider-и за Ollama (`ai-sdk-ollama`, `ollama-ai-provider-v2`) [22], но не са официални.

## 3. Колко надеждно е tool calling

Berkeley Function Calling Leaderboard (BFCL V4, обновен 2026-04-12) [23][24], обща точност (FC = нативен function calling режим):

| Модел | Лиценз | Точност |
|---|---|---|
| Claude Opus 4.5 (FC) | proprietary | **77.5%** |
| Claude Sonnet 4.5 (FC) | proprietary | 73.2% |
| Claude Haiku 4.5 (FC) | proprietary | 68.7% |
| GLM-4.6 (FC thinking), голям MoE, не е за един GPU | MIT | 72.4% |
| Kimi-K2-Instruct (FC), голям MoE | modified-MIT | 59.1% |
| Qwen3-235B-A22B-2507 (Prompt) | Apache-2.0 | 52.2% |
| **Qwen3-32B (FC)** | Apache-2.0 | **48.7%** |
| Qwen3-8B (FC) | Apache-2.0 | 42.6% |
| Qwen3-30B-A3B-2507 (FC) | Apache-2.0 | 41.4% |
| Qwen3-4B-2507 (FC) | Apache-2.0 | 35.7% |
| Mistral Small 2506 (FC) | (в BFCL е като API модел) | 37.2% |
| Llama 4 Maverick (FC) | Llama 4 Community | 37.3% |
| Llama 3.3 70B (FC) | Llama 3 Community | 31.9% |
| Gemma 3 27B (Prompt) | Gemma ToU | 29.5% |

Изводи:

- Има ясна разлика между Claude и моделите, които реално ще пуснем на един сървър (около 30B): приблизително 75% срещу под 50%.
- **Qwen е най-силното семейство за tool calling от тези, които се пускат локално.** Llama и Gemma 3 изостават.
- В тази версия на BFCL **няма данни за Qwen3.5 и Gemma 4**, които са по-новите поколения (февруари и април 2026). Qwen3.5 и Gemma 4 декларират нативен tool calling [20][25], но това са твърдения на производителите, не независимо измерване.
- Constrained decoding (vLLM `required`/named, Ollama `format`, `strict`) гарантира *валиден JSON*, но не и *правилен избор на tool или аргументи* [18].

**Какво значи това за кода:**

- Всяко tool call се валидира със Zod schema. AI SDK хвърля `InvalidToolInputError` / `NoSuchToolError` и позволява `repairToolCall` (напр. повторен опит с текста на грешката) [4].
- Грешките в `execute` стават `tool-error` части и моделът може да опита пак в следващата стъпка (`stopWhen`, `prepareStep`) [4].
- Малко и ясно описани tools на стъпка (`activeTools` [4]). Слабите модели се объркват при много tools.
- Строенето на модул (най-трудната задача) може да изисква по-силен модел от обикновения чат с колега. Слоят трябва да позволява **различен модел за различна задача**.

## 4. Хардуер

Числата са размерите на Q4 изтеглянията в Ollama [26][27][28][29], т.е. колко памет заемат само теглата. Реално трябват още няколко GB за KV cache и контекст. Колоната „Ориентир“ е наша оценка, не официални данни.

| Модел | Q4 размер | Контекст | Ориентир (VRAM / unified memory) |
|---|---|---|---|
| Qwen3.5 4B / 9B | 3.3–4 / 6.6–7.6 GB | 256K | 8 / 12 GB GPU |
| Gemma 4 E4B / 12B | 6.6–9.5 / 7.7–8 GB | 128K / 256K | 12–16 GB |
| Mistral Small 3.2 24B | 15 GB | 128K | 24 GB |
| Gemma 4 26B (MoE, 4B активни) / 31B | 16–19 / 19–20 GB | 256K | 24–32 GB |
| Qwen3.5 27B / 35B-A3B (MoE) | 17–20 / 22 GB | 256K | 24–32 GB |
| Qwen3.5 122B-A10B | 81 GB | 256K | 2×48 GB, 96 GB+ unified или повече |

- MoE моделите (35B-A3B, 26B-A4B) имат малко активни параметри, затова са бързи, но **паметта трябва да побере всички тегла**.
- Дългият контекст и паралелните потребители увеличават паметта [17]. Квантизирането на KV cache спестява памет, но вреди на tool calling [21].
- Практичен минимум за in-house сървър с прилично качество е **една GPU с 24–32 GB** (клас RTX 4090/5090) или Mac с 32–64 GB unified memory.

## 5. Български език

- **Qwen3** поддържа 119 езика и **изрично изброява български** [30]. Qwen3.5 разширява до 201 езика [20].
- **Gemma 4** е трениран на 140+ езика, а „out-of-the-box“ поддържа 35+. Публичният model card не казва дали българският е сред тях [25].
- **BgGPT** (INSAIT): BgGPT 3.0 е върху Gemma 3 (4B/12B/27B), с Gemma Terms of Use, има GGUF за Ollama и llama.cpp [31]. По-старата версия (Gemma 2) според INSAIT превъзхожда много по-големи модели като Qwen 2.5 72B и Llama 3.1 70B на български [32][33]. **Тези твърдения са на самите автори.** Model card-ът не споменава function calling [31].
- Независимо сравнение (EuroLLM-9B технически доклад) показва, че за моделите около 8B Gemma-2-9B е по-добър на български от Llama-3.1-8B и Qwen-2.5-7B [34]. Данните са за по-стари поколения.
- **Пропуск:** не намерихме независим и актуален benchmark за български, който да покрива Qwen3.5, Gemma 4 и Claude, и особено не за **tool calling на български**.

**Препоръка:** преди да изберем локален модел по подразбиране, да направим малък собствен eval: 30–50 реални български заявки към колега (с tools и structured output), пуснати през същия AI SDK код с Claude, Qwen3.5-27B/35B-A3B, Gemma 4 26B/31B и BgGPT-27B. Това е отделна задача.

## 6. Препоръка за KOLEGA

1. **Слой:** Vercel AI SDK. Claude с `@ai-sdk/anthropic`, всички локални сървъри с `@ai-sdk/openai-compatible`. Изборът на модел е в конфигурацията (`.env`), не в кода.
2. **Модел по задача:** конфигурацията да позволява различен модел за чат с колега, за главния колега (насочване) и за строене на модул.
3. **Защита от слаби модели:** Zod schemas за всеки tool и structured output, `repairToolCall`, ограничен брой стъпки, малко tools на стъпка.
4. **Локален старт:** Ollama за разработка (с увеличен `OLLAMA_CONTEXT_LENGTH`). vLLM за продукционен in-house сървър. Кандидати за модел: Qwen3.5-27B или 35B-A3B, Gemma 4 26B/31B.
5. **LiteLLM** чак когато ни трябват централни ключове, бюджети или fallback между доставчици.

### Отворени въпроси (за отделни issues)

- Собствен eval за български + tool calling (виж §5).
- Агентна рамка: само AI SDK или Mastra върху него.
- Минимален хардуер, който обещаваме за self-hosted инсталация.

## Източници

1. Vercel AI SDK, LICENSE (Apache-2.0): https://github.com/vercel/ai/blob/main/LICENSE ; версии от npm (`ai` 7.0.184, `@ai-sdk/anthropic` 4.0.111, `@ai-sdk/openai-compatible` 3.0.96), проверено 2026-11-29
2. AI SDK, Providers and Models: https://ai-sdk.dev/docs/foundations/providers-and-models ; Anthropic provider: https://ai-sdk.dev/providers/ai-sdk-providers/anthropic
3. AI SDK, OpenAI Compatible Providers: https://ai-sdk.dev/providers/openai-compatible-providers
4. AI SDK, Tools and Tool Calling: https://ai-sdk.dev/docs/ai-sdk-core/tools-and-tool-calling
5. Anthropic, OpenAI SDK compatibility: https://platform.claude.com/docs/en/api/openai-sdk
6. LiteLLM, AI Gateway (proxy): https://docs.litellm.ai/docs/simple_proxy
7. LiteLLM, `/v1/messages` (Anthropic unified): https://docs.litellm.ai/docs/anthropic_unified
8. LiteLLM, GitHub: https://github.com/BerriAI/litellm
9. LangChain.js, Chat integrations: https://docs.langchain.com/oss/javascript/integrations/chat
10. Mastra, Docs: https://mastra.ai/docs
11. Mastra, Models: https://mastra.ai/models
12. npm, `@mastra/core` 1.86.0 dependencies (`npm view @mastra/core dependencies`), проверено 2026-11-29
13. Ollama, Tool calling: https://docs.ollama.com/capabilities/tool-calling
14. Ollama, OpenAI compatibility: https://docs.ollama.com/api/openai-compatibility
15. Ollama, Anthropic compatibility: https://docs.ollama.com/api/anthropic-compatibility
16. Ollama, Structured outputs: https://docs.ollama.com/capabilities/structured-outputs
17. Ollama, FAQ: https://docs.ollama.com/faq
18. vLLM, Tool calling: https://docs.vllm.ai/en/latest/features/tool_calling.html
19. vLLM, Structured outputs: https://docs.vllm.ai/en/latest/features/structured_outputs.html
20. Qwen3.5-27B model card: https://huggingface.co/Qwen/Qwen3.5-27B
21. llama.cpp, Function calling: https://github.com/ggml-org/llama.cpp/blob/master/docs/function-calling.md
22. AI SDK, Ollama community providers: https://ai-sdk.dev/providers/community-providers/ollama
23. BFCL V4 leaderboard: https://gorilla.cs.berkeley.edu/leaderboard.html
24. BFCL данни: https://gorilla.cs.berkeley.edu/data_overall.csv
25. Gemma 4 model card: https://gemma.ai/models/gemma-4/model-card/ ; обявяване: https://blog.google/innovation-and-ai/technology/developers-tools/gemma-4/
26. Ollama, qwen3.5: https://ollama.com/library/qwen3.5
27. Ollama, gemma4: https://ollama.com/library/gemma4
28. Ollama, mistral-small3.2: https://ollama.com/library/mistral-small3.2
29. Ollama, qwen3: https://ollama.com/library/qwen3
30. Qwen3 blog: https://qwenlm.github.io/blog/qwen3/
31. BgGPT-Gemma-3-27B-IT model card: https://huggingface.co/INSAIT-Institute/BgGPT-Gemma-3-27B-IT
32. INSAIT, обявяване на BgGPT (Gemma 2): https://insait.ai/insait-releases-new-ai-models-setting-a-standard-for-open-national-language-models/
33. BgGPT 1.0 paper: https://arxiv.org/abs/2412.10893
34. EuroLLM-9B Technical Report: https://arxiv.org/pdf/2506.04079
