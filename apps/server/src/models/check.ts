import { MODEL_ROLES, type ModelRole } from "@kolega/shared";
import { generateText, jsonSchema, streamText, tool } from "ai";
import { z } from "zod";
import type { Config } from "../config.ts";
import { cyrillicShare } from "../evals/bulgarian.ts";
import { LOCAL_PROVIDER } from "./config.ts";
import { createModelLayer, defaultProviders, type Model } from "./layer.ts";

export type ModelCheck = {
  name: string;
  status: "passed" | "failed" | "skipped";
  /** Какво е видяла проверката или защо е паднала. */
  detail: string;
};

export type ModelCheckReport = {
  model: string;
  roles: ModelRole[];
  checks: ModelCheck[];
};

export type ModelCheckResult = {
  status: "passed" | "failed" | "nothing-to-check";
  reports: ModelCheckReport[];
};

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** Поне толкова от буквите в отговора трябва да са на кирилица. */
const MIN_CYRILLIC_SHARE = 0.8;

/** Tool за проверката: аргументите му се проверяват със Zod, както в приложението. */
const workoutInput = z.object({
  vid: z.string().min(1).describe("Вид на тренировката, например „бягане“."),
  minuti: z.number().positive().describe("Колко минути е продължила."),
});
const WORKOUT_TOOL = "zapishi_trenirovka";

const passed = (name: string, detail: string): ModelCheck => ({ name, status: "passed", detail });
const failed = (name: string, detail: string): ModelCheck => ({ name, status: "failed", detail });

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function short(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > 120 ? `${line.slice(0, 120)}…` : line;
}

/** Първата проверка: адресът отговаря и списъкът му с модели съдържа избрания. */
async function checkModelList(
  name: string,
  options: { baseUrl: string; apiKey: string | undefined; modelId: string; fetch: Fetch },
): Promise<ModelCheck> {
  let response: Response;
  try {
    response = await options.fetch(`${options.baseUrl}/models`, {
      headers: options.apiKey ? { authorization: `Bearer ${options.apiKey}` } : {},
    });
  } catch {
    // Причината от fetch не се печата: в нея може да стои самият адрес.
    return failed(
      name,
      "няма връзка с адреса в KOLEGA_LOCAL_BASE_URL. Пуснат ли е сървърът с модела и верен ли е адресът?",
    );
  }
  if (response.status === 401 || response.status === 403) {
    return failed(name, "сървърът отказа ключа. Провери KOLEGA_LOCAL_API_KEY.");
  }
  let ids: string[];
  try {
    if (!response.ok) {
      throw new Error(`код ${response.status}`);
    }
    const body = (await response.json()) as { data?: { id?: unknown }[] };
    if (!Array.isArray(body.data)) {
      throw new Error("отговорът няма списък „data“");
    }
    ids = body.data.map((entry) => String(entry.id));
  } catch (error) {
    return failed(
      name,
      `адресът отговори, но не със списък с модели (${errorText(error)}). KOLEGA_LOCAL_BASE_URL трябва да е OpenAI-съвместим адрес и обикновено завършва на /v1.`,
    );
  }
  if (!ids.includes(options.modelId)) {
    return failed(
      name,
      `грешен модел: „${options.modelId}“ го няма на този адрес. Налични: ${ids.join(", ") || "няма"}.`,
    );
  }
  return passed(name, `„${options.modelId}“ е сред моделите на адреса (общо ${ids.length}).`);
}

async function checkAnswer(name: string, model: Model): Promise<ModelCheck> {
  try {
    const { text } = await generateText({
      model,
      prompt: "Отговори с едно кратко изречение на български: кой ден идва след понеделник?",
    });
    if (text.trim() === "") {
      return failed(name, "моделът върна празен отговор.");
    }
    if (cyrillicShare(text) < MIN_CYRILLIC_SHARE) {
      return failed(name, `отговорът не е на български: „${short(text)}“`);
    }
    return passed(name, `„${short(text)}“`);
  } catch (error) {
    return failed(name, `моделът не отговори: ${errorText(error)}`);
  }
}

async function checkStreaming(name: string, model: Model): Promise<ModelCheck> {
  try {
    const result = streamText({
      model,
      prompt: "Преброй с думи от едно до десет на български.",
      // Грешките се хвърлят долу; без това AI SDK ги печата и сам.
      onError: () => {},
    });
    let parts = 0;
    let text = "";
    for await (const part of result.fullStream) {
      if (part.type === "text-delta" && part.text !== "") {
        parts += 1;
        text += part.text;
      } else if (part.type === "error") {
        throw part.error;
      }
    }
    if (text.trim() === "") {
      return failed(name, "моделът върна празен отговор.");
    }
    if (parts < 2) {
      return failed(name, "отговорът дойде наведнъж, а не на части.");
    }
    return passed(name, `отговорът дойде на ${parts} части.`);
  } catch (error) {
    return failed(name, `моделът не отговори на части: ${errorText(error)}`);
  }
}

async function checkToolCall(name: string, model: Model): Promise<ModelCheck> {
  try {
    const result = await generateText({
      model,
      instructions: `Когато потребителят каже, че е тренирал, запиши тренировката с tool-а ${WORKOUT_TOOL}.`,
      prompt: "Запиши тренировка: бягане, 30 минути.",
      tools: {
        [WORKOUT_TOOL]: tool({
          description: "Записва една тренировка на потребителя.",
          inputSchema: jsonSchema(z.toJSONSchema(workoutInput)),
        }),
      },
      // Както в приложението: моделът сам решава дали да вика tool.
      toolChoice: "auto",
    });
    const call = result.toolCalls.find((entry) => entry.toolName === WORKOUT_TOOL);
    if (!call) {
      const other = result.toolCalls[0]?.toolName;
      return failed(
        name,
        other
          ? `моделът извика tool, който не съществува („${other}“).`
          : `моделът не вика tools: отговори с текст („${short(result.text)}“), вместо да извика ${WORKOUT_TOOL}.`,
      );
    }
    const input = workoutInput.safeParse(call.input);
    if (!input.success) {
      return failed(
        name,
        `моделът извика ${WORKOUT_TOOL} с невалидни аргументи ${JSON.stringify(call.input)}: ${short(z.prettifyError(input.error))}`,
      );
    }
    return passed(name, `${WORKOUT_TOOL}(${JSON.stringify(input.data)})`);
  } catch (error) {
    return failed(name, `моделът не вика tools: ${errorText(error)}`);
  }
}

/** Имената на четирите проверки, както излизат в отчета. */
export const MODEL_CHECKS = {
  list: "1. Списък с модели",
  answer: "2. Отговор на български",
  streaming: "3. Отговор на части (streaming)",
  toolCall: "4. Извикване на tool",
} as const;

const MARKS: Record<ModelCheck["status"], string> = {
  passed: "РАБОТИ",
  failed: "НЕ РАБОТИ",
  skipped: "ПРОПУСНАТО",
};

/**
 * `pnpm check:model`: проверява от край до край всеки локален модел, избран за някоя роля,
 * и казва на български какво работи. Адресът не се печата: той стои само в `.env`.
 */
export async function runModelCheck(options: {
  config: Config;
  log: (line: string) => void;
  fetch?: Fetch;
}): Promise<ModelCheckResult> {
  const { config, log } = options;
  const fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));

  const rolesByModel = new Map<string, ModelRole[]>();
  for (const role of MODEL_ROLES) {
    const ref = config.models[role];
    if (ref.provider === LOCAL_PROVIDER) {
      rolesByModel.set(ref.model, [...(rolesByModel.get(ref.model) ?? []), role]);
    } else {
      log(`Роля ${role}: ${ref.provider}:${ref.model}. Не е локален модел и не се проверява тук.`);
    }
  }
  if (rolesByModel.size === 0) {
    log(
      "Няма какво да се провери: никоя роля не ползва локален модел. Сложи например KOLEGA_MODEL_KOLEGA=local:име-на-модела в .env.",
    );
    return { status: "nothing-to-check", reports: [] };
  }

  const baseUrl = config.local.baseUrl;
  const layer = createModelLayer({
    models: config.models,
    providers: defaultProviders({ anthropicApiKey: undefined, local: config.local }),
  });

  const reports: ModelCheckReport[] = [];
  for (const [modelId, roles] of rolesByModel) {
    log(`Локален модел „${modelId}“ (роли: ${roles.join(", ")})`);
    const checks: ModelCheck[] = [];
    const add = (check: ModelCheck) => {
      checks.push(check);
      log(`  ${MARKS[check.status]}  ${check.name}: ${check.detail}`);
    };

    add(
      baseUrl
        ? await checkModelList(MODEL_CHECKS.list, {
            baseUrl,
            apiKey: config.local.apiKey,
            modelId,
            fetch: fetchImpl,
          })
        : failed(MODEL_CHECKS.list, "липсва адрес. Сложи KOLEGA_LOCAL_BASE_URL в .env."),
    );
    if (checks[0]?.status === "passed") {
      const model = layer.modelFor(roles[0] as ModelRole);
      add(await checkAnswer(MODEL_CHECKS.answer, model));
      add(await checkStreaming(MODEL_CHECKS.streaming, model));
      add(await checkToolCall(MODEL_CHECKS.toolCall, model));
    } else {
      for (const name of [MODEL_CHECKS.answer, MODEL_CHECKS.streaming, MODEL_CHECKS.toolCall]) {
        add({ name, status: "skipped", detail: "първо трябва да мине проверка 1." });
      }
    }
    reports.push({ model: modelId, roles, checks });
  }

  const all = reports.flatMap((report) => report.checks);
  const working = all.filter((check) => check.status === "passed").length;
  log(
    working === all.length
      ? `Всичко работи: ${working} от ${all.length} проверки минаха.`
      : `Има проблем: ${working} от ${all.length} проверки минаха.`,
  );
  return { status: working === all.length ? "passed" : "failed", reports };
}
