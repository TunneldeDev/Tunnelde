import { api } from "@/lib/api/ipc";
import { useMarketplace } from "@/store/plugins/marketplace";
import { useDialogs } from "@/store/ui/dialogs";
import { toast } from "@/store/ui/toasts";
import { copyText } from "@/lib/session/clipboard";
import { useViewState, useBackgroundGuard } from "@/lib/session/workspace/viewState";
import { NodeRuntimeSection } from "./NodeRuntimeSection";
import { PluginSecuritySection } from "./PluginSecuritySection";
import { RunnerRecoverySection } from "../recovery/components/RunnerRecoverySection";
import { PluginSettingsSectionView, type PluginSourceServices } from "./PluginSettingsSectionView";
import { changePluginSources } from "../data/sourceMutations";
export const mainPluginSourceServices: PluginSourceServices = {
  useData() {
    const { config, configError, configLoading, ready } = useMarketplace();
    return { sources: config.sources, configError, configLoading, ready };
  },
  readSources: () => useMarketplace.getState().config.sources,
  load: (refresh) => useMarketplace.getState().load(refresh),
  change: async (command) => {
    const owner = useMarketplace.getState();
    if (!owner.ready || owner.configLoading) throw new Error("market.busy");
    await owner.saveSources(changePluginSources(owner.config.sources, command));
  },
  test: (url) => api.pluginSourceTest(url),
  confirm: (options) => useDialogs.getState().confirm(options),
  notify: toast,
  copyError: copyText,
  useViewState,
  useBusyGuard: useBackgroundGuard,
  renderSecurity: () => <PluginSecuritySection />,
  renderRecovery: () => <RunnerRecoverySection />,
  renderRuntime: () => <NodeRuntimeSection />,
};
export function PluginSettingsSection() {
  return <PluginSettingsSectionView services={mainPluginSourceServices} />;
}
