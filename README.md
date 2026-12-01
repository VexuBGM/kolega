# KOLEGA

Модулна AI система: създаваш специализирани асистенти („колеги“) само като пишеш в чата. Термините са в [GLOSSARY.md](GLOSSARY.md), правилата за работа в [AGENTS.md](AGENTS.md).

## Пускане и проверка

Трябват Node.js 24 и pnpm 10.

```sh
pnpm install
pnpm dev      # сървър на :3000 и приложение на http://localhost:5173
pnpm check    # типове, Biome, Vitest, сборка и Playwright
```

- Страницата показва дали сървърът и базата отговарят.
- Основните компоненти и цветовете се виждат на `/komponenti`. Стойностите им са само в `apps/web/src/styles/tokens.css`.
- Без настройки базата е вградена (PGlite) и не иска Docker. За PostgreSQL копирай `.env.example` като `.env` и попълни `DATABASE_URL`.
- `pnpm check` не иска ключ за AI, Docker или мрежа. Преди първото пускане на тестовете в браузър: `pnpm exec playwright install chromium`.
- Кодът е в `apps/web` (React), `apps/server` (Hono) и `packages/shared` (общи типове).
