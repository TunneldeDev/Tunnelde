import type { WindowModelAppearance } from "@/app/windows/panelReadModels";
import type { Host } from "@/lib/api/types";
import type { HostPanelTarget } from "../panel/protocol";
export interface HostDetailModel extends WindowModelAppearance {
  detail: {
    host: Host | null;
    target: HostPanelTarget | null;
    groupName?: string;
    returnForEdit?: boolean;
    allowMove: boolean;
  };
}
