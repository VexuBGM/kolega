import { useEffect, useRef } from "react";
import { callPanelTool, panelUrl, watchRecords } from "@/lib/modules-api";
import { connectPanelHost } from "./host";
import { readPanelContext, watchPanelContext } from "./tokens";

/**
 * Панелът на колегата в изолирана среда: iframe само с `allow-scripts`, без
 * `allow-same-origin`. Кодът вътре няма достъп до бисквитките, storage и DOM на
 * приложението, а CSP на самия панел му спира мрежата. Единственият му изход е
 * общият вход през `postMessage`.
 */
export function PanelFrame(props: { moduleId: string; panelKey: string; title: string }) {
  const { moduleId, panelKey } = props;
  const frame = useRef<HTMLIFrameElement>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: нов `panelKey` значи нов iframe и нова връзка.
  useEffect(() => {
    const target = frame.current?.contentWindow;
    if (!target) {
      return;
    }
    const host = connectPanelHost({
      target,
      moduleId,
      context: readPanelContext(),
      callTool: callPanelTool,
    });
    const stopContext = watchPanelContext(() => host.setContext(readPanelContext()));
    // Нов запис от чата или отдругаде: панелът взима записите наново, без да се зарежда.
    const stopRecords = watchRecords(moduleId, host.recordsChanged);
    return () => {
      stopRecords();
      stopContext();
      host.close();
    };
  }, [moduleId, panelKey]);

  return (
    <iframe
      key={panelKey}
      ref={frame}
      data-testid="panel-frame"
      title={props.title}
      sandbox="allow-scripts"
      src={panelUrl(moduleId, panelKey)}
      className="block h-full w-full border-0"
    />
  );
}
