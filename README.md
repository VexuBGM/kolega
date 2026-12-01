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
- Без настройки базата е вградена (PGlite) и не иска Docker. За PostgreSQL копирай `.env.example` като `.env` и попълни `DATABASE_URL`.
- `pnpm check` не иска ключ за AI, Docker или мрежа. Преди първото пускане на тестовете в браузър: `pnpm exec playwright install chromium`.
- Кодът е в `apps/web` (React), `apps/server` (Hono) и `packages/shared` (общи типове).

## Проверка с истински модел

`pnpm eval` пита истинския Claude общ въпрос и проверява, че KOLEGA отговаря на български. Иска `KOLEGA_ANTHROPIC_API_KEY` в `.env` и струва пари, затова не е част от `pnpm check`. Без ключ се пропуска. Спира сам, когато разходът за нощта стигне `KOLEGA_EVAL_BUDGET_USD` (35 долара, ако не е зададено).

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
