import * as fs from "fs";
import * as path from "path";
import { DoneFile, ConversationMeta } from "./types";

/**
 * Load the done file (tracks which conversations have been exported)
 * Handles migration from old format to new format
 */
export async function loadDoneFile(filePath: string): Promise<DoneFile> {
  try {
    const content = await fs.promises.readFile(filePath, "utf-8");
    const data = JSON.parse(content);
    
    // Check if it's the old format (only has processedUrls array)
    if (data.processedUrls && !data.conversations) {
      console.log("[Utils] Migrating done.json to new format...");
      // Migrate: create conversations object from URLs
      const conversations: Record<string, ConversationMeta> = {};
      for (const url of data.processedUrls) {
        const slug = extractSlugFromUrl(url);
        if (slug) {
          conversations[slug] = {
            url,
            title: "",  // Will be updated on next sync
            entriesCount: 0,  // Unknown, will be updated
            lastSyncTime: Date.now(),
            createdAt: "",
            filePath: "",
          };
        }
      }
      return { conversations, lastFullCheckTime: Date.now() };
    }
    
    return data as DoneFile;
  } catch (error) {
    // File doesn't exist or is invalid, return empty
    return { conversations: {} };
  }
}

/**
 * Extract thread slug from URL
 */
export function extractSlugFromUrl(url: string): string | null {
  const match = url.match(/\/search\/([^?]+)/);
  return match ? match[1] : null;
}

/**
 * Sanitize filename - remove invalid characters
 */
export function sanitizeFilename(name: string, maxLength: number = 50): string {
  return name
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "")  // Remove invalid chars
    .replace(/\s+/g, " ")  // Normalize spaces
    .trim()
    .slice(0, maxLength);
}

/**
 * Generate filename from title and creation date
 * Format: {title}_{YYYYMMDD}.md
 */
export function generateFilename(title: string, createdAt: string): string {
  const sanitizedTitle = sanitizeFilename(title);
  const date = new Date(createdAt);
  const dateStr = date.toISOString().slice(0, 10).replace(/-/g, "");  // YYYYMMDD
  return `${sanitizedTitle}_${dateStr}`;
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
