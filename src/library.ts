import { Page } from "playwright";
import { Conversation, DoneFile } from "./types";
import { extractSlugFromUrl } from "./utils";

const LIBRARY_URL = "https://www.perplexity.ai/library";
const SCROLL_DELAY = 2000;

/**
 * Navigate to library and get all conversations
 * Returns both new conversations and ones that need updates
 */
export async function getConversations(
  page: Page,
  doneFile: DoneFile,
  checkUpdates: boolean,
  debug: boolean
): Promise<Conversation[]> {
  console.log("Navigating to library...");
  
  // 等待页面稳定后再导航
  await page.waitForTimeout(1000);
  
  await page.goto(LIBRARY_URL, { waitUntil: "networkidle", timeout: 60000 });

  // 额外等待确保 JS 渲染完成
  await page.waitForTimeout(3000);

  // Wait for conversation items to load
  if (debug) console.log("[DEBUG] Waiting for conversation items...");
  
  try {
    await page.waitForSelector('a[href^="/search/"]', { timeout: 30000 });
    console.log("Found conversation items");
  } catch (error) {
    // 可能没有任何对话，或者选择器变了
    console.log("No conversation items found (library may be empty)");
    return [];
  }

  // Scroll to load all conversations
  // If checking updates, we need to scroll through all to find updates
  // Otherwise, stop at first processed conversation
  await scrollToLoadAll(page, doneFile, checkUpdates, debug);

  // Extract all conversation links
  const allConversations = await page.evaluate(() => {
    const links = Array.from(
      document.querySelectorAll('a[href^="/search/"]')
    ) as HTMLAnchorElement[];

    const seen = new Set<string>();
    return links
      .filter((link) => {
        const url = link.href;
        if (seen.has(url) || !url.includes("/search/")) return false;
        seen.add(url);
        return true;
      })
      .map((link) => ({
        title: link.textContent?.trim() || "Untitled",
        url: link.href,
      }));
  });

  // Categorize conversations
  const result: Conversation[] = [];
  
  for (const conv of allConversations) {
    const slug = extractSlugFromUrl(conv.url);
    if (!slug) continue;
    
    const existingMeta = doneFile.conversations[slug];
    
    if (!existingMeta) {
      // New conversation
      result.push({
        title: conv.title,
        url: conv.url,
        isUpdate: false,
      });
    } else if (checkUpdates) {
      // Existing conversation - mark for update check
      // We'll determine if it actually has updates when we fetch it
      result.push({
        title: conv.title,
        url: conv.url,
        isUpdate: true,
        previousEntriesCount: existingMeta.entriesCount,
      });
    }
  }

  // Reverse to process oldest first (for new conversations)
  // But keep updates in original order (newest first for faster detection)
  const newConvs = result.filter(c => !c.isUpdate).reverse();
  const updateConvs = result.filter(c => c.isUpdate);
  
  const finalResult = [...newConvs, ...updateConvs];
  
  const newCount = newConvs.length;
  const updateCount = updateConvs.length;
  console.log(`Found ${newCount} new conversations${checkUpdates ? `, ${updateCount} to check for updates` : ""}`);
  
  return finalResult;
}

/**
 * Scroll the library page to load all conversations
 * @param checkUpdates If true, scroll through all conversations (for update checking)
 */
async function scrollToLoadAll(
  page: Page,
  doneFile: DoneFile,
  checkUpdates: boolean,
  debug: boolean
): Promise<void> {
  let previousHeight = 0;
  let currentHeight = await getScrollHeight(page);
  let scrollCount = 0;

  // Get list of known URLs for early stopping
  const knownUrls = Object.values(doneFile.conversations).map(c => c.url);

  while (previousHeight !== currentHeight) {
    scrollCount++;
    if (debug) console.log(`[DEBUG] Scroll #${scrollCount}, height: ${currentHeight}`);

    // If not checking updates, stop when we hit a known conversation
    if (!checkUpdates && knownUrls.length > 0) {
      const foundProcessed = await page.evaluate((urls: string[]) => {
        const links = Array.from(
          document.querySelectorAll('a[href^="/search/"]')
        ) as HTMLAnchorElement[];
        return links.some((link) => urls.includes(link.href));
      }, knownUrls);

      if (foundProcessed) {
        console.log("Found already processed conversation, stopping scroll");
        break;
      }
    }

    // Scroll to bottom
    await page.evaluate(() => {
      // Try multiple possible scroll containers
      const containers = [
        document.querySelector("div.scrollable-container"),
        document.querySelector('[class*="scrollable"]'),
        document.documentElement,
      ];
      
      for (const container of containers) {
        if (container) {
          container.scrollTo(0, container.scrollHeight);
          break;
        }
      }
    });

    await page.waitForTimeout(SCROLL_DELAY);

    previousHeight = currentHeight;
    currentHeight = await getScrollHeight(page);
  }

  if (debug) console.log(`[DEBUG] Finished scrolling after ${scrollCount} scrolls`);
}

async function getScrollHeight(page: Page): Promise<number> {
  return page.evaluate(() => {
    const containers = [
      document.querySelector("div.scrollable-container"),
      document.querySelector('[class*="scrollable"]'),
      document.documentElement,
    ];
    
    for (const container of containers) {
      if (container) {
        return container.scrollHeight;
      }
    }
    return 0;
  });
}
