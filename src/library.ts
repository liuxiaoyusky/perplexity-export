import { Page } from "playwright";
import { Conversation, DoneFile } from "./types";

const LIBRARY_URL = "https://www.perplexity.ai/library";
const SCROLL_DELAY = 2000;

/**
 * Navigate to library and get all conversations
 */
export async function getConversations(
  page: Page,
  doneFile: DoneFile,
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

  // Scroll to load all conversations (or until we hit already processed ones)
  await scrollToLoadAll(page, doneFile, debug);

  // Extract all conversation links
  const conversations = await page.evaluate(() => {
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

  // Filter out already processed and reverse (oldest first)
  const newConversations = conversations
    .filter((conv: { title: string; url: string }) => !doneFile.processedUrls.includes(conv.url))
    .reverse();

  console.log(`Found ${newConversations.length} new conversations to process`);
  return newConversations;
}

/**
 * Scroll the library page to load all conversations
 */
async function scrollToLoadAll(
  page: Page,
  doneFile: DoneFile,
  debug: boolean
): Promise<void> {
  let previousHeight = 0;
  let currentHeight = await getScrollHeight(page);
  let scrollCount = 0;

  while (previousHeight !== currentHeight) {
    scrollCount++;
    if (debug) console.log(`[DEBUG] Scroll #${scrollCount}, height: ${currentHeight}`);

    // Check if we've hit any already processed URLs
    const foundProcessed = await page.evaluate((processedUrls: string[]) => {
      const links = Array.from(
        document.querySelectorAll('a[href^="/search/"]')
      ) as HTMLAnchorElement[];
      return links.some((link) => processedUrls.includes(link.href));
    }, doneFile.processedUrls);

    if (foundProcessed) {
      console.log("Found already processed conversation, stopping scroll");
      break;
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
