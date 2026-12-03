import { useEffect, useRef } from "react";
import { t } from "@/i18n/bg";
import { callPreviewTool, previewUrl } from "@/lib/modules-api";
import { connectPanelHost } from "./host";
import { readPanelContext, watchPanelContext } from "./tokens";

/**
 * Прегледът на панела при строенето на колега (#63): черновата на кода, събрана като
 * всеки панел, в същата изолирана среда като панела на колега. Данните са примерни:
 * колегата още го няма.
 */
export function PanelPreview(props: { buildId: number; panelKey: string }) {
  const { buildId, panelKey } = props;
  const frame = useRef<HTMLIFrameElement>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: нов `panelKey` значи нов iframe и нова връзка.
  useEffect(() => {
    const target = frame.current?.contentWindow;
    if (!target) {
      return;
    }
    const host = connectPanelHost({
      target,
      moduleId: String(buildId),
      context: readPanelContext(),
      callTool: (_id, name, args) => callPreviewTool(buildId, name, args),
    });
    const stopContext = watchPanelContext(() => host.setContext(readPanelContext()));
    return () => {
      stopContext();
      host.close();
    };
  }, [buildId, panelKey]);

  return (
    <iframe
      key={panelKey}
      ref={frame}
      data-testid="panel-preview"
      title={t.panel.preview}
      sandbox="allow-scripts"
      src={previewUrl(buildId, panelKey)}
      className="mt-2 block aspect-3/4 md:aspect-4/3 w-full rounded-lg border bg-background"
    />
  );
}
