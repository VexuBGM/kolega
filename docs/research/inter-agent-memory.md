# Как агенти обменят информация, без да пълнят контекста

Проучване за [issue #10](https://github.com/VexuBGM/kolega/issues/10). Дата: 2026-11-29.

**Въпрос:** Кои доказани подходи има за обща памет и комуникация между няколко специализирани агента (колеги), при които информацията се ползва само когато трябва, но не се губи? Какви са компромисите и какво пасва на in-house, model-agnostic система на TypeScript?

## Кратък отговор

1. **Не слагай всичко в контекста; слагай индекс, а съдържанието го зареждай при нужда.** Anthropic нарича това _just-in-time_ извличане: агентът пази „lightweight identifiers“ (пътища, заявки, линкове) и зарежда данните чрез tools по време на работа [A1]. Memory tool-ът на Claude е точно това: файлове под `/memories`, които моделът отваря при нужда, а приложението ги съхранява [A2].
2. **Обмяната между колеги да минава през общо, структурирано хранилище (blackboard), не през директни разговори.** Това е класическият blackboard модел: независими „knowledge sources“ около обща структура от данни и контролен компонент, който решава кой действа [B1]. Anthropic препоръчват същото за multi-agent: агентите записват резултати във външна система и си подават само леки референции, вместо „game of telephone“ през главния агент [A3].
3. **Главният колега получава кратки, сгъстени резултати.** Subagent-ите връщат „condensed, distilled summary“ (често 1 000–2 000 токена) [A1].
4. **Готовите memory продукти (Letta, mem0, Zep/Graphiti) решават _лична_ дългосрочна памет**, не обмяната между модули. Може да се ползват по-късно като слой за извличане на факти; не са нужни за основата.
5. **A2A е протокол между независими агентни _услуги_ по мрежата** [C1]. За колеги в един процес е излишен; пази се като опция, ако модул стане външна услуга.

**Препоръка за KOLEGA:** собствено, тънко „общо табло“ в Postgres (или SQLite за single-user), с типизирани записи, които всеки модул _притежава_, плюс кратък индекс в системния промпт и tools за четене при нужда. Подробности в [Препоръка](#препоръка-за-kolega).

## Подходите един по един

### Anthropic: memory tool, context engineering, multi-agent research

- **Memory tool** (`memory_20250818`): Claude иска файлови операции (`view`, `create`, `str_replace`, `insert`, `delete`, `rename`) върху `/memories`; приложението ги изпълнява срещу собствено хранилище (файлове, база и т.н.) [A2]. „The memory tool operates client-side“, т.е. данните са изцяло при нас [A2]. Документацията изрично го описва като начин за just-in-time извличане, за да остане активният контекст фокусиран [A2]. Наличен е за всички Claude 4+ модели; TypeScript SDK има helper `betaMemoryTool` и готов `BetaLocalFilesystemMemoryTool` [A2].
  - Сигурност: задължителна защита от path traversal (`/memories/../../secrets.env`), лимит на размер, изтичане на стари файлове [A2].
  - Комбинира се с context editing (изчистване на стари tool резултати) и compaction (сървърно обобщение на разговора) [A2].
- **Context engineering** [A1]: контекстът е „a finite resource with diminishing marginal returns“; точността на припомняне пада с растежа му (context rot). Техники: just-in-time извличане, structured note-taking (бележки извън контекста), sub-agent архитектури със сгъстен резултат, compaction.
- **Multi-agent research system** [A3]: главният агент пуска 3–5 subagent-а паралелно; те компресират находките си за него. Multi-agent системите ползват ~15× повече токени от обикновен чат. Главният агент записва плана си в памет, защото над 200 000 токена контекстът се реже. Препоръка: „artifact systems“, където агентите записват изходи, които живеят независимо, и подават референции. Предупреждение: области, в които всички агенти трябва да споделят един и същ контекст или имат много зависимости помежду си, засега не са подходящи за multi-agent.

**Извод за KOLEGA:** самият memory tool е Claude-специфичен формат, но идеята (файлово/ключово хранилище + tools за преглед/редакция) се преписва като обикновени tools, които работят с всеки модел с tool calling. TypeScript helper-ът е удобен за Claude-адаптера.

### MemGPT / Letta

- **MemGPT** [D1]: „virtual context management“ по модел на OS виртуална памет; паметта е на нива (в контекста / извън него), моделът мести данни между тях с function calls; ползва interrupts за управление на потока.
- **Letta** (наследникът, Apache-2.0, има TypeScript SDK) [D2]: _memory blocks_ с `label`, `description`, `value`, `limit` (лимит в символи), които са „simply prepended to the agent's prompt in an XML-like format“ [D3]. Един блок може да се закачи към няколко агента: всички го виждат и промяната е видима веднага [D3][D4]. Блоковете могат да са `read_only` [D3].
  - Конкурентност: `memory_insert` (добавяне) е безопасен при паралелни писания; пълното презаписване е last-writer-wins и може да загуби промени. Препоръка: един агент-собственик на блока, останалите само добавят [D4].
  - Внимание: самата Letta обявява споделените блокове за legacy (v1 API) и съветва „shared memory repositories“/MemFS за нова работа [D4]. API-то се движи.

**Извод:** идеите са ценни (малък, винаги видим „core“ блок + извличане на останалото; един собственик на запис), но споделен блок _винаги_ в контекста е точно това, което искаме да избегнем при много колеги. Пълна зависимост от Letta сървъра означава и да приемем нейния agent runtime, което дублира Главния колега.

### mem0

- Архитектура „extract → consolidate → retrieve“: LLM извлича ключови факти от разговора, обединява ги в трайна памет, извлича ги при нужда; има и graph вариант [E1]. Според авторите, спрямо full-context: −91% p95 латентност и >90% по-малко токени на LOCOMO [E1] (собствени резултати на авторите).
- Apache-2.0, Python и npm пакет `mem0ai`, self-hosted сървър с Docker Compose [E2].
- Обхват с `user_id`, `agent_id`, `run_id` + metadata; търсенето трябва винаги да се филтрира по тях, за да не се смесват [E3]. Автоматичното извличане е адитивно: корекции и изтривания искат изрични `update`/`delete` [E3]. В OSS версията няма graph memory; извличането зависи от избрания vector store [E3].

**Извод:** добър кандидат по-късно за „автоматично запомняне на факти за потребителя“ (напр. алергии, цели). `agent_id` пасва на Module. Но паметта е неструктуриран текст + embeddings; за „учителят добавя учебни часове в графика“ ни трябват типизирани, точни записи, не семантично търсене.

### Zep / Graphiti

- Zep: memory слой, чиято сърцевина Graphiti е „a temporally-aware knowledge graph engine“; 94,8% на DMR срещу 93,4% за MemGPT, до +18,5% на LongMemEval, −90% латентност (резултати на авторите) [F1].
- Graphiti: Apache-2.0, **Python** (3.10+), изисква графова база (Neo4j, FalkorDB, Neptune или вградена опция) [F2]. Bi-temporal: всеки факт има прозорец на валидност; старите факти се инвалидират, не се трият, и всеки факт сочи към източника си (episode) [F2]. Hybrid търсене (embeddings + BM25 + обхождане на графа) [F2].
- Поддържа локални модели (Ollama, vLLM и др.) през OpenAI-съвместим клиент, но README-то предупреждава, че разчита на structured JSON output и по-малки модели водят до schema mismatches и неуспешно вкарване на данни [F2]. MCP сървърът е референтен, без автентикация [F2].

**Извод:** най-силният модел за „нищо не се губи, но остарялото не пречи“ (валидност във времето + произход). Цената: Python услуга + графова база + силен модел за извличане. Против целта за локални модели в първите версии. Идеята за `valid_from/valid_to` + източник обаче е евтина за копиране в наша схема.

### LangGraph (state, checkpointers, Store)

- Checkpointer-ите пазят състоянието на графа по `thread_id` (краткосрочно, в рамките на разговор) [G1].
- `Store` е дългосрочна памет между нишки: `put(namespace, key, value)`, `search(namespace, {query, limit})`; namespace е tuple с произволна дължина, напр. `(userId, "memories")`; семантично търсене чрез embeddings върху избрани полета; JS имплементации: `InMemoryStore`, `PostgresStore`, `MongoDBStore`, `RedisStore` [G2]. Всеки node достъпва store-а през `runtime` [G2].

**Извод:** моделът namespace + key + JSON value + опционален embedding индекс е точно формата, която ни трябва за общото табло, и е доказан. Можем да ползваме самия `@langchain/langgraph` Store, ако изберем LangGraph като runtime, или да повторим формата върху Postgres без зависимостта.

### Google A2A

- Отворен стандарт за комуникация между _независими_ агентни системи от различни frameworks/доставчици: Agent Card (JSON описание на умения и endpoint), Task с жизнен цикъл, Message/Part/Artifact, `contextId`; транспорти JSON-RPC, gRPC, HTTP+JSON/REST; текуща версия 1.0.0 [C1].
- Принцип на непрозрачност: агентите не споделят вътрешно състояние, памет или tools, а само декларирани възможности и обменена информация [C1].
- Под Linux Foundation от юни 2025 [C2]. Официален Apache-2.0 TypeScript SDK (клиент и сървър, v1.0.0) [C3].

**Извод:** A2A решава „как говорим“, не „къде пазим“. Колегите в KOLEGA са модули в едно приложение, генерирани от потребителя, така че мрежов протокол с Agent Card-ове добавя сложност без полза сега. Полезни идеи за заемане: Agent Card ≈ манифест на модула (какво може и какво публикува); Task с жизнен цикъл ≈ заявка от един колега към друг.

### Blackboard архитектура

- Класически модел (Nii, 1986): независими knowledge sources, обща структура от данни (blackboard) и контролен компонент, който избира кой източник действа следващ [B1].
- В LLM контекст това е същото като „artifact system“ на Anthropic [A3] и shared блоковете на Letta [D4], но без задължението всичко да е в контекста.

**Извод:** това е правилната рамка за KOLEGA: модулите не си говорят директно; пишат и четат от таблото; Главният колега (или прост event dispatcher) е контролният компонент.

## Сравнение

| Подход | Какво решава | In-house | TS | Model-agnostic | Основен риск |
|---|---|---|---|---|---|
| Anthropic memory tool | Памет извън контекста, just-in-time | Да, client-side | Да (helper) | Форматът е Claude; идеята е преносима | Неструктурирани файлове; модел решава какво да чете |
| Letta | Агентен runtime с нива памет, споделени блокове | Да (сървър) | SDK | Да | Дублира нашия runtime; споделените блокове са legacy |
| mem0 | Автоматично извличане на факти | Да (Docker) | Да | Да | Неточно за структурирани данни; OSS без graph |
| Zep/Graphiti | Темпорален граф, история и произход | Да, но Python + графова база | Не | Частично (иска structured output) | Тежка инфраструктура, слаб с малки модели |
| LangGraph Store | Namespace/key/value + семантично търсене | Да (Postgres) | Да | Да | Обвързване с LangGraph, ако ползваме директно |
| A2A | Протокол между отделни агентни услуги | Да | Да (SDK) | Да | Излишна сложност за модули в един процес |
| Blackboard (собствен) | Обща структура + контрол | Да | Да | Да | Трябва ние да го направим и поддържаме |

## Препоръка за KOLEGA

Собствен, тънък слой, който заема доказаните части от горните:

1. **Общо табло (blackboard) в базата.** Записи с `module` (собственик), `kind` (напр. `schedule.block`, `study.plan`), `key`, `value` (JSON), `source` (кой и от кой разговор), `valid_from`/`valid_to` (идеята на Graphiti [F2]), опционален embedding. Формата е като LangGraph Store namespace/key/value [G2].
2. **Един собственик на запис.** Само модулът-собственик пише в своите записи; другите _предлагат_. Това е урокът на Letta за конкурентността [D4]. Пример: учителят не пише в графика на организатора; създава заявка „добави 3 учебни часа седмично“, която организаторът приема или отказва (форма като A2A Task [C1]).
3. **В контекста влиза само индекс.** Всеки колега вижда в системния промпт кратък списък „какво има на таблото и кое е от значение за теб“ (заглавия, не съдържание) и tools `board.read`, `board.search`, `board.propose`. Това е just-in-time моделът на Anthropic [A1][A2], направен с обикновени tools, за да работи и с локални модели.
4. **Абонаменти вместо постоянно четене.** Манифестът на модула (създаден при Строене на модул) казва какви `kind` публикува и от кои се интересува. При промяна приложението буди съответния колега или добавя ред в индекса му. Това е контролният компонент на blackboard модела [B1].
5. **Главният колега получава сгъстени резултати** от колегите, не пълните им разговори [A1][A3].
6. **По-късно, не сега:** mem0 OSS като автоматично извличане на лични факти зад същия интерфейс; Graphiti само ако темпоралните въпроси станат важни; A2A само ако модул стане външна услуга.

Отворени въпроси за отделни issues (не са решени тук): точната схема на записите и манифеста; дали индексът се генерира от LLM или детерминистично; политиката за изтичане и поверителност между модули (напр. финанси да не се вижда от треньора).

## Източници

- [A1] Anthropic, „Effective context engineering for AI agents“. https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents
- [A2] Anthropic docs, „Memory tool“. https://platform.claude.com/docs/en/agents-and-tools/tool-use/memory-tool
- [A3] Anthropic, „How we built our multi-agent research system“. https://www.anthropic.com/engineering/multi-agent-research-system
- [B1] H. P. Nii, „Blackboard Systems, Part One“, AI Magazine 7(2), 1986. https://ojs.aaai.org/index.php/aimagazine/article/view/537
- [C1] A2A Protocol Specification (v1.0.0). https://a2a-protocol.org/latest/specification/
- [C2] Linux Foundation, „Linux Foundation Launches the Agent2Agent Protocol Project“ (2025-06-23). https://linuxfoundation.org/press/linux-foundation-launches-the-agent2agent-protocol-project-to-enable-secure-intelligent-communication-between-ai-agents
- [C3] a2aproject/a2a-js (официален JS/TS SDK). https://github.com/a2aproject/a2a-js
- [D1] Packer et al., „MemGPT: Towards LLMs as Operating Systems“, arXiv:2310.08560. https://arxiv.org/abs/2310.08560
- [D2] letta-ai/letta. https://github.com/letta-ai/letta
- [D3] Letta docs, „Memory blocks“. https://docs.letta.com/guides/agents/memory-blocks
- [D4] Letta docs, „Shared memory“. https://docs.letta.com/guides/agents/multi-agent-shared-memory/
- [E1] Chhikara et al., „Mem0: Building Production-Ready AI Agents with Scalable Long-Term Memory“, arXiv:2504.19413. https://arxiv.org/abs/2504.19413
- [E2] mem0ai/mem0. https://github.com/mem0ai/mem0
- [E3] mem0 docs, „Memory types“. https://docs.mem0.ai/core-concepts/memory-types
- [F1] Rasmussen et al., „Zep: A Temporal Knowledge Graph Architecture for Agent Memory“, arXiv:2501.13956. https://arxiv.org/abs/2501.13956
- [F2] getzep/graphiti. https://github.com/getzep/graphiti
- [G1] LangGraph JS docs, „Persistence“. https://docs.langchain.com/oss/javascript/langgraph/persistence
- [G2] LangGraph JS docs, „Stores“. https://docs.langchain.com/oss/javascript/langgraph/stores
