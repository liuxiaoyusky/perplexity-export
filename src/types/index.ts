export * from "./conversation";

export interface Conversation {
  title: string;
  url: string;
  isUpdate?: boolean;  // true if this is an update to existing conversation
  previousEntriesCount?: number;  // for calculating which entries are new
}

/**
 * Metadata for a processed conversation
 */
export interface ConversationMeta {
  url: string;
  title: string;
  entriesCount: number;
  lastSyncTime: number;  // Unix timestamp (ms)
  createdAt: string;     // ISO date string from first entry
  filePath: string;      // Markdown file name (without path)
}

/**
 * New DoneFile structure with conversation metadata
 */
export interface DoneFile {
  // Legacy support
  processedUrls?: string[];
  // New structure
  conversations: Record<string, ConversationMeta>;  // key = thread slug
  lastFullCheckTime?: number;  // Unix timestamp of last full update check
}

export interface ExportOptions {
  outputDir: string;
  jsonDir: string;       // Separate dir for JSON files
  doneFilePath: string;
  email: string;
  sessionPath: string;
  checkUpdates: number;  // -1=never, 0=always, >0=days since last sync
  debug: boolean;
}
