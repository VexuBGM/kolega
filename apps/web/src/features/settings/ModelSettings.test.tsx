import type { ModelRole, ModelSettingsResponse } from "@kolega/shared";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { t } from "@/i18n/bg";
import type { ModelSettingsApi } from "@/lib/settings-api";
import { ModelSettings } from "./ModelSettings";

afterEach(cleanup);

const options = ["anthropic:claude-sonnet-5-5", "anthropic:claude-opus-5-5"];

function state(codegen = "anthropic:claude-opus-5-5"): ModelSettingsResponse {
  return {
    roles: (["kolega", "colleague", "builder", "codegen"] as const).map((role) => ({
      role,
      current: role === "codegen" ? codegen : "anthropic:claude-sonnet-5-5",
      recommended: role === "codegen" ? "anthropic:claude-opus-5-5" : "anthropic:claude-sonnet-5-5",
      options,
    })),
  };
}

function fakeApi(settings: { failChoose?: boolean } = {}) {
  const chosen: [ModelRole, string][] = [];
  const api: ModelSettingsApi = {
    load: async () => state(),
    choose: async (role, model) => {
      if (settings.failChoose) {
        throw new Error("няма връзка");
      }
      chosen.push([role, model]);
      return state(model);
    },
  };
  return { api, chosen };
}

const select = (role: ModelRole) =>
  screen.findByRole<HTMLSelectElement>("combobox", { name: t.settings.roles[role] });

describe("настройки: модели по роля", () => {
  it("показва избор за всяка от 4-те роли с отбелязан препоръчан модел", async () => {
    render(<ModelSettings api={fakeApi().api} />);

    for (const role of ["kolega", "colleague", "builder", "codegen"] as const) {
      expect(await select(role)).toBeTruthy();
    }
    const codegen = await select("codegen");
    expect(codegen.value).toBe("anthropic:claude-opus-5-5");
    const labels = [...codegen.options].map((option) => option.textContent);
    expect(labels).toContain(`claude-opus-5-5 · anthropic (${t.settings.recommended})`);
    expect(labels).toContain("claude-sonnet-5-5 · anthropic");
  });

  it("сменя модела за генериране на код и казва това на сървъра", async () => {
    const { api, chosen } = fakeApi();
    render(<ModelSettings api={api} />);

    fireEvent.change(await select("codegen"), {
      target: { value: "anthropic:claude-sonnet-5-5" },
    });

    await waitFor(async () =>
      expect((await select("codegen")).value).toBe("anthropic:claude-sonnet-5-5"),
    );
    expect(chosen).toEqual([["codegen", "anthropic:claude-sonnet-5-5"]]);
  });

  it("при неуспешен избор има съобщение", async () => {
    render(<ModelSettings api={fakeApi({ failChoose: true }).api} />);
    fireEvent.change(await select("kolega"), { target: { value: "anthropic:claude-opus-5-5" } });
    expect((await screen.findByRole("alert")).textContent).toBe(t.settings.chooseFailed);
  });
});
