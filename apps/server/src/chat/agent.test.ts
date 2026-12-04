import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createFakeProvider, type FakeAnswer, type FakeCall } from "../models/fake.ts";
import { type AgentTool, runAgent, ToolCallError } from "./agent.ts";

function fakeModel(answers: FakeAnswer[]) {
  const calls: FakeCall[] = [];
  const model = createFakeProvider({ проба: answers }, { calls })("проба");
  return { model, calls };
}

/** Tool за тестовете: събира две числа и помни с какво е викан. */
function sumTool() {
  const inputs: unknown[] = [];
  const tool: AgentTool = {
    description: "Събира две числа.",
    inputSchema: z.object({ a: z.number(), b: z.number() }),
    execute: async (input: { a: number; b: number }) => {
      inputs.push(input);
      return { sum: input.a + input.b };
    },
  };
  return { tool, inputs };
}

const question = [{ role: "user" as const, content: "Колко е 2 + 3?" }];

/** Какво е получил моделът като резултат от tools при дадено извикване. */
function toolResults(call: FakeCall | undefined) {
  return (call?.options.prompt ?? [])
    .filter((message) => message.role === "tool")
    .flatMap((message) => message.content)
    .filter((part) => part.type === "tool-result")
    .map((part) => ({
      toolName: part.toolName,
      type: part.output.type,
      value: "value" in part.output ? part.output.value : undefined,
    }));
}

describe("цикъл на агента", () => {
  it("без tools връща текста на модела и го подава на части", async () => {
    const { model } = fakeModel(["Небето е синьо заради разсейването на светлината."]);
    const parts: string[] = [];

    const result = await runAgent({
      model,
      instructions: "Отговаряй на български.",
      messages: question,
      onTextDelta: (text) => parts.push(text),
    });

    expect(result.text).toBe("Небето е синьо заради разсейването на светлината.");
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.join("")).toBe(result.text);
  });

  it("невалидни аргументи на tool се връщат на модела и вторият опит минава", async () => {
    const { model, calls } = fakeModel([
      { toolCalls: [{ toolName: "събери", input: { a: "две", b: 3 } }] },
      { toolCalls: [{ toolName: "събери", input: { a: 2, b: 3 } }] },
      "Точно 5.",
    ]);
    const { tool, inputs } = sumTool();

    const result = await runAgent({
      model,
      instructions: "Смятай с tool.",
      messages: question,
      tools: { събери: tool },
    });

    // Първото извикване не е стигнало до tool-а: изпълнен е само поправеният опит.
    expect(inputs).toEqual([{ a: 2, b: 3 }]);
    expect(calls).toHaveLength(3);

    // Вторият път моделът вижда собственото си извикване и грешката от Zod за поле „a“.
    const afterInvalid = toolResults(calls[1]);
    expect(afterInvalid).toHaveLength(1);
    expect(afterInvalid[0]?.toolName).toBe("събери");
    expect(afterInvalid[0]?.type).toBe("error-text");
    expect(String(afterInvalid[0]?.value)).toContain("a");
    expect(String(afterInvalid[0]?.value)).toMatch(/number/i);

    // Третият път вижда и резултата от успешния опит.
    const afterValid = toolResults(calls[2]);
    expect(afterValid).toHaveLength(2);
    expect(afterValid[1]).toEqual({ toolName: "събери", type: "json", value: { sum: 5 } });

    expect(result.text).toBe("Точно 5.");
    expect(result.steps).toBe(3);
  });

  it("аргументи, които не са JSON, и непознат tool също се връщат на модела", async () => {
    const { model, calls } = fakeModel([
      {
        toolCalls: [
          { toolName: "събери", input: "{не е json" },
          { toolName: "извади", input: { a: 1, b: 2 } },
        ],
      },
      "Не успях да сметна.",
    ]);
    const { tool, inputs } = sumTool();

    const result = await runAgent({
      model,
      instructions: "Смятай с tool.",
      messages: question,
      tools: { събери: tool },
    });

    expect(inputs).toEqual([]);
    const results = toolResults(calls[1]);
    expect(results.map((part) => part.type)).toEqual(["error-text", "error-text"]);
    expect(String(results[1]?.value)).toContain("извади");
    expect(result.text).toBe("Не успях да сметна.");
  });

  it("ако и след две поправки извикването е грешно, спира с ToolCallError", async () => {
    const wrong = { toolCalls: [{ toolName: "събери", input: { a: "две", b: 3 } }] };
    const { model, calls } = fakeModel([wrong, wrong, wrong, wrong, "Точно 5."]);
    const { tool, inputs } = sumTool();

    const error = await runAgent({
      model,
      instructions: "Смятай с tool.",
      messages: question,
      tools: { събери: tool },
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ToolCallError);
    expect(String(error)).toContain("Невалидни аргументи");
    // Първи опит и две поправки: четвърти път моделът не се вика.
    expect(calls).toHaveLength(3);
    expect(inputs).toEqual([]);
  });

  it("поправките се броят подред: успешно извикване ги нулира", async () => {
    const wrong = { toolCalls: [{ toolName: "събери", input: { a: "две", b: 3 } }] };
    const right = { toolCalls: [{ toolName: "събери", input: { a: 2, b: 3 } }] };
    const { model } = fakeModel([wrong, wrong, right, wrong, wrong, right, "Точно 5."]);
    const { tool, inputs } = sumTool();

    const result = await runAgent({
      model,
      instructions: "Смятай с tool.",
      messages: question,
      tools: { събери: tool },
    });

    expect(result.text).toBe("Точно 5.");
    expect(inputs).toHaveLength(2);
  });

  it("грешка в самия tool се връща на модела, а цикълът продължава", async () => {
    const { model, calls } = fakeModel([
      { toolCalls: [{ toolName: "чупи", input: {} }] },
      "Нещо се обърка, пробвай пак.",
    ]);
    const broken: AgentTool = {
      description: "Винаги пада.",
      inputSchema: z.object({}),
      execute: async () => {
        throw new Error("няма връзка с базата");
      },
    };

    const result = await runAgent({
      model,
      instructions: "",
      messages: question,
      tools: { чупи: broken },
    });

    const results = toolResults(calls[1]);
    expect(results[0]?.type).toBe("error-text");
    expect(String(results[0]?.value)).toContain("няма връзка с базата");
    expect(result.text).toBe("Нещо се обърка, пробвай пак.");
  });

  it("никога не принуждава модела да вика tool", async () => {
    const { model, calls } = fakeModel([
      { toolCalls: [{ toolName: "събери", input: { a: 2, b: 3 } }] },
      "5",
    ]);
    const { tool } = sumTool();

    await runAgent({ model, instructions: "", messages: question, tools: { събери: tool } });

    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(call.options.toolChoice).toEqual({ type: "auto" });
    }
  });

  it("моделът получава JSON Schema на tool-а и инструкциите", async () => {
    const { model, calls } = fakeModel(["5"]);
    const { tool } = sumTool();

    await runAgent({
      model,
      instructions: "Смятай с tool.",
      messages: question,
      tools: { събери: tool },
    });

    const options = calls[0]?.options;
    expect(options?.prompt[0]).toEqual({ role: "system", content: "Смятай с tool." });
    expect(options?.tools).toHaveLength(1);
    const sent = options?.tools?.[0];
    expect(sent?.name).toBe("събери");
    expect(sent?.type === "function" && sent.inputSchema).toMatchObject({
      type: "object",
      required: ["a", "b"],
    });
  });

  it("грешка от модела излиза като грешка, не като празен отговор", async () => {
    const { model } = fakeModel([{ text: "Започвам", error: "моделът е претоварен" }]);
    const parts: string[] = [];

    await expect(
      runAgent({
        model,
        instructions: "",
        messages: question,
        onTextDelta: (text) => parts.push(text),
      }),
    ).rejects.toThrow("моделът е претоварен");
    expect(parts.join("")).toBe("Започвам");
  });

  it("на последната стъпка моделът отговаря без нови tools, вместо грешка", async () => {
    const again = { toolCalls: [{ toolName: "събери", input: { a: 1, b: 1 } }] };
    const { model, calls } = fakeModel([again, again, "Събрах каквото успях."]);
    const { tool, inputs } = sumTool();

    const result = await runAgent({
      model,
      instructions: "",
      messages: question,
      tools: { събери: tool },
      maxSteps: 3,
    });

    expect(result.text).toBe("Събрах каквото успях.");
    expect(result.steps).toBe(3);
    expect(inputs).toHaveLength(2);
    expect(calls.map((call) => call.options.toolChoice?.type)).toEqual(["auto", "auto", "none"]);
  });

  it("стъпка с едно вярно и едно грешно извикване не се брои за сгрешена", async () => {
    const mixed = {
      toolCalls: [
        { toolName: "събери", input: { a: 2, b: 3 } },
        { toolName: "събери", input: { a: "две", b: 3 } },
      ],
    };
    const { model } = fakeModel([mixed, mixed, mixed, mixed, "Точно 5."]);
    const { tool, inputs } = sumTool();

    const result = await runAgent({
      model,
      instructions: "",
      messages: question,
      tools: { събери: tool },
      maxSteps: 6,
    });

    expect(result.text).toBe("Точно 5.");
    expect(inputs).toHaveLength(4);
  });

  it("събира изразходваните tokens от всички стъпки", async () => {
    const { model } = fakeModel([
      { toolCalls: [{ toolName: "събери", input: { a: 2, b: 3 } }] },
      "5",
    ]);
    const { tool } = sumTool();

    const result = await runAgent({
      model,
      instructions: "",
      messages: question,
      tools: { събери: tool },
    });

    expect(result.usage).toEqual({ inputTokens: 20, outputTokens: 10 });
  });

  describe("tool, който приключва хода", () => {
    /** Tool, след който агентът спира, за да поеме друг (предаване). */
    function passTool(): AgentTool {
      return {
        description: "Предава разговора.",
        inputSchema: z.object({ to: z.enum(["Треньор"]) }),
        final: true,
        execute: async (input: { to: string }) => ({ passed: input.to }),
      };
    }

    it("след него моделът не се вика пак и резултатът казва с какво е викан", async () => {
      const { model, calls } = fakeModel([
        {
          text: "Това е за Треньора.",
          toolCalls: [{ toolName: "pass", input: { to: "Треньор" } }],
        },
      ]);

      const result = await runAgent({
        model,
        instructions: "",
        messages: question,
        tools: { pass: passTool() },
      });

      expect(calls).toHaveLength(1);
      expect(result.final).toEqual({ toolName: "pass", input: { to: "Треньор" } });
      expect(result.text).toBe("Това е за Треньора.");
      expect(result.steps).toBe(1);
    });

    it("с невалидни аргументи не приключва хода: моделът получава грешката", async () => {
      const { model, calls } = fakeModel([
        { toolCalls: [{ toolName: "pass", input: { to: "Готвач" } }] },
        "Нямам такъв колега.",
      ]);

      const result = await runAgent({
        model,
        instructions: "",
        messages: question,
        tools: { pass: passTool() },
      });

      expect(calls).toHaveLength(2);
      expect(result.final).toBeUndefined();
      expect(result.text).toBe("Нямам такъв колега.");
      expect(toolResults(calls[1])[0]?.type).toBe("error-text");
    });

    it("отговор без такъв tool няма „final“", async () => {
      const { model } = fakeModel(["5"]);

      const result = await runAgent({ model, instructions: "", messages: question });

      expect(result.final).toBeUndefined();
    });
  });

  it("tool може да се обяви без строга схема, а по подразбиране е със строга", async () => {
    const { model, calls } = fakeModel(["5"]);
    const { tool } = sumTool();

    await runAgent({
      model,
      instructions: "",
      messages: question,
      tools: { strict: tool, loose: { ...tool, strict: false } },
    });

    const sent = (calls[0]?.options.tools ?? []).map((entry) => [
      entry.name,
      entry.type === "function" && entry.strict,
    ]);
    expect(sent).toEqual([
      ["strict", true],
      ["loose", false],
    ]);
  });
});
