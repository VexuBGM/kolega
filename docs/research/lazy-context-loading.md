# Как AI асистент зарежда само нужния контекст

Research за [issue #9](https://github.com/VexuBGM/kolega/issues/9). Проучено на 2026-11-29.

**Въпросът:** как агентът да знае *какво* може (модули, tools, skills), без да зарежда *как* в контекста, докато не потрябва? Кои подходи са доказани, какво струват (цена, latency, точност) и как се справят по-слаби и локални модели?

## Накратко

1. Всички доказани подходи правят едно и също нещо: **progressive disclosure**. В контекста стои кратък **каталог** (име + описание, около 50-100 tokens на запис). Пълните инструкции и schemas се зареждат при **активиране**, а големите ресурси се четат при нужда.
2. Механизмите се различават по това **кой решава** какво да се зареди: самият модел (Skills, tool search), отделна стъпка за routing (router) или предаване на контрола на друг агент (handoff).
3. Точността на избора на tool пада, когато моделът вижда много tools. Anthropic посочва праг от **30-50 tools** за Claude. При 8B локален модел изследване показва провал при 46 tools и успех при 19.
4. За KOLEGA естественото съответствие е: **Модул ≈ Skill + собствен набор tools**. Главният колега вижда каталога на модулите и активира модул (или предава към колегата му). Едва тогава се зареждат инструкциите и tools на модула.
5. За слаби модели: малко видими tools, активиране чрез tool с `enum` от валидни имена (не свободен текст или regex) и, при нужда, филтриране от страна на harness-а вместо моделът сам да търси.

## 1. Принципът: just-in-time context

Anthropic описва **context rot**: колкото повече tokens има в контекста, толкова по-зле моделът извлича информация от него. Затова контекстът е ограничен ресурс ([Effective context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)). Препоръката е агентът да държи леки препратки (пътища, заявки, линкове) и да зарежда данните с tools, когато му потрябват. Предпочита се **хибрид**: малко неща се зареждат предварително (както Claude Code зарежда `CLAUDE.md`), а останалото агентът търси сам. Цената е, че изследването по време на работа е по-бавно от предварително подготвен контекст и може да хаби контекст в задънени улици ([същия източник](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)).

## 2. Agent Skills (Anthropic, вече отворен стандарт)

**Как работи.** Skill е папка със `SKILL.md`: YAML frontmatter (`name`, `description`) плюс Markdown инструкции, а до тях по избор скриптове и референции. Зареждането е на три нива ([Claude docs: Agent Skills](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/overview)):

| Ниво | Кога | Цена в tokens | Съдържание |
|---|---|---|---|
| 1. Metadata | винаги, при старт | ~100 на skill | `name` + `description` в system prompt |
| 2. Инструкции | при активиране | под 5k | тялото на `SKILL.md` |
| 3. Ресурси | при нужда | 0, докато не се прочетат | файлове; скриптовете се изпълняват и само output-ът влиза в контекста |

Моделът сам решава кой skill да активира, като сравнява заявката с `description`. Затова описанието трябва да казва и какво прави skill-ът, и кога да се ползва ([същия източник](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/overview); [engineering blog](https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills)).

**Model-agnostic ли е?** Форматът е пуснат като отворен стандарт на [agentskills.io](https://agentskills.io) и е приет от много клиенти. Ръководството за имплементация описва две схеми за активиране ([Adding skills support](https://agentskills.io/client-implementation/adding-skills-support.md)):
- **File-read**: моделът чете `SKILL.md` със своя file-read tool.
- **Dedicated tool** (`activate_skill`): задължителна, когато моделът няма достъп до файлове. Името се ограничава до `enum` от валидните skills, за да не си измисля несъществуващи имена. Съдържанието се връща обвито в тагове.

Ръководството препоръчва още:
- каталогът да е в system prompt или в описанието на activation tool-а;
- забранените skills да се скриват изцяло, вместо да се блокират при опит;
- заредените skill инструкции да се **пазят при compaction**, иначе агентът тихо деградира;
- да не се зарежда повторно skill, който вече е в контекста;
- project-level skills от недоверени източници да минават проверка за доверие.

**Компромиси.** Евтино при старт (100 skills ≈ 5-10k tokens). Всяко активиране обаче остава в историята и после се плаща на всяка стъпка ([LangChain multi-agent](https://docs.langchain.com/oss/python/langchain/multi-agent)). Пълната версия при Claude (ниво 3 със скриптове) изисква sandbox за code execution. Нива 1-2 не го изискват.

## 3. Tool search / deferred tool loading

**Как работи (Claude API).** Всички tool definitions се пращат в заявката, но тези с `defer_loading: true` не влизат в контекста. Моделът вижда само tool search tool-а (вариант regex или BM25) и малкото tools, които не са отложени. Когато търси, API-то връща до 5 `tool_reference`, които се разгъват в пълни definitions. Може да се направи и **собствено търсене** (например с embeddings), което връща `tool_reference` блокове ([Claude docs: Tool search](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool)).

**Числа:**
- Типична конфигурация с 5 MCP сървъра заема около 55k tokens в definitions; tool search ги намалява с над 85%.
- Точността на избора при Claude пада над 30-50 tools ([docs](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool)).
- При 50+ MCP tools: 77k → 8.7k tokens. Точност в MCP evals: Opus 4 от 49% на 74%, Opus 4.5 от 79.5% на 88.1% ([Advanced tool use](https://www.anthropic.com/engineering/advanced-tool-use)).

**Кога си заслужава.** При 10+ tools, над 10k tokens definitions или няколко MCP сървъра. Не си заслужава при под 10 tools или когато всички се ползват винаги. Препоръката е 3-5 най-ползвани tools да не са отложени и имената да имат префикс по услуга (`github_`, `slack_`). Отложените tools не нарушават prompt caching, защото не са част от prefix-а ([docs](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool)).

**Компромиси.** Всяко ново търсене добавя стъпка и latency ([Advanced tool use](https://www.anthropic.com/engineering/advanced-tool-use)). Server-side вариантът съществува само при Claude, но идеята се пренася лесно към други модели (виж т. 6).

## 4. MCP (Model Context Protocol)

Самата спецификация **не дефинира** lazy loading. Клиентът взема списъка с `tools/list` (с pagination), а сървърът може да прати `notifications/tools/list_changed`, когато списъкът се промени ([MCP spec: Tools](https://modelcontextprotocol.io/specification/2025-06-18/server/tools)). Какво от списъка да види моделът решава клиентът. Повечето клиенти зареждат всичко наведнъж и точно това създава проблема ([Code execution with MCP](https://www.anthropic.com/engineering/code-execution-with-mcp)).

Решенията са от страна на клиента:
- **Deferred loading** за цял MCP сървър (`default_config: {defer_loading: true}`) плюс tool search ([Advanced tool use](https://www.anthropic.com/engineering/advanced-tool-use)).
- **MCP като code API.** Всеки tool е файл във файлова система. Агентът разглежда дървото или вика `search_tools` с ниво на детайл (само имена, имена с описания или пълни schemas) и пише код, който вика tools. Резултатите се филтрират в sandbox-а. Пример от статията: 150k → 2k tokens (-98.7%). Цената е сигурен sandbox, лимити и наблюдение ([Code execution with MCP](https://www.anthropic.com/engineering/code-execution-with-mcp)).
- **RAG-MCP** (научна статия): преди да извика LLM-а, harness-ът извлича релевантните MCP сървъри от индекс. С qwen-max точността става 43.13% срещу 13.62% при всички tools в prompt-а, а prompt tokens падат наполовина (1084 срещу 2134). В stress теста точността е над 90%, докато целевият tool е сред първите ~30 позиции, а след ~100 преобладават провалите ([arXiv:2505.03275](https://arxiv.org/abs/2505.03275)). Ограничение: тестван е само един модел, с по 20 опита на baseline.

## 5. Routing и handoffs между агенти

**OpenAI Agents SDK (има TypeScript версия).** Handoff е tool за модела, например `transfer_to_refund_agent`, а `handoffDescription` помага на модела да избере. По подразбиране получателят вижда цялата история. С `inputFilter` историята може да се изреже. **Handoff** предава контрола на разговора на специалиста. Ако оригиналният агент трябва да остане главен, се ползва `agent.asTool()`. SDK-то предлага `RECOMMENDED_PROMPT_PREFIX`, защото споменаването на handoffs в prompt-а подобрява надеждността ([Handoffs guide](https://openai.github.io/openai-agents-js/guides/handoffs/)).

**LangGraph / LangChain.** Описват четири основни шаблона ([LangChain multi-agent](https://docs.langchain.com/oss/python/langchain/multi-agent)):
- **Subagents (supervisor)**: главен агент вика специалисти като tools. Те са без състояние и с изолиран контекст.
- **Handoffs**: активният агент се сменя чрез state и историята продължава.
- **Skills**: един агент зарежда prompts при нужда.
- **Router**: отделна стъпка класифицира заявката и я праща към специалист.

Сравнението им от същия източник:

| Шаблон | Еднократна заявка | Повторна (2-ри ход / общо) | Multi-domain |
|---|---|---|---|
| Subagents | 4 calls | 4 / 8 | 5 calls, ~9K tokens |
| Handoffs | 3 calls | 2 / 5 | 7+ calls, ~14K+ tokens |
| Skills | 3 calls | 2 / 5 | 3 calls, ~15K tokens |
| Router | 3 calls | 3 / 6 | 5 calls, ~9K tokens |

Изводите им:
- Handoffs и Skills са най-ефективни при повтарящи се заявки в същия домейн, защото държат състояние.
- Subagents и Router изолират контекста и са най-евтини при заявки, които засягат няколко домейна.
- Skills трупат контекст.
- Router плаща routing call при всяка заявка.

`langgraph-supervisor` вече **не се препоръчва** за повечето случаи: екипът съветва supervisor шаблонът да се прави директно с tools ([langgraph-supervisor-py](https://github.com/langchain-ai/langgraph-supervisor-py)). Там има и избор какво се връща към главния агент: `full_history` (цялата история на работника) или `last_message` (само последният отговор). Това е изборът между пълен и сбит контекст.

Anthropic отбелязва, че sub-agent може да изразходва десетки хиляди tokens, а да върне на главния само 1-2k tokens резюме ([Effective context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)).

## 6. По-слаби и локални модели

- **По-малко видими tools = по-добре, и то значително.** В „Less is More“ (DATE 2025) Llama 3.1 8B (q4_K_M) не избира правилния tool при 46 видими tools и успява при 19. Методът показва на модела само k=3-5 tools, избрани йерархично от harness-а, без fine-tuning. Резултатите на BFCL: tool accuracy около 76-94% за Qwen2-1.5B до Llama 3.1 8B, до 70% по-бързо изпълнение и до 40% по-малко енергия. Phi3 и Qwen2-1.5B имат около 10% успеваемост с пълния набор от 46 tools ([arXiv:2411.15399](https://arxiv.org/html/2411.15399v1)).
- **Model-driven search е по-рисков при слаби модели.** Вграденият tool search разчита моделът да напише добър regex или заявка, а документацията е само за Claude. За локални модели е по-сигурно **harness-ът да филтрира** (router класификация или embedding retrieval, като RAG-MCP) или да даде tool с `enum` от имена ([agentskills.io](https://agentskills.io/client-implementation/adding-skills-support.md)). Цената: ако retriever-ът пропусне правилния tool, моделът няма как да го избере. Самата RAG-MCP статия отбелязва, че прецизността на retrieval пада при голям мащаб ([arXiv:2505.03275](https://arxiv.org/abs/2505.03275)).
- **Code-execution подходите** (MCP като код, Skills ниво 3 със скриптове) искат модел, който пише надежден код, и sandbox. Те са най-малко подходящи за слаби локални модели и добавят оперативна сложност ([Code execution with MCP](https://www.anthropic.com/engineering/code-execution-with-mcp)).
- **TypeScript, независимо от доставчика:** Vercel AI SDK има `activeTools` (кои tools са активни) и `prepareStep` (сменя `activeTools` преди всяка стъпка). Това е готов механизъм за „само tools-ът на активния модул“ с всеки модел ([AI SDK: Tools](https://ai-sdk.dev/docs/ai-sdk-core/tools-and-tool-calling)).

## 7. Сравнение

| Подход | Кой решава | Цена в tokens | Latency | Точност при голям каталог | Слаби/локални модели |
|---|---|---|---|---|---|
| Всичко в prompt-а | — | висока, расте линейно | 1 call | пада над ~30-50 tools | лошо |
| Skills (каталог + активиране) | моделът | ниска при старт, трупа се | +1 стъпка при активиране | добра, зависи от описанията | добре с `enum` activation tool |
| Tool search / deferred | моделът (търсене) | ниска | +1 стъпка за всяко търсене | значително по-добра (Anthropic evals) | рисково (regex/заявка) |
| Harness-side retrieval (RAG-MCP) | harness | ниска | embedding lookup, без LLM call | по-добра; горна граница е recall-ът на retriever-а | добре |
| Router | отделна стъпка/модел | ниска, изолирана | +1 call при всяка заявка | добра | добре (класификацията е лесна задача) |
| Handoff | моделът (transfer tool) | средна, историята расте | ефективно при повторни заявки | добра | добре при малко handoff цели |
| Subagent / agent-as-tool | главният агент | ниска за главния | +1 call, паралелно | добра | добре |
| MCP като code API | моделът пише код | най-ниска | +sandbox | добра | слабо (иска добър код) |

## 8. Какво означава това за KOLEGA

Не е решение, а насока за бъдещи ADR:

- **Модулът като Skill.** Всеки модул (колега) има кратко `name` + `description` (ниво 1), инструкции (ниво 2) и собствени tools, изгледи и данни (ниво 3). Форматът на agentskills.io е отворен и пасва на **строене на модул**: Главният колега генерира `SKILL.md`-подобен запис.
- **Главният колега вижда само каталога на модулите.** Активира модул с tool, чийто параметър е `enum` от имената. Това работи и с локални модели, които нямат файлова система. При много модули каталогът може да мине през embedding retrieval от страна на harness-а.
- **Tools на ниво модул.** При активен модул на модела се подават само tools-ът на този модул плюс няколко общи (`activeTools`/`prepareStep` или собствен еквивалент). Не трябва да се разчита на Claude-специфичния `defer_loading`. Той може да е оптимизация, когато моделът е Claude.
- **Handoff срещу agent-as-tool.** Разговор с конкретен колега е естествен handoff (повтарящи се заявки в един домейн). Главният колега, който „говори с другите колеги“, е по-добре моделиран като subagent/agent-as-tool, който връща кратко резюме. Двата варианта могат да съжителстват.
- **Пазене при compaction.** Инструкциите на активния модул трябва да оцелеят, когато историята се съкрати.
- **Отворени въпроси** (кандидати за отделни issues): праг на броя модули, над който е нужен retrieval; евалюация на локални модели (кой размер надеждно избира модул и tool); дали модулите изобщо трябва да изпълняват код.

## Източници

- Anthropic, [Effective context engineering for AI agents](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- Anthropic, [Equipping agents for the real world with Agent Skills](https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills)
- Claude docs, [Agent Skills overview](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/overview)
- Agent Skills standard, [agentskills.io](https://agentskills.io) и [How to add skills support](https://agentskills.io/client-implementation/adding-skills-support.md)
- Claude docs, [Tool search tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool)
- Anthropic, [Introducing advanced tool use](https://www.anthropic.com/engineering/advanced-tool-use)
- Anthropic, [Code execution with MCP](https://www.anthropic.com/engineering/code-execution-with-mcp)
- MCP spec 2025-06-18, [Tools](https://modelcontextprotocol.io/specification/2025-06-18/server/tools)
- OpenAI Agents SDK (JS), [Handoffs](https://openai.github.io/openai-agents-js/guides/handoffs/)
- LangChain, [Multi-agent](https://docs.langchain.com/oss/python/langchain/multi-agent); [langgraph-supervisor-py](https://github.com/langchain-ai/langgraph-supervisor-py)
- Gan & Sun, [RAG-MCP, arXiv:2505.03275](https://arxiv.org/abs/2505.03275)
- Paramanayakam et al., [Less is More: Optimizing Function Calling for LLM Execution on Edge Devices, arXiv:2411.15399](https://arxiv.org/abs/2411.15399) (DATE 2025)
- Vercel, [AI SDK: Tools and tool calling](https://ai-sdk.dev/docs/ai-sdk-core/tools-and-tool-calling)
