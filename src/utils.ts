import * as fs from "fs";
import * as path from "path";
import { DoneFile } from "./types";

/**
 * Load the done file (tracks which conversations have been exported)
 */
export async function loadDoneFile(filePath: string): Promise<DoneFile> {
  try {
    const content = await fs.promises.readFile(filePath, "utf-8");
    return JSON.parse(content) as DoneFile;
  } catch (error) {
    // File doesn't exist or is invalid, return empty
    return { processedUrls: [] };
  }
}

/**
 * Save the done file
 */
export async function saveDoneFile(doneFile: DoneFile, filePath: string): Promise<void> {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    await fs.promises.mkdir(dir, { recursive: true });
  }
  await fs.promises.writeFile(filePath, JSON.stringify(doneFile, null, 2));
}

/**
 * Ensure a directory exists
 */
export async function ensureDir(dirPath: string): Promise<void> {
  if (!fs.existsSync(dirPath)) {
    await fs.promises.mkdir(dirPath, { recursive: true });
  }
}

/**
 * Save JSON data to file
 */
export async function saveJson(filePath: string, data: unknown): Promise<void> {
  await fs.promises.writeFile(filePath, JSON.stringify(data, null, 2));
}

/**
 * Save text to file
 */
export async function saveText(filePath: string, text: string): Promise<void> {
  await fs.promises.writeFile(filePath, text);
}
