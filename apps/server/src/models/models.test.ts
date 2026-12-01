import { MODEL_ROLES, type ModelRole } from "@kolega/shared";
import { generateText, streamText } from "ai";
import { describe, expect, it } from "vitest";
import { DEFAULT_MODELS, modelsConfigFromEnv } from "./config.ts";
import { createFakeProvider, type FakeReply } from "./fake.ts";
import { createModelLayer, defaultProviders, type ModelLayer } from "./layer.ts";

/** Кодът, който вика модел, знае само ролята. */
async function ask(layer: ModelLayer, role: ModelRole): Promise<string> {
  const { text } = await generateText({ model: layer.modelFor(role), prompt: "Здрасти" });
  return text;
}

function layerFromEnv(
  env: Record<string, string>,
  answers: Record<string, FakeReply[]>,
): ModelLayer {
  return createModelLayer({
    models: modelsConfigFromEnv(env),
    providers: {
      ...defaultProviders({ anthropicApiKey: undefined }),
      fake: createFakeProvider(answers),
    },
  });
}

const allFake = {
  KOLEGA_MODEL_KOLEGA: "fake:kolega",
  KOLEGA_MODEL_COLLEAGUE: "fake:colleague",
  KOLEGA_MODEL_BUILDER: "fake:builder",
  KOLEGA_MODEL_CODEGEN: "fake:codegen",
};

describe("слой за модели", () => {
  it("фалшивият модел връща зададения отговор през слоя", async () => {
    const layer = layerFromEnv(allFake, { kolega: ["Здравей! Аз съм KOLEGA."] });
    expect(await ask(layer, "kolega")).toBe("Здравей! Аз съм KOLEGA.");
  });

  it("зададените отговори идват по реда си", async () => {
    const layer = layerFromEnv(allFake, { colleague: ["първи", "втори"] });
    expect(await ask(layer, "colleague")).toBe("първи");
    expect(await ask(layer, "colleague")).toBe("втори");
  });

  it("отговорът на фалшивия модел може да зависи от това, което е получил", async () => {
    const layer = layerFromEnv(allFake, {
      kolega: [(call) => `Получих ${call.prompt.length} съобщение.`],
    });
    const result = streamText({ model: layer.modelFor("kolega"), prompt: "Примери?" });

    expect(await result.text).toBe("Получих 1 съобщение.");
  });

  it("фалшивият модел отговаря и на части (streaming)", async () => {
    const layer = layerFromEnv(allFake, { kolega: ["Треньор, Финанси, Организатор"] });
    const result = streamText({ model: layer.modelFor("kolega"), prompt: "Примери?" });
    const parts: string[] = [];
    for await (const part of result.textStream) {
      parts.push(part);
    }
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.join("")).toBe("Треньор, Финанси, Организатор");
  });

  it("смяната на модела на роля е само промяна в конфигурацията", async () => {
    const answers = { builder: ["от модел А"], "друг-модел": ["от модел Б"] };
    const before = layerFromEnv(allFake, answers);
    const after = layerFromEnv({ ...allFake, KOLEGA_MODEL_BUILDER: "fake:друг-модел" }, answers);

    expect(await ask(before, "builder")).toBe("от модел А");
    expect(await ask(after, "builder")).toBe("от модел Б");
    expect(after.modelFor("builder").modelId).toBe("друг-модел");
  });

  it("всяка от 4-те роли има свой модел", () => {
    expect(MODEL_ROLES).toEqual(["kolega", "colleague", "builder", "codegen"]);
    const layer = layerFromEnv(allFake, {});
    for (const role of MODEL_ROLES) {
      expect(layer.modelFor(role).modelId).toBe(role);
    }
  });

  it("свършилите зададени отговори дават ясна грешка", async () => {
    const layer = layerFromEnv(allFake, { kolega: [] });
    await expect(ask(layer, "kolega")).rejects.toThrow("няма зададен отговор");
  });
});

describe("конфигурация на моделите", () => {
  it("началните стойности са от решението в #18", () => {
    expect(modelsConfigFromEnv({})).toEqual(DEFAULT_MODELS);
    expect(DEFAULT_MODELS).toEqual({
      kolega: { provider: "anthropic", model: "claude-sonnet-5-5" },
      colleague: { provider: "anthropic", model: "claude-sonnet-5-5" },
      builder: { provider: "anthropic", model: "claude-sonnet-5-5" },
      codegen: { provider: "anthropic", model: "claude-opus-5-5" },
    });
  });

  it("чете „доставчик:модел“ за всяка роля, а празна стойност значи началната", () => {
    const config = modelsConfigFromEnv({
      KOLEGA_MODEL_CODEGEN: "fake:code:v2",
      KOLEGA_MODEL_KOLEGA: "",
    });
    expect(config.codegen).toEqual({ provider: "fake", model: "code:v2" });
    expect(config.kolega).toEqual(DEFAULT_MODELS.kolega);
  });

  it("отказва стойност без доставчик", () => {
    expect(() => modelsConfigFromEnv({ KOLEGA_MODEL_BUILDER: "claude-sonnet-5-5" })).toThrow(
      "KOLEGA_MODEL_BUILDER",
    );
  });

  it("непознат доставчик дава ясна грешка", () => {
    const layer = layerFromEnv({ ...allFake, KOLEGA_MODEL_KOLEGA: "ollama:qwen3" }, {});
    expect(() => layer.modelFor("kolega")).toThrow("ollama");
  });
});

describe("доставчик anthropic", () => {
  it("с ключ създава модела от конфигурацията, без заявка към мрежата", () => {
    const layer = createModelLayer({
      models: DEFAULT_MODELS,
      providers: defaultProviders({ anthropicApiKey: "test-key" }),
    });
    expect(layer.modelFor("kolega").modelId).toBe("claude-sonnet-5-5");
    expect(layer.modelFor("codegen").modelId).toBe("claude-opus-5-5");
  });

  it("без ключ слоят се създава, а грешката идва чак при поискване на модела", () => {
    const layer = createModelLayer({
      models: DEFAULT_MODELS,
      providers: defaultProviders({ anthropicApiKey: undefined }),
    });
    expect(() => layer.modelFor("kolega")).toThrow("KOLEGA_ANTHROPIC_API_KEY");
  });
});
