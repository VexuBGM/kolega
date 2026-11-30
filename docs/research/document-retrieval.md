# Как колегата намира нужната част от голям документ

Research за [issue #38](https://github.com/VexuBGM/kolega/issues/38). Проучено на 2026-11-30.

**Въпросът:** какви доказани подходи позволяват на колега да прочете само нужната част от голям качен документ (учебник, PDF с десетки страници), при in-house хостинг с PostgreSQL? Кои embedding модели се справят с български и могат да работят локално? Какви лимити за размер и формати имат подобни продукти?

## Накратко

1. **Малките документи не се нуждаят от търсене.** Под около 200k tokens (≈500 страници) Anthropic съветва целият текст да влезе в prompt-а с prompt caching ([Contextual Retrieval](https://www.anthropic.com/news/contextual-retrieval)). Така работят Claude Projects и AnythingLLM по подразбиране. Търсенето се включва чак когато документите не се побират ([Claude: RAG for projects](https://support.claude.com/en/articles/11473015-retrieval-augmented-generation-rag-for-projects); [AnythingLLM](https://docs.anythingllm.com/chatting-with-documents/introduction)).
2. **За големите документи доказаният стандарт е hybrid търсене:** векторно (embeddings) плюс пълнотекстово (BM25/ключови думи), обединени с Reciprocal Rank Fusion и по избор с reranker. При Anthropic всяко ниво намалява пропуснатите пасажи: само embeddings → +BM25 → +reranking дава 35% → 49% → 67% по-малко пропуски ([Contextual Retrieval](https://www.anthropic.com/news/contextual-retrieval)).
3. **Всичко може да живее в PostgreSQL:** `pgvector` (HNSW индекс) за векторите и вграденото full-text търсене за ключовите думи. pgvector сам препоръчва тази комбинация с RRF ([pgvector README](https://github.com/pgvector/pgvector#hybrid-search)).
4. **PostgreSQL няма вграден български stemmer.** Има два пътя: конфигурацията `simple` (без stemming) или Hunspell речникът `bg_BG` от LibreOffice, зареден като ispell dictionary ([PG docs](https://www.postgresql.org/docs/current/textsearch-dictionaries.html); [LibreOffice dictionaries](https://github.com/LibreOffice/dictionaries/tree/master/bg_BG)).
5. **Embedding модели за локален хостинг с български:** `bge-m3` (MIT, 8192 tokens), `Qwen3-Embedding-0.6B` (Apache-2.0, 32K tokens) и `multilingual-e5-large(-instruct)`. И трите са multilingual и вървят в Ollama или sentence-transformers. **Няма надежден публичен benchmark за търсене на български**, затова изборът трябва да се провери с малък собствен тест върху истински учебници.
6. **Препоръка за KOLEGA:** tool-ът „търсене в документите“ да прави hybrid търсене в Postgres и да връща пасажи с документ, страница и заглавие. До него да има tool за четене на съседен пасаж или раздел, за да може колегата да „разлиства“. Малките документи влизат цели в контекста. Reranker, contextual chunks и йерархични резюмета остават за по-късно, ако тестът покаже нужда.

## 1. Подходи

### 1.1 Целият документ в контекста

- **Как.** Текстът се извлича веднъж и се подава изцяло. Prompt caching прави повторните заявки по-евтини и по-бързи. Anthropic цитира над 2x по-ниска latency и до 90% по-ниска цена ([Contextual Retrieval](https://www.anthropic.com/news/contextual-retrieval)).
- **Кога.** Под около 200k tokens (≈500 страници) за модели с голям контекст. Един PDF струва 1,500-3,000 tokens текст на страница, плюс до 1,568 tokens, ако страницата се подава и като изображение ([Claude PDF support](https://platform.claude.com/docs/en/build-with-claude/pdf-support)). Учебник от 200 страници е грубо 300-600k tokens, така че **учебниците не се побират**.
- **Минуси.** Не работи с локални модели с малък контекст. Плаща се за всичко на всяка заявка, а дългият контекст влошава извличането (context rot, виж [lazy-context-loading research](https://github.com/VexuBGM/kolega/blob/research/lazy-context-loading/docs/research/lazy-context-loading.md)).

### 1.2 Пълнотекстово търсене (PostgreSQL FTS / BM25)

- **Как.** Колона `tsvector` с GIN индекс, заявка с `plainto_tsquery` / `websearch_to_tsquery` и класиране с `ts_rank_cd` ([pgvector README](https://github.com/pgvector/pgvector#hybrid-search)).
- **Силно.** Точни термини, имена, номера на задачи, формули, редки думи. Евтино и без модел.
- **Слабо.** Не хваща синоними и перифрази („фотосинтеза“ ≠ „как растенията правят храна“).
- **Български.** Snowball stemmer-ите в PostgreSQL 19 са за ~33 езика, включително руски и сръбски, но **без български** ([PG docs: Dictionaries](https://www.postgresql.org/docs/current/textsearch-dictionaries.html)). Възможности:
  - конфигурация `simple`: само малки букви и stop words, без stemming. Работи веднага, но „учебник“ и „учебника“ са различни думи;
  - Hunspell речник: PostgreSQL поддържа Hunspell формат чрез шаблона `ispell` (файловете се преименуват на `.affix`/`.dict` и се слагат в `$SHAREDIR/tsearch_data`) ([PG docs](https://www.postgresql.org/docs/current/textsearch-dictionaries.html)). LibreOffice поддържа `bg_BG.aff` + `bg_BG.dic` ([LibreOffice/dictionaries](https://github.com/LibreOffice/dictionaries/tree/master/bg_BG)). Лицензът там е GPL-2.0 (файл `COPYING`): това са данни, а не код на KOLEGA, но трябва да се отбележи при пакетирането на Docker образа. Обикновено веригата е `bg_hunspell` → `simple`, за да не се губят непознати думи. Всичко това трябва да се провери с `ts_debug` / `ts_lexize` върху реален текст. В mailing list-а на PostgreSQL има стари (2007) опити с български ispell речник, които потвърждават, че няма готово решение ([pgsql-general](https://www.postgresql.org/message-id/46FBCFD2.90AD.0080.0%40klinik.uni-regensburg.de)).

### 1.3 Векторно търсене (pgvector + embeddings)

- **Как.** Всеки пасаж се превръща в вектор от embedding модел. Заявката също, и се търсят най-близките по cosine distance (`<=>`).
- **pgvector факти** ([README](https://github.com/pgvector/pgvector), версия 0.8.7):
  - индекси HNSW (по-добро съотношение скорост/точност, може да се създаде върху празна таблица) и IVFFlat (по-бърз за изграждане, по-слаб при заявки);
  - индексът поддържа до 2,000 измерения за `vector` и до 4,000 за `halfvec`;
  - филтрите (`WHERE module_id = …`) се прилагат **след** индекса, така че филтрирана заявка може да върне по-малко редове. Пример от README: при `ef_search = 40` и филтър за 10% от редовете излизат средно ~4 резултата. От 0.8.0 има `hnsw.iterative_scan`, който сканира докато намери достатъчно. Алтернативи: частични индекси или partitioning по колега/потребител.
- **Силно.** Смисъл, перифрази, въпроси на разговорен език.
- **Слабо.** Пропуска точни термини и номера. Качеството зависи силно от модела и езика.

### 1.4 Hybrid търсене

- **Как.** Пускат се и двете търсения, а резултатите се сливат с **Reciprocal Rank Fusion** (сумата на `1/(k + ранг)` от двата списъка) или се пренареждат с cross-encoder reranker ([pgvector README](https://github.com/pgvector/pgvector#hybrid-search); [пример RRF](https://github.com/pgvector/pgvector-python/blob/master/examples/hybrid_search/rrf.py)).
- **Данни от Anthropic** ([Contextual Retrieval](https://www.anthropic.com/news/contextual-retrieval)), failure rate при top-20:

  | Вариант | Пропуснати пасажи |
  |---|---|
  | Само embeddings | 5.7% |
  | Contextual embeddings | 3.7% (−35%) |
  | + Contextual BM25 | 2.9% (−49%) |
  | + Reranking | 1.9% (−67%) |

  Препоръките там: в модела да влизат около 20 пасажа (по-добре от 5 или 10), а за reranking първо се взимат 150 кандидата.
- **Contextual Retrieval.** Към всеки пасаж се добавя кратко описание (50-100 tokens), генерирано от LLM, на какво е част. Еднократната цена е ~$1.02 на милион tokens документи с prompt caching ([същия източник](https://www.anthropic.com/news/contextual-retrieval)). За учебник това е пасаж като „Глава 3, Клетката: …“. Подобрява и двата вида търсене, но изисква LLM извикване на пасаж при качване. С локален модел е бавно.
- **В продуктите.** Open WebUI има hybrid търсене (BM25 + вектор), но то е **изключено по подразбиране** (`ENABLE_RAG_HYBRID_SEARCH`), с тегло на BM25 0.5 ([config.py](https://github.com/open-webui/open-webui/blob/main/backend/open_webui/config.py)). `bge-m3` генерира sparse (лексикални) тегла заедно с dense вектора и препоръчва hybrid + reranking ([model card](https://huggingface.co/BAAI/bge-m3)).

### 1.5 Разделяне на пасажи (chunking)

- **Размери в практиката.** Open WebUI: 1024 tokens с overlap 100, плюс разделяне по Markdown заглавия по подразбиране ([config.py](https://github.com/open-webui/open-webui/blob/main/backend/open_webui/config.py)). Anthropic: „няколкостотин tokens“, с пример от 800 ([Contextual Retrieval](https://www.anthropic.com/news/contextual-retrieval)). AnythingLLM предупреждава, че при наивно рязане свързан текст може да се раздели ([AnythingLLM](https://docs.anythingllm.com/llm-not-using-my-docs)).
- **Лимит на модела.** Пасажът не бива да е по-дълъг от прозореца на embedding модела. `multilingual-e5-large` реже на 512 tokens ([model card](https://huggingface.co/intfloat/multilingual-e5-large)), `bge-m3` позволява 8192, `Qwen3-Embedding` позволява 32K.
- **За учебници.** Най-разумно е рязане по структура: глава → раздел → абзаци, до ~500-1000 tokens. Всеки пасаж пази документ, номер на страница и пътя от заглавия. Така отговорът може да цитира „стр. 47, Глава 3“, а колегата може да поиска съседния пасаж.

### 1.6 Йерархични резюмета (RAPTOR)

- **Как.** Пасажите рекурсивно се групират и обобщават в дърво. Търсенето минава и през резюметата, и през оригиналния текст ([RAPTOR, arXiv 2401.18059](https://arxiv.org/abs/2401.18059)).
- **Резултат.** +20% абсолютна точност на QuALITY (въпроси над дълги текстове) с GPT-4 ([същия източник](https://arxiv.org/abs/2401.18059)). Полезно за въпроси като „за какво е цялата глава“.
- **Цена.** Много LLM извиквания при качване и сложност при промяна на документа. За учебници има по-евтин заместител: **готовото съдържание (оглавлението)**. Колегата може да получи списъка с глави и раздели и да прочете цял раздел.

### 1.7 Моделът сам търси с tools (agentic търсене)

- **Как.** Вместо една автоматична стъпка преди отговора, моделът получава tools: `търси(заявка)`, `прочети(документ, раздел/страници)`, `съдържание(документ)`. Той решава кога и колко пъти да търси. Claude Projects прави точно това: при голямо знание Claude ползва „project knowledge search tool“ ([Claude: RAG for projects](https://support.claude.com/en/articles/11473015-retrieval-augmented-generation-rag-for-projects)). Anthropic описва по-общо just-in-time подхода, при който агентът държи препратки и зарежда данните с tools ([Effective context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)).
- **Не е алтернатива на 1.2-1.4**, а обвивка около тях: tool-ът „търсене“ отвътре пак е hybrid търсене.
- **Минуси.** Повече стъпки и latency. По-слабите локални модели търсят по-зле, затова описанията и параметрите на tools трябва да са прости.

## 2. Embedding модели за български, които се хостват локално

| Модел | Размер | Контекст | Измерения | Лиценз | Бележки |
|---|---|---|---|---|---|
| [BAAI/bge-m3](https://huggingface.co/BAAI/bge-m3) | 567M ([Ollama](https://ollama.com/search?c=embedding)) | 8192 | 1024 | MIT | 100+ езика; dense + sparse + multi-vector; препоръчва reranker `bge-reranker-v2` |
| [Qwen3-Embedding-0.6B](https://huggingface.co/Qwen/Qwen3-Embedding-0.6B) (и 4B, 8B) | 0.6B | 32K | до 1024 (MRL: 32-1024) | Apache-2.0 | 100+ езика; MTEB multilingual 64.33 (0.6B), 70.58 (8B); има Qwen3-Reranker; инструкции на английски дават +1-5% |
| [multilingual-e5-large](https://huggingface.co/intfloat/multilingual-e5-large) | 24 слоя (XLM-R large) | **512** | 1024 | MIT | изисква префикси `query: ` / `passage: ` |
| [EmbeddingGemma-300m](https://huggingface.co/google/embeddinggemma-300m) | 300M | 2048 | 768 (MRL до 128) | Gemma terms | MTEB multilingual 61.15; лек, но с по-рестриктивен лиценз |

Всички освен e5 са в библиотеката на Ollama (`bge-m3`, `qwen3-embedding`, `embeddinggemma`) ([Ollama](https://ollama.com/search?c=embedding)). Вграденият модел по подразбиране в Open WebUI и AnythingLLM е `all-MiniLM-L6-v2`, който е **само английски** и не става за KOLEGA ([Open WebUI config.py](https://github.com/open-webui/open-webui/blob/main/backend/open_webui/config.py); [AnythingLLM](https://docs.anythingllm.com/chatting-with-documents/introduction)).

**Какво се знае конкретно за български:**
- Изследване от 2026 за славянските езици намира, че `llama-embed-nemotron-8b`, `multilingual-e5-large-instruct` и вариантите на `Qwen3-Embedding` се представят последователно добре. Авторите обаче предупреждават за „severe benchmark sparsity“: много двойки език-задача зависят от един-единствен dataset ([arXiv 2608.24477](https://arxiv.org/abs/2608.24477)).
- В независима оценка по българските MTEB задачи multilingual моделът `bge-multilingual-gemma2` бие специализираните български модели в повечето задачи. В търсенето обаче води Bg2Vec, а `multilingual-e5-large` се представя слабо на трудни примери ([Bg2Vec eval, M. Boyanov](https://mboyanov.github.io/2024/11/02/Bg2VecEval.html)). `bge-m3` не е оценен там.
- **Изводът:** няма публично число, което да избере модела вместо нас. Нужен е малък собствен тест: 30-50 въпроса на български върху 2-3 истински учебника, с отбелязан верен пасаж, и мерене на recall@20 за всеки кандидат, със и без BM25.

**Важно за архитектурата.** Смяната на embedding модела изисква всички пасажи да се embed-нат наново. Затова всеки вектор пази името на модела, който го е създал. Embedding слоят стои зад собствен интерфейс, както LLM слоят. Vercel AI SDK има `embed` / `embedMany` ([AI SDK: Embeddings](https://ai-sdk.dev/docs/ai-sdk-core/embeddings)), но страницата изброява облачни доставчици, а локален сървър (Ollama или OpenAI-compatible) трябва да се провери отделно.

## 3. Извличане на текст от файлове

- **Docling** (MIT, IBM): PDF, DOCX, PPTX, XLSX, HTML, EPUB, изображения и др. Има OCR за сканирани PDF и снимки, разпознава подредба, четене по колони и таблици, и изкарва Markdown или JSON. Работи като отделен сървис (`docling-serve`) ([GitHub](https://github.com/docling-project/docling)). Open WebUI го поддържа като engine за извличане наравно с Apache Tika, MinerU, Mistral OCR и Azure Document Intelligence ([config.py](https://github.com/open-webui/open-webui/blob/main/backend/open_webui/config.py)).
- **Сканирани учебници и снимки на страници** изискват OCR. Tesseract има модел за български (`bul.traineddata` в [tessdata_best](https://github.com/tesseract-ocr/tessdata_best)). Алтернатива е мултимодален модел (Claude чете PDF страниците и като изображения ([PDF support](https://platform.claude.com/docs/en/build-with-claude/pdf-support))), но това не е in-house при облачен модел.
- Markdown изходът със заглавия е и основата за структурното chunking-ване от 1.5.

## 4. Лимити и формати при подобни продукти

| Продукт | Формати | Размер | Брой | Как търси |
|---|---|---|---|---|
| **Claude (чат)** | PDF, DOCX, CSV, TXT, HTML, ODT, RTF, EPUB, JSON, XLSX; JPEG, PNG, GIF, WebP | 500 MB/файл; PDF до 1,000 стр. (до 100 стр. с визуален анализ, над това само текст); снимки до 8000×8000 px | 20 на чат | целият файл в контекста ([support](https://support.claude.com/en/articles/8241126-what-kinds-of-documents-can-i-upload-to-claude)) |
| **Claude Projects** | същите | 30 MB/файл | без лимит на брой, но трябва да се побира; с RAG до ~10x повече | автоматично минава в RAG с search tool ([RAG for projects](https://support.claude.com/en/articles/11473015-retrieval-augmented-generation-rag-for-projects)) |
| **Claude API (PDF)** | PDF | 128 MB заявка | до 600 стр. (100 при контекст под 1M) | целият документ ([PDF support](https://platform.claude.com/docs/en/build-with-claude/pdf-support)) |
| **ChatGPT** | DOCX, PDF, TXT, MD, HTML, JSON, RTF, ODT, EML…; XLSX/CSV; PPTX; PNG, JPEG, GIF | 512 MB/файл; **2M tokens на текстов файл**; таблици ~50 MB; снимки 20 MB | 80 файла / 3 ч.; проект: 5 / 25 / 40 файла според плана; GPT: 20 | не е документирано ([File uploads FAQ](https://help.openai.com/en/articles/8555545-file-uploads-faq)) |
| **Open WebUI** | според engine-а (Tika, Docling…) | без лимит по подразбиране (`RAG_FILE_MAX_SIZE`) | без лимит (`RAG_FILE_MAX_COUNT`) | chunk 1024/overlap 100, top-k 10, hybrid изключен, има „full context“ режим, pgvector е опция ([config.py](https://github.com/open-webui/open-webui/blob/main/backend/open_webui/config.py)) |
| **AnythingLLM** | документи, прикачени или embed-нати | — | — | прикачените влизат цели; при надвишен контекст пита дали да embed-не; 4-6 пасажа на заявка; LanceDB + MiniLM; reranking само с LanceDB ([docs](https://docs.anythingllm.com/chatting-with-documents/introduction)) |

Общият модел при всички е: **малко → целият текст в контекста, много → търсене**, като превключването е автоматично (Claude Projects) или с въпрос към потребителя (AnythingLLM).

## 5. Препоръка за KOLEGA

1. **Качване.** PDF, DOCX, TXT/MD и снимки (JPEG/PNG). Извличане с Docling като отделен контейнер в Docker Compose, с OCR за сканирани страници. Пази се Markdown с номера на страници. Начален лимит по образец на Claude Projects, например 30-50 MB и ~1,000 страници на файл. Точните числа са решение, не находка.
2. **Съхранение.** Таблица с пасажи: `document_id`, колега/потребител, страница, път от заглавия, текст, `tsvector`, `halfvec`/`vector`, име на embedding модела. HNSW индекс и GIN индекс. Филтърът по колега и потребител идва преди или по време на векторното търсене (`iterative_scan` или partitioning), за да не изтичат чужди документи и да не се губят резултати.
3. **Малки документи** (под избран праг, например ~50k tokens или според контекста на текущия модел) влизат цели в контекста с prompt caching, без търсене.
4. **Големи документи** се достъпват през tools:
   - `търсене в документите(заявка)`: hybrid (FTS + вектор + RRF), връща ~10-20 пасажа с източник и страница;
   - `съдържание(документ)`: оглавлението;
   - `прочети(документ, раздел или страници)`: за „разлистване“ около намерен пасаж.
5. **Български FTS.** Започва с Hunspell `bg_BG` → `simple`. Ако речникът създава проблеми, остава само `simple`: векторното търсене компенсира формите на думите.
6. **Embeddings.** Кандидати са `bge-m3` и `Qwen3-Embedding-0.6B` (лиценз MIT/Apache, дълъг контекст, Ollama). Изборът става със собствения български тест от т. 2. Embedding слоят е зад интерфейс, а моделът се записва при всеки вектор.
7. **По-късно и само ако тестът покаже нужда:** reranker (`bge-reranker-v2` / `Qwen3-Reranker`), contextual chunks, RAPTOR-подобни резюмета.
