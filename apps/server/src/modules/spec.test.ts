import { describe, expect, it } from "vitest";
import { GOAL_TYPE, parseModuleSpec, SpecError } from "./spec.ts";

const VALID = `---
name: Финанси
description: Следи разходите ти.
recordTypes:
  - name: разход
    fields:
      - { name: дата, type: date, required: true }
      - { name: сума, type: number, required: true }
      - { name: категория, type: choice, options: [храна, транспорт] }
      - { name: бележка, type: text }
links:
  - { colleague: Организатор, purpose: Напомня за сметките. }
---

# Предназначение

- Да знам къде отиват парите ми.
- Да спестявам всеки месец.

# Инструкции

Питай за сумата, ако я няма.

## Тон

Кратко и топло.

# Панел

Списък с последните разходи.
`;

function rejected(markdown: string): SpecError {
  try {
    parseModuleSpec(markdown);
  } catch (error) {
    if (error instanceof SpecError) {
      return error;
    }
    throw error;
  }
  throw new Error("Очаквах спецификацията да бъде отказана.");
}

const pathsOf = (markdown: string) => rejected(markdown).issues.map((issue) => issue.path);

describe("parseModuleSpec", () => {
  it("чете структурираната част и свободния текст на валидна спецификация", () => {
    const spec = parseModuleSpec(VALID);
    expect(spec.name).toBe("Финанси");
    expect(spec.description).toBe("Следи разходите ти.");
    expect(spec.recordTypes).toEqual([
      {
        name: "разход",
        fields: [
          { name: "дата", type: "date", required: true },
          { name: "сума", type: "number", required: true },
          { name: "категория", type: "choice", required: false, options: ["храна", "транспорт"] },
          { name: "бележка", type: "text", required: false },
        ],
      },
    ]);
    expect(spec.links).toEqual([{ colleague: "Организатор", purpose: "Напомня за сметките." }]);
    expect(spec.purposes).toEqual(["Да знам къде отиват парите ми.", "Да спестявам всеки месец."]);
    expect(spec.instructions).toBe("Питай за сумата, ако я няма.\n\n## Тон\n\nКратко и топло.");
    expect(spec.panel).toBe("Списък с последните разходи.");
  });

  it("отказва непознат вид поле и казва точно кое поле е грешно", () => {
    const error = rejected(VALID.replace("type: number", "type: числоо"));
    expect(error.issues.map((issue) => issue.path)).toEqual(["recordTypes[0].fields[1].type"]);
    expect(error.message).toContain("recordTypes[0].fields[1].type");
  });

  it("отказва липсващо име на модула", () => {
    expect(pathsOf(VALID.replace("name: Финанси\n", ""))).toEqual(["name"]);
  });

  it("отказва непознат ключ в структурираната част", () => {
    expect(pathsOf(VALID.replace("links:", "linkz:"))).toContain("linkz");
  });

  it("отказва спецификация без предназначение", () => {
    const markdown = VALID.replace(/# Предназначение[\s\S]*?# Инструкции/, "# Инструкции");
    expect(pathsOf(markdown)).toEqual(["purposes"]);
  });

  it("отказва непознат раздел в свободния текст", () => {
    expect(pathsOf(VALID.replace("# Панел", "# Табло"))).toEqual(["Табло"]);
  });

  it("отказва две полета с едно име в един тип запис", () => {
    expect(pathsOf(VALID.replace("name: бележка", "name: сума"))).toEqual([
      "recordTypes[0].fields[3].name",
    ]);
  });

  it("отказва тип запис с името на вградената цел", () => {
    expect(pathsOf(VALID.replace("name: разход", `name: ${GOAL_TYPE.name}`))).toEqual([
      "recordTypes[0].name",
    ]);
  });

  it("отказва поле с избор без възможности", () => {
    expect(pathsOf(VALID.replace(", options: [храна, транспорт]", ""))).toEqual([
      "recordTypes[0].fields[2].options",
    ]);
  });

  it("отказва текст без структурирана част или със счупен YAML", () => {
    expect(pathsOf("# Предназначение\n\nНещо.")).toEqual(["frontmatter"]);
    expect(pathsOf("---\nname: [Финанси\n---\n")).toEqual(["frontmatter"]);
  });

  it("грешката е на български", () => {
    expect(rejected(VALID.replace("name: Финанси\n", "")).message).toMatch(/[а-я]/);
  });
});
