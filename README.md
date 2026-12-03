# KOLEGA

Модулна AI система: създаваш специализирани асистенти („колеги“) само като пишеш в чата. Термините са в [GLOSSARY.md](GLOSSARY.md), правилата за работа в [AGENTS.md](AGENTS.md).

## Пускане и проверка

Трябват Node.js 24 и pnpm 10.

```sh
pnpm install
pnpm dev      # сървър на :3000 и приложение на http://localhost:5173
pnpm check    # типове, Biome, Vitest, сборка и Playwright
```

- Страницата е чатът с KOLEGA, а под него се вижда дали сървърът и базата отговарят.
- Основните компоненти и цветовете се виждат на `/komponenti`. Стойностите им са само в `apps/web/src/styles/tokens.css`.
- Без настройки базата е вградена (PGlite) и не иска Docker. За PostgreSQL копирай `.env.example` като `.env` и попълни `DATABASE_URL`. PostgreSQL трябва да има разширението pgvector (в Docker е образът `pgvector/pgvector`).
- `pnpm check` не иска ключ за AI, Docker или мрежа, и ползва фалшив извличач на текст вместо Docling. Проверката срещу истинския Docling е `pnpm test:docling` (иска docling-serve на `http://localhost:5001`). Тестът на търсенето в документи на български е `pnpm test:search` (с `KOLEGA_EMBEDDINGS_URL` търси с истинския embedding модел, иначе с фалшивия). Преди първото пускане на тестовете в браузър: `pnpm exec playwright install chromium`.
- Кодът е в `apps/web` (React), `apps/server` (Hono) и `packages/shared` (общи типове).

## Пускане на сървър с Docker

Трябват Docker и Docker Compose. Всичко е на един порт: приложението, сървърът и migrations на базата.

```sh
cp .env.example .env    # попълни POSTGRES_PASSWORD и ключа за AI
docker compose up -d    # приложението е на http://localhost:3000
```

- Първия път образът се събира на място от кода (няколко минути).
- Обновяване: `docker compose pull && docker compose up -d`. Образът се публикува при всяко сливане в `main`.
- Обновяване от кода вместо от публикувания образ: `git pull && docker compose up -d --build`.
- Портът се отваря само за самата машина (`127.0.0.1`). От телефона се стига през Tailscale, виж по-долу.
- За проба без ключ сложи `KOLEGA_MODEL_KOLEGA=fake:echo` в `.env`.
- Текстът от документите (PDF, DOCX, снимки) се вади от Docling в отделен контейнер. Образът му е голям (няколко GB) и първото теглене отнема време. Без него колегите четат само TXT и MD.

## Архив

Данните са точно две неща: базата и папката с документите. Живеят в томовете `kolega_db` и `kolega_documents` и оцеляват при `docker compose down` и `up`. Трие ги само `docker compose down -v`, затова не го пускай без архив.

Архивът се прави ръчно. Пази двете копия извън сървъра:

```sh
docker compose exec -T db pg_dump -U kolega kolega > kolega.sql    # базата
docker compose cp app:/data/documents ./documents                  # папката с документите
```

Връщане на нова машина (с празни томове):

```sh
docker compose up -d db
docker compose exec -T db psql -U kolega kolega < kolega.sql
docker compose up -d
docker compose cp ./documents/. app:/data/documents
docker compose exec -u root app chown -R node:node /data/documents
```

## Достъп през Tailscale и HTTPS

В приложението няма вход. Затова не се отваря към интернет: стига се само от твоите устройства през Tailscale. HTTPS е нужен, защото без него телефонът не инсталира приложението.

1. Инсталирай Tailscale на сървъра и на телефона и влез с един и същ профил. На сървъра: `sudo tailscale up`.
2. В конзолата на Tailscale, страница DNS, включи MagicDNS и HTTPS Certificates.
3. На сървъра: `sudo tailscale serve --bg 3000`. Командата показва адреса, например `https://server.tailnet-ime.ts.net`. Сертификатът се издава и подновява сам.
4. На телефона, с включен Tailscale, отвори този адрес. В Chrome избери „Инсталиране на приложението“, а в Safari „Споделяне“ и „Към началния екран“.

Не ползвай `tailscale funnel`: той прави адреса публичен, а вход няма. Без мрежа KOLEGA показва, че работи само онлайн.

## Проверка с истински модел

`pnpm eval` пита истинския Claude общ въпрос и проверява, че KOLEGA отговаря на български, а после, че съобщение за тренировка се предава на колегата „Треньор“. Иска `KOLEGA_ANTHROPIC_API_KEY` в `.env` и струва пари, затова не е част от `pnpm check`. Без ключ се пропуска. Спира сам, когато разходът за нощта стигне `KOLEGA_EVAL_BUDGET_USD` (35 долара, ако не е зададено).

## Локален модел

KOLEGA работи и с локален модел през всеки OpenAI-съвместим адрес (LM Studio, Ollama, vLLM, llama.cpp). В `.env` сложи адреса и за всяка роля, която да минава през него, `local:` и името на модела:

```sh
KOLEGA_LOCAL_BASE_URL=http://localhost:1234/v1
KOLEGA_LOCAL_API_KEY=                          # само ако сървърът иска ключ
KOLEGA_MODEL_KOLEGA=local:име-на-модела        # KOLEGA
KOLEGA_MODEL_COLLEAGUE=local:име-на-модела     # колегите
KOLEGA_MODEL_BUILDER=local:име-на-модела       # строителят
KOLEGA_MODEL_CODEGEN=local:име-на-модела       # генериране на код
```

- Ролите са независими: може чатът да е локален, а строителят да остане с Claude. Ключ за Claude трябва само ако някоя роля е с Claude.
- `pnpm check:model` проверява връзката от край до край и казва какво работи: списък с модели, отговор на български, отговор на части и извикване на tool.
- `pnpm eval` се пуска и срещу локалния модел (този на роля KOLEGA), без ключ и без разход, и накрая дава отчет кои сценарии минават.
- Връщане към Claude: изтрий стойностите на четирите `KOLEGA_MODEL_...` (или ги направи `anthropic:...`) и сложи `KOLEGA_ANTHROPIC_API_KEY`.
- Адресът и ключът стоят само в `.env`. Не ги слагай в кода, в issues или в PR: репото е публично.
