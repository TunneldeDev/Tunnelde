import type { DurableTransfer } from "@/lib/api/transfers";

/** A clipboard snapshot or a plugin lease lasts for just one worker. */
export function transferRequiresLiveSource(
  item: Pick<DurableTransfer, "pluginId" | "clipboardUpload">,
): boolean {
  return Boolean(item.pluginId || item.clipboardUpload);
}

/** These outcomes need file review, rather than another copy or removal attempt. */
export function transferNeedsReview(error: string | null | undefined): boolean {
  return [
    "sftp.moveRecoverySourcePresent",
    "sftp.moveRecoveryUnverified",
    "sftp.moveSourceRetained",
    "sftp.directoryMoveSourceChanged",
    "sftp.namedStreamsMoveUnavailable",
    "sftp.backupPreserved",
    "sftp.transferArtifactUnrecognized",
  ].includes(error ?? "");
}
