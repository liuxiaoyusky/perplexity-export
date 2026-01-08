#!/usr/bin/env node

import { Command } from "commander";
import * as path from "path";
import * as fs from "fs";
import { CDPBrowserManager, CDPConfig } from "./cdp-browser";
import { ensureLoggedIn } from "./auth";
import { getConversations } from "./library";
import { processConversations, ThreadData } from "./conversation";
import { renderConversation, renderNewEntries } from "./render";
import { loadDoneFile, saveDoneFile, ensureDir, saveJson, saveText, generateFilename, extractSlugFromUrl } from "./utils";
import { DoneFile, ConversationMeta } from "./types";

// Load .env file if exists
function loadEnv(): void {
  const envPath = path.resolve(".env");
  if (fs.existsSync(envPath)) {
    const content = fs.readFileSync(envPath, "utf-8");
    for (const line of content.split("\n")) {
      const trimmed = line.trim();
      if (trimmed && !trimmed.startsWith("#")) {
        const [key, ...valueParts] = trimmed.split("=");
        const value = valueParts.join("=");
        if (key && value && !process.env[key]) {
          process.env[key] = value;
        }
      }
    }
  }
}

loadEnv();

const program = new Command();

program
  .name("perplexity-export")
  .description("Export Perplexity conversations using CDP (Chrome DevTools Protocol)")
  .version("1.0.0")
  .option("-e, --email <email>", "Perplexity account email", process.env.PERPLEXITY_EMAIL)
  .option("-o, --output <directory>", "Output directory for Markdown files", process.env.OUTPUT_DIR || "./conversations")
  .option("-j, --json-dir <directory>", "Output directory for JSON files", process.env.JSON_DIR || "./json_cache")
  .option("-d, --done-file <file>", "Done file location (tracks processed URLs)", "./done.json")
  .option("-s, --session <file>", "Session file location", "./session.json")
  .option("-u, --user-data <directory>", "Browser user data directory (for login persistence)", "./browser_data")
  .option("-b, --browser <path>", "Custom browser path")
  .option("-p, --port <port>", "CDP debug port", "9222")
  .option("-c, --check-updates <days>", "Check for updates: -1=never, 0=always, >0=days since last check", process.env.CHECK_UPDATES || "-1")
  .option("--debug", "Enable debug logging", process.env.DEBUG === "true")
  .option("--headless", "Run in headless mode (not recommended)", false)
  .option("--keep-browser", "Keep browser running after export", process.env.KEEP_BROWSER === "true")
  .parse();

const options = program.opts();

// Validate required email
if (!options.email) {
  console.error("❌ Error: Email is required. Use -e option or set PERPLEXITY_EMAIL in .env file");
  process.exit(1);
}

async function main(): Promise<void> {
  const outputDir = path.resolve(options.output);
  const jsonDir = path.resolve(options.jsonDir);
  const doneFilePath = path.resolve(options.doneFile);
  const sessionPath = path.resolve(options.session);
  const userDataDir = path.resolve(options.userData);
  const checkUpdates = parseInt(options.checkUpdates);
  const debug = options.debug;

  console.log("🚀 Perplexity Export (CDP Mode)");
  console.log(`   Markdown Output: ${outputDir}`);
  console.log(`   JSON Output: ${jsonDir}`);
  console.log(`   User Data: ${userDataDir}`);
  console.log(`   Check Updates: ${checkUpdates === -1 ? "never" : checkUpdates === 0 ? "always" : `${checkUpdates} days`}`);
  if (debug) console.log("   Debug mode: ON");
  console.log("");

  // Ensure output directories exist
  await ensureDir(outputDir);
  await ensureDir(jsonDir);

  // Load progress tracking
  const doneFile: DoneFile = await loadDoneFile(doneFilePath);
  const existingCount = Object.keys(doneFile.conversations).length;
  console.log(`📋 ${existingCount} conversations already exported`);

  // Determine if we should check for updates
  const shouldCheckUpdates = checkUpdates === 0 || (
    checkUpdates > 0 && 
    (!doneFile.lastFullCheckTime || 
     Date.now() - doneFile.lastFullCheckTime > checkUpdates * 24 * 60 * 60 * 1000)
  );
  
  if (shouldCheckUpdates && checkUpdates !== -1) {
    console.log("🔄 Will check existing conversations for updates");
  }

  // CDP configuration
  const cdpConfig: Partial<CDPConfig> = {
    cdpDebugPort: parseInt(options.port),
    customBrowserPath: options.browser || "",
    saveLoginState: true,
    userDataDir: userDataDir,
    browserLaunchTimeout: 30,
    autoCloseBrowser: !options.keepBrowser,
    headless: options.headless,
    debug: debug,
  };

  // Create CDP manager
  const cdpManager = new CDPBrowserManager(cdpConfig);

  try {
    // Launch browser via CDP
    console.log("\n🌐 Launching browser via CDP...");
    const { context, page } = await cdpManager.launchAndConnect();

    // Ensure we're logged in
    const loggedIn = await ensureLoggedIn(page, context, {
      email: options.email,
      sessionPath,
      debug,
    }, true); // Always check login for CDP mode

    if (!loggedIn) {
      console.error("❌ Failed to login, exiting");
      return;
    }

    // Save session after successful login
    await cdpManager.saveSession(sessionPath);

    // Get list of conversations (including ones that need updates)
    const conversations = await getConversations(page, doneFile, shouldCheckUpdates, debug);

    if (conversations.length === 0) {
      console.log("\n✨ All conversations already exported!");
      return;
    }

    const newCount = conversations.filter(c => !c.isUpdate).length;
    const updateCount = conversations.filter(c => c.isUpdate).length;
    console.log(`\n📥 Processing ${conversations.length} conversations (${newCount} new, ${updateCount} updates)...\n`);

    // Process each conversation
    const { success, failed } = await processConversations(
      page,
      conversations,
      // Progress callback
      (current, total, title) => {
        const conv = conversations[current - 1];
        const prefix = conv.isUpdate ? "🔄" : "📄";
        const truncatedTitle = title.length > 50 ? title.slice(0, 47) + "..." : title;
        console.log(`${prefix} [${current}/${total}] ${truncatedTitle}`);
      },
      // Completion callback
      async (threadData: ThreadData, originalConv) => {
        const entries = threadData.conversation.entries;
        if (!entries || entries.length === 0) return;

        const firstEntry = entries[0];
        const lastEntry = entries[entries.length - 1];
        const slug = firstEntry.thread_url_slug || threadData.id;
        const title = firstEntry.thread_title || firstEntry.query_str.slice(0, 50);
        const createdAt = firstEntry.updated_datetime;
        
        // Generate filename (only once, on first export)
        let filePath: string;
        const existingMeta = doneFile.conversations[slug];
        
        if (existingMeta && existingMeta.filePath) {
          filePath = existingMeta.filePath;
        } else {
          filePath = generateFilename(title, createdAt);
        }

        // Save JSON (always overwrite with latest)
        const jsonPath = path.join(jsonDir, `${filePath}.json`);
        await saveJson(jsonPath, threadData.conversation);

        // Handle Markdown
        const mdPath = path.join(outputDir, `${filePath}.md`);
        
        if (originalConv.isUpdate && originalConv.previousEntriesCount) {
          // Append new entries to existing Markdown
          const newEntries = entries.slice(originalConv.previousEntriesCount);
          if (newEntries.length > 0) {
            const appendContent = renderNewEntries(newEntries, originalConv.previousEntriesCount);
            await fs.promises.appendFile(mdPath, appendContent);
            if (debug) console.log(`[DEBUG] Appended ${newEntries.length} new entries to ${filePath}.md`);
          }
        } else {
          // New conversation - generate full Markdown
          const markdown = renderConversation(threadData.conversation);
          await saveText(mdPath, markdown);
        }

        // Update tracking
        const meta: ConversationMeta = {
          url: `https://www.perplexity.ai/search/${slug}`,
          title,
          entriesCount: entries.length,
          lastSyncTime: Date.now(),
          createdAt,
          filePath,
        };
        doneFile.conversations[slug] = meta;
        await saveDoneFile(doneFile, doneFilePath);
      },
      debug
    );

    // Update last full check time
    if (shouldCheckUpdates) {
      doneFile.lastFullCheckTime = Date.now();
      await saveDoneFile(doneFile, doneFilePath);
    }

    console.log("\n========================================");
    console.log(`✅ Exported: ${success}`);
    if (failed > 0) {
      console.log(`❌ Failed: ${failed}`);
    }
    console.log("========================================");

  } finally {
    // Cleanup
    await cdpManager.cleanup();
    console.log("\n👋 Done!");
  }
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
