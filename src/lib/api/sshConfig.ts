import type { Host } from "./types";
import type {
  SshConfigEntry as SharedEntry,
  SshConfigIssue,
} from "../extensions/contracts/hosts/sshConfig";
export type { SshConfigIssue };
export interface SshConfigEntry extends SharedEntry {
  identities?: { paths: string[]; identitiesOnly: boolean };
}

export interface SshConfigPreview {
  path: string;
  found: boolean;
  revision: string;
  entries: SshConfigEntry[];
  issues: SshConfigIssue[];
}

export interface SshConfigImportResult {
  imported: Host[];
  skipped: number;
}
