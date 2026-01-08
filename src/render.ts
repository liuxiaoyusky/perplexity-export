// Markdown rendering logic
// Migrated from perplexport project (MIT License)

import {
  ConversationResponse,
  ConversationEntry,
  ImageModeBlock,
  SourcesModeBlock,
  VideoModeBlock,
} from "./types/conversation";

/**
 * Render a full conversation to Markdown
 */
export function renderConversation(conversation: ConversationResponse): string {
  const { entries } = conversation;

  if (!entries || entries.length === 0) {
    return "";
  }

  const items: string[] = [
    `---
Perplexity URL: https://www.perplexity.ai/search/${entries[0].thread_url_slug}
Last updated: ${entries[entries.length - 1].updated_datetime}
---`,
  ];

  entries.forEach((entry, entryIndex) => {
    items.push(renderEntry(entry, entryIndex, entryIndex > 0));
  });

  return items.join("\n\n");
}

/**
 * Render only new entries (for appending to existing Markdown)
 * @param entries The new entries to render
 * @param startIndex The starting entry index (for correct reference numbering)
 */
export function renderNewEntries(entries: ConversationEntry[], startIndex: number): string {
  if (!entries || entries.length === 0) {
    return "";
  }

  const items: string[] = [
    "\n\n<!-- New entries appended -->"
  ];

  entries.forEach((entry, i) => {
    const entryIndex = startIndex + i;
    items.push(renderEntry(entry, entryIndex, true));
  });

  return items.join("\n\n");
}

/**
 * Render a single conversation entry
 */
function renderEntry(entry: ConversationEntry, entryIndex: number, includeSeparator: boolean): string {
  const items: string[] = [];

  if (includeSeparator) {
    items.push("* * *");
  }

  const queryLines = entry.query_str.split("\n");

  // Important for proper folding in markdown editors
  items.push(`# ${queryLines[0]}`);

  // Convenient to read in a callout (Obsidian style)
  items.push(`>[!important] ${entry.query_str.split("\n").join("\n> ")}`);

  const answerBlock = entry.blocks.find(
    (block) => block.intended_usage === "ask_text"
  )?.markdown_block;

  const sourcesBlock = entry.blocks.find(
    (block) => block.intended_usage === "sources_answer_mode"
  )?.sources_mode_block;

  const imagesBlock = entry.blocks.find(
    (block) => block.intended_usage === "image_answer_mode"
  )?.image_mode_block;

  const videoBlock = entry.blocks.find(
    (block) => block.intended_usage === "video_answer_mode"
  )?.video_mode_block;

  if (imagesBlock) {
    items.push(renderImages(imagesBlock));
  }

  if (videoBlock) {
    items.push(renderVideo(videoBlock));
  }

  if (answerBlock) {
    items.push(cleanupAnswer(answerBlock.answer, entryIndex));
  }

  if (sourcesBlock) {
    items.push(renderSources(sourcesBlock, entryIndex));
  }

  return items.join("\n\n");
}

function cleanupAnswer(answer: string, entryIndex: number): string {
  return (
    answer
      // Remove weird pplx: links in headers (used for follow-ups)
      .replace(/\[(.*?)\]\(pplx:\/\/.*?\)/g, "$1")
      // Replace internal numbered refs with Obsidian block references
      .replace(/\[(\d+)\]/g, (_, num) => ` [[#^${entryIndex + 1}-${num}]] `)
  );
}

function renderSources(sources: SourcesModeBlock, entryIndex: number): string {
  let sourcesText = `## ${sources.rows.length} Sources\n\n`;
  
  sources.rows.forEach((row) => {
    if (row.web_result.url.startsWith("http")) {
      sourcesText += `- [${row.web_result.name}](${row.web_result.url}) ${hostLabel(row.web_result.url)}`;
    } else {
      sourcesText += `- ${row.web_result.name} (${row.web_result.url})`;
    }
    
    if (row.web_result.snippet) {
      sourcesText += `\n    ${row.web_result.snippet}`;
    }

    if (row.citation) {
      sourcesText += ` ^${entryIndex + 1}-${row.citation}`;
    }
    sourcesText += "\n";
  });

  return sourcesText;
}

function renderImages(images: ImageModeBlock): string {
  const imagesLine = images.media_items
    .map((item) => {
      const scale = 100 / item.image_height;
      return `[![${item.name}|${(item.image_width * scale).toFixed(0)}x100](${item.image})](${item.url})`;
    })
    .join(" ");

  return `${imagesLine}\n`;
}

function renderVideo(video: VideoModeBlock): string {
  let videosText = "";

  video.media_items.forEach((item) => {
    videosText += `- 📺 [${item.name}](${item.url}) ${hostLabel(item.url)}\n`;
  });

  return videosText;
}

function hostLabel(url: string): string {
  try {
    return `(${new URL(url).hostname.replace("www.", "")})`;
  } catch {
    return "";
  }
}
