import { useNavigation } from "@/store/workspace/navigation";
import { LogSettingsView } from "./components/LogSettingsView";
export function LogViewer() {
  return <LogSettingsView onShowOutput={() => useNavigation.getState().showOutput()} />;
}
