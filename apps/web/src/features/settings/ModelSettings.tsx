import type { ModelRoleSetting, ModelSettingsResponse } from "@kolega/shared";
import { useEffect, useId, useState } from "react";
import { Card } from "@/components/ui/card";
import { t } from "@/i18n/bg";
import { type ModelSettingsApi, modelSettingsApi } from "@/lib/settings-api";

/** „доставчик:модел“ за показване: първо моделът, после доставчикът. */
function modelLabel(value: string, recommended: string): string {
  const separator = value.indexOf(":");
  const label = `${value.slice(separator + 1)} · ${value.slice(0, separator)}`;
  return value === recommended ? `${label} (${t.settings.recommended})` : label;
}

function RoleChoice(props: { setting: ModelRoleSetting; onChoose: (model: string) => void }) {
  const id = useId();
  const { setting } = props;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="font-semibold">
        {t.settings.roles[setting.role]}
      </label>
      <select
        id={id}
        value={setting.current}
        onChange={(event) => props.onChoose(event.target.value)}
        className="h-control w-full min-w-0 rounded-sm border border-border bg-background px-3 text-base text-foreground focus-visible:outline-2 focus-visible:outline-foreground focus-visible:outline-offset-2"
      >
        {setting.options.map((option) => (
          <option key={option} value={option}>
            {modelLabel(option, setting.recommended)}
          </option>
        ))}
      </select>
      <p className="text-muted-foreground text-xs">
        {t.settings.recommendedHint(modelLabel(setting.recommended, ""))}
      </p>
    </div>
  );
}

/** Моделът за всяка от 4-те роли, с препоръчания избор (#67). */
export function ModelSettings({ api = modelSettingsApi }: { api?: ModelSettingsApi }) {
  const [settings, setSettings] = useState<ModelSettingsResponse | null>(null);
  const [failure, setFailure] = useState<"load" | "choose" | null>(null);

  useEffect(() => {
    let current = true;
    api.load().then(
      (loaded) => current && setSettings(loaded),
      () => current && setFailure("load"),
    );
    return () => {
      current = false;
    };
  }, [api]);

  async function choose(setting: ModelRoleSetting, model: string) {
    setFailure(null);
    try {
      setSettings(await api.choose(setting.role, model));
    } catch {
      setFailure("choose");
    }
  }

  return (
    <>
      <h2 className="font-semibold text-lg">{t.settings.models}</h2>
      <p className="text-muted-foreground">{t.settings.modelsIntro}</p>
      {settings === null && failure !== "load" && (
        <p role="status" className="text-muted-foreground">
          {t.settings.modelsLoading}
        </p>
      )}
      {failure && (
        <p role="alert" className="text-destructive">
          {failure === "load" ? t.settings.modelsFailed : t.settings.chooseFailed}
        </p>
      )}
      {settings && (
        <Card>
          {settings.roles.map((setting) => (
            <RoleChoice
              key={setting.role}
              setting={setting}
              onChoose={(model) => void choose(setting, model)}
            />
          ))}
        </Card>
      )}
    </>
  );
}
