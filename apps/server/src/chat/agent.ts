import { jsonSchema, type ModelMessage, type SystemModelMessage, streamText, tool } from "ai";
import { z } from "zod";
import { type Trace, traceAgent } from "../debug/trace.ts";
import type { Model } from "../models/layer.ts";

/**
 * Tool, който агентът може да вика. Аргументите се описват със Zod: от схемата моделът
 * получава JSON Schema, а цикълът проверява с нея всяко извикване, преди да го изпълни.
 */
export type AgentTool = {
  description: string;
  inputSchema: z.ZodType;
  /**
   * Дали доставчикът да държи модела строго по схемата. По подразбиране да. Изключва се
   * за схеми с много незадължителни полета, които строгият режим на доставчика не приема;
   * проверката със Zod в цикъла остава и за тях.
   */
  strict?: boolean;
  /**
   * Tool, който приключва хода на агента: след успешно изпълнение моделът не се вика пак,
   * а резултатът казва с какво е викан (например предаване на разговора на друг).
   */
  final?: boolean;
  /** Вика се само с аргументи, минали проверката. Резултатът трябва да може да стане JSON. */
  execute(input: never): Promise<unknown>;
};

export type AgentUsage = {
  inputTokens: number;
  outputTokens: number;
};

export type AgentResult = {
  /** Целият текст, който моделът е написал за потребителя. */
  text: string;
  /** Колко пъти е викан моделът. */
  steps: number;
  usage: AgentUsage;
  /** Tool-ът, който е приключил хода, с проверените му аргументи. Няма го при обикновен отговор. */
  final?: { toolName: string; input: unknown };
};

type ToolResultPart = Extract<ModelMessage, { role: "tool" }>["content"][number];
type ToolOutput = Extract<ToolResultPart, { type: "tool-result" }>["output"];
type AssistantPart = Exclude<
  Extract<ModelMessage, { role: "assistant" }>["content"],
  string
>[number];

const DEFAULT_MAX_STEPS = 8;
/** Колко пъти подред моделът може да поправя сгрешено извикване на tool, преди да се откажем. */
const MAX_TOOL_REPAIRS = 2;

/**
 * Моделът не успя да извика tool правилно и след поправките: непознат tool, аргументи,
 * които не са JSON, или аргументи, които не минават проверката със Zod.
 */
export class ToolCallError extends Error {
  constructor(lastProblem: string) {
    super(
      `Моделът не извика tool правилно и след ${MAX_TOOL_REPAIRS} поправки. Последно: ${lastProblem}`,
    );
    this.name = "ToolCallError";
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function failed(message: string): ToolOutput {
  return { type: "error-text", value: message };
}

/**
 * Цикълът на агента: вика модела със `streamText`, подава текста му на части и
 * изпълнява поисканите tools, докато моделът отговори без да вика tool.
 *
 * - Моделът сам решава дали да вика tool (`auto`); никога не се принуждава (#18).
 * - Всяко извикване се проверява със Zod. Невалидни аргументи, непознат tool и грешка
 *   в самия tool се връщат на модела като резултат, за да се поправи в следващата стъпка.
 * - Tool с `final` приключва хода след успешно изпълнение, без ново извикване на модела.
 * - Ако моделът сгреши всички извиквания в стъпка повече от два пъти подред, спира с `ToolCallError`.
 * - На последната стъпка моделът не може да вика tools и отговаря с каквото има.
 * - Грешка от модела излиза като грешка от функцията.
 */
export async function runAgent(options: {
  model: Model;
  /** Една част или няколко, например с отбелязване за prompt caching. */
  instructions: string | SystemModelMessage[];
  messages: ModelMessage[];
  tools?: Record<string, AgentTool>;
  maxSteps?: number;
  onTextDelta?: (text: string) => void;
  /** Кой агент е това, за следата при дебъг (`KOLEGA_DEBUG=1`). */
  label?: string;
}): Promise<AgentResult> {
  const tools = options.tools ?? {};
  const maxSteps = options.maxSteps ?? DEFAULT_MAX_STEPS;
  // AI SDK получава само описанието и JSON Schema: проверката и изпълнението са тук.
  const declared = Object.fromEntries(
    Object.entries(tools).map(([name, entry]) => [
      name,
      tool({
        description: entry.description,
        inputSchema: jsonSchema(z.toJSONSchema(entry.inputSchema)),
        strict: entry.strict ?? true,
      }),
    ]),
  );

  const messages = [...options.messages];
  // Следата сочи същия списък: вижда и стъпките с tools, които се добавят по-долу.
  const trace: Trace | undefined = traceAgent({
    label: options.label ?? "agent",
    instructions: options.instructions,
    messages,
  });
  const usage: AgentUsage = { inputTokens: 0, outputTokens: 0 };
  let text = "";
  let final: AgentResult["final"];
  /** Колко стъпки подред са имали сгрешено извикване и какво е било последното. */
  let badSteps = 0;
  let lastProblem = "";
  /** Колко извиквания в текущата стъпка не са стигнали до tool. */
  let rejectedCalls = 0;

  /** Извикване, което не стига до tool-а: връща се на модела, за да го поправи. */
  function rejected(message: string): ToolOutput {
    lastProblem = message;
    rejectedCalls += 1;
    return failed(message);
  }

  async function resultOf(call: {
    toolName: string;
    input: unknown;
    invalid?: boolean;
    error?: unknown;
  }): Promise<ToolOutput> {
    const entry = tools[call.toolName];
    if (!entry) {
      const known = Object.keys(tools).join(", ");
      return rejected(`Няма tool „${call.toolName}“. Налични: ${known || "няма"}.`);
    }
    if (call.invalid) {
      return rejected(`Аргументите не са валиден JSON: ${errorText(call.error)}`);
    }
    const parsed = entry.inputSchema.safeParse(call.input);
    if (!parsed.success) {
      return rejected(
        `Невалидни аргументи за „${call.toolName}“:\n${z.prettifyError(parsed.error)}\nПоправи ги и извикай tool-а пак.`,
      );
    }
    try {
      const value = await entry.execute(parsed.data as never);
      if (entry.final) {
        final ??= { toolName: call.toolName, input: parsed.data };
      }
      return { type: "json", value: (value ?? null) as never };
    } catch (error) {
      return failed(`Грешка при изпълнение на „${call.toolName}“: ${errorText(error)}`);
    }
  }

  for (let step = 1; step <= maxSteps; step += 1) {
    const result = streamText({
      model: options.model,
      instructions: options.instructions,
      messages,
      tools: declared,
      // На последната позволена стъпка моделът отговаря с каквото има, без нови tools (#175).
      // Tools остават обявени, защото историята вече има извиквания.
      toolChoice: step === maxSteps && maxSteps > 1 ? "none" : "auto",
      // Грешките се хвърлят долу; без това AI SDK ги печата и сам.
      onError: () => {},
    });

    lastProblem = "";
    rejectedCalls = 0;
    const said: AssistantPart[] = [];
    const answered: ToolResultPart[] = [];
    let stepText = "";

    for await (const part of result.fullStream) {
      if (part.type === "text-delta") {
        stepText += part.text;
        options.onTextDelta?.(part.text);
      } else if (part.type === "tool-call") {
        said.push({
          type: "tool-call",
          toolCallId: part.toolCallId,
          toolName: part.toolName,
          input: part.input,
        });
        answered.push({
          type: "tool-result",
          toolCallId: part.toolCallId,
          toolName: part.toolName,
          output: await resultOf(part),
        });
      } else if (part.type === "error") {
        throw part.error instanceof Error ? part.error : new Error(errorText(part.error));
      }
    }

    const stepUsage = await result.usage;
    usage.inputTokens += stepUsage.inputTokens ?? 0;
    usage.outputTokens += stepUsage.outputTokens ?? 0;
    text += stepText;
    if (trace) {
      trace.steps.push({ text: stepText, calls: said, results: answered });
    }

    if (final) {
      return { text, steps: step, usage, final };
    }
    if (answered.length === 0) {
      return { text, steps: step, usage };
    }
    // Стъпка, в която поне едно извикване е стигнало до tool, не е сгрешена (#114).
    if (rejectedCalls < answered.length) {
      badSteps = 0;
    } else {
      badSteps += 1;
      if (badSteps > MAX_TOOL_REPAIRS) {
        throw new ToolCallError(lastProblem);
      }
    }
    messages.push({
      role: "assistant",
      content: stepText ? [{ type: "text", text: stepText }, ...said] : said,
    });
    messages.push({ role: "tool", content: answered });
  }

  throw new Error(`Агентът не стигна до отговор за ${maxSteps} стъпки.`);
}
