import type { ChatMessage } from "@kolega/shared";
import { describe, expect, it } from "vitest";
import { t } from "../i18n/bg.ts";
import { createFakeProvider, type FakeCall } from "../models/fake.ts";
import { conversationText } from "./conversation.ts";

function message(id: number, role: ChatMessage["role"], text: string, name?: string): ChatMessage {
  return {
    id,
    role,
    text,
    colleague: name ? { id: name, name } : null,
    createdAt: new Date(2026, 11, 1).toISOString(),
  };
}

const TALK = [
  message(1, "user", "Не искам да бягам, искам силови тренировки."),
  message(2, "assistant", "Ето план: клек 3 по 10.", "Треньор"),
  message(3, "user", "Добре, запиши го."),
  message(4, "assistant", "Да направя ли промяната?"),
];

function modelWith(answers: string[]) {
  const calls: FakeCall[] = [];
  const provider = createFakeProvider({ builder: answers }, { calls });
  return { model: provider("builder"), calls };
}

describe("разговорът за строителя", () => {
  it("къс разговор влиза целият, с името на всеки, без да се вика моделът", async () => {
    const { model, calls } = modelWith([]);
    const text = await conversationText({ messages: TALK, model });

    expect(text).toBe(
      [
        "[Потребител] Не искам да бягам, искам силови тренировки.",
        "[Треньор] Ето план: клек 3 по 10.",
        "[Потребител] Добре, запиши го.",
        "[KOLEGA] Да направя ли промяната?",
      ].join("\n\n"),
    );
    expect(calls).toHaveLength(0);
  });

  it("празен разговор дава празен текст", async () => {
    const { model } = modelWith([]);
    expect(await conversationText({ messages: [], model })).toBe("");
  });

  it("дълъг разговор: старата част се обобщава, а краят остава дума по дума", async () => {
    const { model, calls } = modelWith(["Не иска бягане. Планът е клек 3 по 10."]);
    const usage: number[] = [];
    const text = await conversationText({
      messages: TALK,
      model,
      limit: 80,
      kept: 70,
      onUsage: (used) => usage.push(used.inputTokens),
    });

    expect(text).toBe(
      [
        t.builder.conversation.summaryHeading,
        "Не иска бягане. Планът е клек 3 по 10.",
        "",
        t.builder.conversation.recentHeading,
        "[Потребител] Добре, запиши го.\n\n[KOLEGA] Да направя ли промяната?",
      ].join("\n"),
    );
    // Обобщава се само старата част.
    const asked = JSON.stringify(calls[0]?.options.prompt);
    expect(asked).toContain("Не искам да бягам");
    expect(asked).toContain("клек 3 по 10");
    expect(asked).not.toContain("Добре, запиши го.");
    expect(usage).toHaveLength(1);
  });
});
