export * from "./conversation";

export interface Conversation {
  title: string;
  url: string;
}

export interface DoneFile {
  processedUrls: string[];
}

export interface ExportOptions {
  outputDir: string;
  doneFilePath: string;
  email: string;
  sessionPath: string;
  debug: boolean;
}
