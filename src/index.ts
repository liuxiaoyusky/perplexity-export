#!/usr/bin/env node

import { Command } from "commander";
import * as path from "path";
import { CDPBrowserManager, CDPConfig } from "./cdp-browser";
import { ensureLoggedIn } from "./auth";
import { getConversations } from "./library";
import { processConversations, ThreadData } from "./conversation";
import { renderConversation } from "./render";
import { loadDoneFile, saveDoneFile, ensureDir, saveJson, saveText } from "./utils";
import { DoneFile } from "./types";

const program = new Command();

program
  .name("perplexity-export")
  .description("Export Perplexity conversations using CDP (Chrome DevTools Protocol)")
  .version("1.0.0")
  .requiredOption("-e, --email <email>", "Perplexity account email")
  .option("-o, --output <directory>", "Output directory for conversations", "./conversations")
  .option("-d, --done-file <file>", "Done file location (tracks processed URLs)", "./done.json")
  .option("-s, --session <file>", "Session file location", "./session.json")
  .option("-u, --user-data <directory>", "Browser user data directory (for login persistence)", "./browser_data")
  .option("-b, --browser <path>", "Custom browser path")
  .option("-p, --port <port>", "CDP debug port", "9222")
  .option("--debug", "Enable debug logging", false)
  .option("--headless", "Run in headless mode (not recommended)", false)
  .option("--keep-browser", "Keep browser running after export", false)
  .parse();

const options = program.opts();

async function main(): Promise<void> {
  const outputDir = path.resolve(options.output);
  const doneFilePath = path.resolve(options.doneFile);
  const sessionPath = path.resolve(options.session);
  const userDataDir = path.resolve(options.userData);
  const debug = options.debug;

  console.log("🚀 Perplexity Export (CDP Mode)");
  console.log(`   Output: ${outputDir}`);
  console.log(`   User Data: ${userDataDir}`);
  console.log(`   Session: ${sessionPath}`);
  if (debug) console.log("   Debug mode: ON");
  console.log("");

  // Ensure output directory exists
  await ensureDir(outputDir);

  // Load progress tracking
  const doneFile: DoneFile = await loadDoneFile(doneFilePath);
  console.log(`📋 ${doneFile.processedUrls.length} conversations already exported`);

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

    // Get list of conversations
    const conversations = await getConversations(page, doneFile, debug);

    if (conversations.length === 0) {
      console.log("\n✨ All conversations already exported!");
      return;
    }

    console.log(`\n📥 Exporting ${conversations.length} conversations...\n`);

    // Process each conversation
    const { success, failed } = await processConversations(
      page,
      conversations,
      // Progress callback
      (current, total, title) => {
        const truncatedTitle = title.length > 50 ? title.slice(0, 47) + "..." : title;
        console.log(`[${current}/${total}] ${truncatedTitle}`);
      },
      // Completion callback
      async (threadData: ThreadData) => {
        // Save JSON
        const jsonPath = path.join(outputDir, `${threadData.id}.json`);
        await saveJson(jsonPath, threadData.conversation);

        // Save Markdown
        const markdown = renderConversation(threadData.conversation);
        const mdPath = path.join(outputDir, `${threadData.id}.md`);
        await saveText(mdPath, markdown);

        // Track progress
        const url = `https://www.perplexity.ai/search/${threadData.conversation.entries[0]?.thread_url_slug || threadData.id}`;
        doneFile.processedUrls.push(url);
        await saveDoneFile(doneFile, doneFilePath);
      },
      debug
    );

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
