import { Page, Response } from "playwright";
import { ConversationResponse, Conversation } from "./types";

const API_TIMEOUT = 30_000; // 30 seconds to wait for API response

export interface ThreadData {
  id: string;
  conversation: ConversationResponse;
}

/**
 * Load a conversation by navigating to its page and intercepting the API response
 */
export async function loadConversation(
  page: Page,
  url: string,
  debug: boolean
): Promise<ThreadData> {
  if (debug) console.log(`[DEBUG] Loading conversation from ${url}`);

  // Create a promise that resolves when we capture the thread API response
  const apiPromise = new Promise<ThreadData>((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error(`Timeout waiting for conversation API response after ${API_TIMEOUT}ms`));
    }, API_TIMEOUT);

    const responseHandler = async (response: Response) => {
      const responseUrl = response.url();
      
      // Look for the thread API endpoint
      // Pattern: /rest/thread/{thread_id}?...
      if (
        response.request().method() === "GET" &&
        responseUrl.includes("/rest/thread/") &&
        !responseUrl.includes("list_recent")
      ) {
        try {
          // Extract thread ID from URL
          const match = responseUrl.match(/\/rest\/thread\/([^?]+)/);
          if (!match) return;
          
          const threadId = match[1];
          if (debug) console.log(`[DEBUG] Captured API response for thread: ${threadId}`);

          const data = await response.json() as ConversationResponse;
          
          clearTimeout(timeout);
          page.off("response", responseHandler);
          
          resolve({
            id: threadId,
            conversation: data,
          });
        } catch (error) {
          if (debug) console.log(`[DEBUG] Error parsing response: ${error}`);
        }
      }
    };

    page.on("response", responseHandler);
  });

  // Navigate to the conversation page
  await page.goto(url, { waitUntil: "domcontentloaded" });

  // Wait for the API response
  const threadData = await apiPromise;
  
  if (debug) {
    console.log(`[DEBUG] Got conversation with ${threadData.conversation.entries?.length || 0} entries`);
  }

  return threadData;
}

/**
 * Process multiple conversations with progress tracking
 * @param conversations List of conversations (may include isUpdate flag)
 * @param onProgress Progress callback
 * @param onComplete Completion callback (receives ThreadData and original Conversation for update info)
 */
export async function processConversations(
  page: Page,
  conversations: Conversation[],
  onProgress: (current: number, total: number, title: string) => void,
  onComplete: (data: ThreadData, originalConv: Conversation) => Promise<void>,
  debug: boolean
): Promise<{ success: number; failed: number }> {
  let success = 0;
  let failed = 0;

  for (let i = 0; i < conversations.length; i++) {
    const conv = conversations[i];
    onProgress(i + 1, conversations.length, conv.title);

    try {
      const threadData = await loadConversation(page, conv.url, debug);
      
      // For update checks: skip if no new entries
      if (conv.isUpdate && conv.previousEntriesCount) {
        const currentCount = threadData.conversation.entries?.length || 0;
        if (currentCount <= conv.previousEntriesCount) {
          if (debug) console.log(`[DEBUG] No new entries for ${conv.title}`);
          continue;  // Skip, no updates
        }
        if (debug) {
          console.log(`[DEBUG] Found ${currentCount - conv.previousEntriesCount} new entries`);
        }
      }
      
      await onComplete(threadData, conv);
      success++;
      
      // Small delay between requests to be nice to the server
      await page.waitForTimeout(1500);
    } catch (error) {
      console.error(`❌ Failed to process: ${conv.title}`);
      if (debug) console.error(`[DEBUG] Error: ${error}`);
      failed++;
    }
  }

  return { success, failed };
}
