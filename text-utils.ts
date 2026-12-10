import type { CaptureMode } from "./client.js";

export const MEMORY_TRIGGERS = [
  /remember|preference|prefer|important|decision|decided|always|never/i,
  /记住|偏好|喜欢|喜爱|崇拜|讨厌|害怕|重要|决定|总是|永远|优先|习惯|爱好|擅长|最爱|不喜欢/i,
  /[\w.-]+@[\w.-]+\.\w+/,
  /\+\d{10,}/,
  /(?:我|my)\s*(?:是|叫|名字|name|住在|live|来自|from|生日|birthday|电话|phone|邮箱|email)/i,
  /(?:我|i)\s*(?:喜欢|崇拜|讨厌|害怕|擅长|不会|爱|恨|想要|需要|希望|觉得|认为|相信)/i,
  /(?:favorite|favourite|love|hate|enjoy|dislike|admire|idol|fan of)/i,
];

const CJK_CHAR_REGEX = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]/;
const RELEVANT_MEMORIES_BLOCK_RE = /<relevant-memories>[\s\S]*?<\/relevant-memories>/gi;
const OPENVIKING_CONTEXT_BLOCK_RE = /<openviking-context\b[^>]*>[\s\S]*?<\/openviking-context>/gi;
const GRAPHITI_CONTEXT_BLOCK_RE = /<graphiti-context\b[^>]*>[\s\S]*?<\/graphiti-context>/gi;
const CONVERSATION_METADATA_BLOCK_RE =
  /(?:^|\n)\s*(?:Conversation info|Conversation metadata|会话信息|对话信息)\s*(?:\([^)]+\))?\s*:\s*```[\s\S]*?```/gi;
/** Strips "Sender (untrusted metadata): ```json ... ```" so capture sends clean text to OpenViking extract. */
const SENDER_METADATA_BLOCK_RE = /Sender\s*\([^)]*\)\s*:\s*```[\s\S]*?```/gi;
/**
 * Context the gateway injects for the model, recognised by its provenance marker: OpenClaw stamps
 * every injected context header with `⟦openclaw:ctx⟧` and keys its own strippers on it, whatever the
 * label (src/auto-reply/reply/inbound-context-marker.ts; the copy must stay equal, a drifted one
 * silently stops stripping). A steered message carries such a block -- its number, the sender's
 * name and handle -- in the text captured here; the label rules above know only the older labels.
 */
const MARKED_CONTEXT_BLOCK_RE = /^[^\n]*⟦openclaw:ctx⟧[ \t]*\n[ \t]*```json[ \t]*\n[\s\S]*?\n[ \t]*```[ \t]*$/gm;
/**
 * Prompt lines the gateway adds around a picture for the model: where the file lies, and how to send
 * a picture back (src/auto-reply/reply/reply-media-hint.ts, kept equal). The picture's memory is its
 * description and the words the person wrote with it, which stay; a path or a tool instruction stored
 * as the person's words only feeds extraction false facts.
 */
const MEDIA_NOTE_LINE_RE = /^\[media attached(?: \d+\/\d+)?: [^\n]*\][ \t]*$/gm;
const REPLY_MEDIA_HINT_LINE_RE =
  /^To send an image back, use the message tool with structured media fields such as media, mediaUrl, path, or filePath\. Keep caption in the text body\.[ \t]*$/gm;
const FENCED_JSON_BLOCK_RE = /```json\s*([\s\S]*?)```/gi;
const METADATA_JSON_KEY_RE =
  /"(session|sessionid|sessionkey|conversationid|channel|sender|userid|agentid|timestamp|timezone)"\s*:/gi;
const LEADING_TIMESTAMP_PREFIX_RE = /^\s*(?!\[\[)\[(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*\s+)?(?:\d{4}[-/]\d{2}[-/]\d{2}|\d{2}[-/]\d{2}[-/]\d{2,4})(?:[T\s]\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{1,2}(?::\d{2})?)?(?:\s*[A-Z]{1,5}(?:[+-]\d{1,2})?)?)?\s*\]\s*/i;
const COMPACTED_SYSTEM_MSG_RE = /^System:\s*\[.*?\]\s*Compacted\s*(.+)$/i;
const COMMAND_TEXT_RE = /^\/[a-z0-9_-]{1,64}\b/i;
// The host's inline reply directives (src/utils/directive-tags.ts of OpenClaw): they
// steer delivery, not meaning, and have no place in memory.
const REPLY_DIRECTIVE_TAG_RE = /\[\[\s*(?:reply_to_current|reply_to\s*:\s*[^\]\n]+|audio_as_voice)\s*\]\]/gi;
const NON_CONTENT_TEXT_RE = /^[\p{P}\p{S}\s]+$/u;
const SUBAGENT_CONTEXT_RE = /^\s*\[Subagent Context\]/i;
const MEMORY_INTENT_RE = /记住|记下|remember|save|store|偏好|preference|规则|rule|事实|fact/i;
const QUESTION_CUE_RE =
  /[?？]|\b(?:what|when|where|who|why|how|which|can|could|would|did|does|is|are)\b|^(?:请问|能否|可否|怎么|如何|什么时候|谁|什么|哪|是否)/i;
function resolveCaptureMinLength(text: string): number {
  return CJK_CHAR_REGEX.test(text) ? 4 : 10;
}

function looksLikeMetadataJsonBlock(content: string): boolean {
  const matchedKeys = new Set<string>();
  const matches = content.matchAll(METADATA_JSON_KEY_RE);
  for (const match of matches) {
    const key = (match[1] ?? "").toLowerCase();
    if (key) {
      matchedKeys.add(key);
    }
  }
  return matchedKeys.size >= 3;
}

const TOOL_PLACEHOLDER_RE = /^\s*\[tool(?::\s*|Use:\s*)[^\]]+\]\s*$/i;
// The service triggers -- the news digest's (digest PLAN, stage 6) and the weather watch's (piqnyx/weather
// PLAN, step 5): a user turn opening with one of these markers was sent by a script only to start Eva's
// turn, and the rest names the kind of turn ("Эва спрашивает Вита, рассказать ли новости дня", "Эва по своей
// инициативе предупреждает Вита о погоде" and more). Memory keeps that phrase, not the marker -- as the
// graphiti plugin's messageRules do; the web hides the same message by the same first line (gateway
// fork patch 59, SERVICE_TRIGGER_MARKERS). Matched after the cleaning, so injected blocks above it do not
// hide it.
const SERVICE_TRIGGER_HEAD_RE = /^::(?:digest|weather)-trigger::(?=\s|$)/;

export function sanitizeUserTextForCapture(text: string): string {
  return cleanCaptureText(text, (cleaned) => cleaned.replace(/\s+/g, " ").trim());
}

/**
 * PLAN-stroki: the text a message is recorded in Viking with -- the same cuts as
 * `sanitizeUserTextForCapture`, but its line breaks kept (it squeezed every text into one line, and Eva saw
 * her past answers so). The recall query and the capture decisions keep the one-line form.
 */
export function cleanRecordedText(text: string): string {
  return cleanCaptureText(text, tidyRecordedText);
}

/**
 * PLAN-stroki: the line breaks of a recorded text made one kind and tidied, nothing squeezed. The separators
 * the server would split a record on (it writes JSON without escaping them and reads it line by line) become
 * line breaks; spaces at line ends go, lines of spaces become empty, more than one empty line in a row -- one.
 * Indents and the spaces inside a line stay.
 */
export function tidyRecordedText(text: string): string {
  return text
    .replace(/\r\n?|[\u2028\u0085]/g, "\n")
    .replace(/\u2029/g, "\n\n")
    .replace(/[^\S\n]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** The cuts both forms share; `finish` gives the whitespace its form, before the service trigger's head goes. */
function cleanCaptureText(text: string, finish: (cleaned: string) => string): string {
  // Drop legacy synthetic tool placeholders before they reach memory extraction.
  if (TOOL_PLACEHOLDER_RE.test(text)) {
    return "";
  }
  // 处理 Compactor 系统消息，提取实际用户输入
  // 格式: "System: [时间] Compacted ... Context ... [时间] 实际内容"
  if (COMPACTED_SYSTEM_MSG_RE.test(text)) {
    const match = text.match(COMPACTED_SYSTEM_MSG_RE);
    if (match) {
      return match[1].replace(/\s+/g, " ").trim();
    }
    return "";
  }
  const cut = text
    .replace(REPLY_DIRECTIVE_TAG_RE, " ")
    .replace(OPENVIKING_CONTEXT_BLOCK_RE, " ")
    .replace(RELEVANT_MEMORIES_BLOCK_RE, " ")
    .replace(GRAPHITI_CONTEXT_BLOCK_RE, " ")
    .replace(MARKED_CONTEXT_BLOCK_RE, " ")
    .replace(CONVERSATION_METADATA_BLOCK_RE, " ")
    .replace(SENDER_METADATA_BLOCK_RE, " ")
    .replace(MEDIA_NOTE_LINE_RE, " ")
    .replace(REPLY_MEDIA_HINT_LINE_RE, " ")
    .replace(FENCED_JSON_BLOCK_RE, (full, inner) =>
      looksLikeMetadataJsonBlock(String(inner ?? "")) ? " " : full,
    )
    .replace(LEADING_TIMESTAMP_PREFIX_RE, "")
    .replace(SUBAGENT_CONTEXT_RE, "")
    .replace(/\u0000/g, "");
  return finish(cut).replace(SERVICE_TRIGGER_HEAD_RE, "").trim();
}

export function stripOpenVikingContextInjection(text: string): string {
  return text
    .replace(OPENVIKING_CONTEXT_BLOCK_RE, " ")
    .replace(RELEVANT_MEMORIES_BLOCK_RE, " ")
    .replace(GRAPHITI_CONTEXT_BLOCK_RE, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function looksLikeQuestionOnlyText(text: string): boolean {
  if (!QUESTION_CUE_RE.test(text) || MEMORY_INTENT_RE.test(text)) {
    return false;
  }
  // Multi-speaker transcripts often contain many "?" but should still be captured.
  const speakerTags = text.match(/[A-Za-z\u4e00-\u9fa5]{2,20}:\s/g) ?? [];
  if (speakerTags.length >= 2 || text.length > 280) {
    return false;
  }
  return true;
}

export function compileSessionPattern(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, "\u0000")
    .replace(/\*/g, "[^:]*")
    .replace(/\u0000/g, ".*");
  return new RegExp(`^${escaped}$`);
}

export function compileSessionPatterns(patterns: string[]): RegExp[] {
  return patterns.map((pattern) => compileSessionPattern(pattern));
}

export function matchesSessionPattern(sessionRef: string, patterns: RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(sessionRef));
}

export function resolveSessionPatternCandidate(params: {
  sessionId?: string;
  sessionKey?: string;
}): string | undefined {
  const sessionKey = typeof params.sessionKey === "string" ? params.sessionKey.trim() : "";
  if (sessionKey) {
    return sessionKey;
  }
  const sessionId = typeof params.sessionId === "string" ? params.sessionId.trim() : "";
  return sessionId || undefined;
}

export function shouldBypassSession(
  params: {
    sessionId?: string;
    sessionKey?: string;
  },
  patterns: RegExp[],
): boolean {
  if (patterns.length === 0) {
    return false;
  }
  const candidate = resolveSessionPatternCandidate(params);
  if (!candidate) {
    return false;
  }
  return matchesSessionPattern(candidate, patterns);
}

function normalizeDedupeText(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

function normalizeCaptureDedupeText(text: string): string {
  return normalizeDedupeText(text).replace(/[\p{P}\p{S}]+/gu, " ").replace(/\s+/g, " ").trim();
}

export function pickRecentUniqueTexts(texts: string[], limit: number): string[] {
  if (limit <= 0 || texts.length === 0) {
    return [];
  }
  const seen = new Set<string>();
  const picked: string[] = [];
  for (let i = texts.length - 1; i >= 0; i -= 1) {
    const text = texts[i];
    const key = normalizeCaptureDedupeText(text);
    if (!key || seen.has(key)) {
      continue;
    }
    seen.add(key);
    picked.push(text);
    if (picked.length >= limit) {
      break;
    }
  }
  return picked.reverse();
}

export function getCaptureDecision(text: string, mode: CaptureMode, captureMaxLength: number): {
  shouldCapture: boolean;
  reason: string;
  normalizedText: string;
} {
  const trimmed = text.trim();
  const normalizedText = sanitizeUserTextForCapture(trimmed);
  const hadSanitization = normalizedText !== trimmed;
  if (!normalizedText) {
    return {
      shouldCapture: false,
      reason: /<relevant-memories>/i.test(trimmed) ? "injected_memory_context_only" : "empty_text",
      normalizedText: "",
    };
  }

  const compactText = normalizedText.replace(/\s+/g, "");
  const minLength = resolveCaptureMinLength(compactText);
  if (compactText.length < minLength || normalizedText.length > captureMaxLength) {
    return {
      shouldCapture: false,
      reason: "length_out_of_range",
      normalizedText,
    };
  }

  if (COMMAND_TEXT_RE.test(normalizedText)) {
    return {
      shouldCapture: false,
      reason: "command_text",
      normalizedText,
    };
  }

  if (NON_CONTENT_TEXT_RE.test(normalizedText)) {
    return {
      shouldCapture: false,
      reason: "non_content_text",
      normalizedText,
    };
  }
  if (SUBAGENT_CONTEXT_RE.test(normalizedText)) {
    return {
      shouldCapture: false,
      reason: "subagent_context",
      normalizedText,
    };
  }
  if (looksLikeQuestionOnlyText(normalizedText)) {
    return {
      shouldCapture: false,
      reason: "question_text",
      normalizedText,
    };
  }

  if (mode === "keyword") {
    for (const trigger of MEMORY_TRIGGERS) {
      if (trigger.test(normalizedText)) {
        return {
          shouldCapture: true,
          reason: hadSanitization
            ? `matched_trigger_after_sanitize:${trigger.toString()}`
            : `matched_trigger:${trigger.toString()}`,
          normalizedText,
        };
      }
    }
    return {
      shouldCapture: false,
      reason: hadSanitization ? "no_trigger_matched_after_sanitize" : "no_trigger_matched",
      normalizedText,
    };
  }

  return {
    shouldCapture: true,
    reason: hadSanitization ? "semantic_candidate_after_sanitize" : "semantic_candidate",
    normalizedText,
  };
}

export function extractTextsFromUserMessages(messages: unknown[]): string[] {
  const texts: string[] = [];
  for (const msg of messages) {
    if (!msg || typeof msg !== "object") {
      continue;
    }
    const msgObj = msg as Record<string, unknown>;
    if (msgObj.role !== "user") {
      continue;
    }
    const content = msgObj.content;
    if (typeof content === "string") {
      texts.push(content);
      continue;
    }
    if (Array.isArray(content)) {
      for (const block of content) {
        if (!block || typeof block !== "object") {
          continue;
        }
        const blockObj = block as Record<string, unknown>;
        if (blockObj.type === "text" && typeof blockObj.text === "string") {
          texts.push(blockObj.text);
        }
      }
    }
  }
  return texts;
}

function formatToolResultContent(content: unknown): string {
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const block of content) {
      const b = block as Record<string, unknown>;
      if (b?.type === "text" && typeof b.text === "string") {
        parts.push((b.text as string).trim());
      }
    }
    return parts.join("\n");
  }
  if (content !== undefined && content !== null) {
    try {
      return JSON.stringify(content);
    } catch {
      return String(content);
    }
  }
  return "";
}

/**
 * 提取消息中的一个 part 的文本内容，并清理时间戳等噪音
 */
function extractPartText(content: unknown): string {
  if (typeof content === "string") {
    return content.trim();
  }
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const block of content) {
      const b = block as Record<string, unknown>;
      if (b?.type === "text" && typeof b.text === "string") {
        parts.push((b.text as string).trim());
      }
    }
    // PLAN-stroki: the blocks of one message are its lines; the one-line forms squeeze the break anyway.
    return parts.join("\n");
  }
  return "";
}

/**
 * 结构化消息类型 - 用于 afterTurn 发送到 OpenViking
 */
export type ExtractedMessage = {
  role: "user" | "assistant";
  parts: Array<{
    type: "text";
    text: string;
  } | {
    type: "tool";
    toolCallId?: string;
    toolName: string;
    toolInput?: Record<string, unknown>;
    toolOutput: string;
    toolStatus: string;
  }>;
};

/**
 * 提取从 startIndex 开始的新消息，返回结构化消息。
 * - 用户输入 → type: "text"
 * - 工具结果 → type: "tool"
 * - 跳过 system 消息
 * - 清理时间戳前缀（如 [Fri 2026-04-10 17:20 GMT+8]）
 */
function hasToolCallBlocks(content: unknown): boolean {
  return (
    Array.isArray(content) &&
    content.some((block) => {
      const type = (block as Record<string, unknown> | null)?.type;
      return type === "toolCall" || type === "toolUse" || type === "tool_call";
    })
  );
}

/** Tool-call inputs by call id across all the messages: a tool result names its call by id. */
export function collectToolUseInputs(messages: unknown[]): Record<string, Record<string, unknown>> {
  // First pass: collect toolUse inputs indexed by toolCallId/toolUseId
  // Scan all messages (including after startIndex) to find toolUse before each toolResult
  const toolUseInputs: Record<string, Record<string, unknown>> = {};
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i] as Record<string, unknown>;
    if (!msg || typeof msg !== "object") continue;
    const role = msg.role as string;
    if (role === "assistant") {
      const content = msg.content;
      if (Array.isArray(content)) {
        for (const block of content) {
          const b = block as Record<string, unknown>;
          // Handle toolCall, toolUse, tool_call types
          if (b?.type === "toolCall" || b?.type === "toolUse" || b?.type === "tool_call") {
            const id = (b.id as string) || (b.toolUseId as string) || (b.toolCallId as string);
            // Try multiple field names for tool input: arguments, input, toolInput
            const input = b.arguments ?? b.input ?? b.toolInput;
            if (id && input && typeof input === "object") {
              toolUseInputs[id] = input as Record<string, unknown>;
            }
          }
        }
      }
    }
  }
  return toolUseInputs;
}

/**
 * One transcript message in capture form: `counts` -- a conversation message at all (not system,
 * not the host's custom runtime context); `message` -- what it records, when anything.
 */
export function extractMessageForCapture(
  message: unknown,
  toolUseInputs: Record<string, Record<string, unknown>>,
): { counts: boolean; message?: ExtractedMessage } {
  const msg = message as Record<string, unknown>;
  if (!msg || typeof msg !== "object") return { counts: false };

  const role = msg.role as string;
  // The host's "custom" messages are runtime-generated (its runtime context for
  // the turn): the host hands them to the model with every prompt itself and
  // strips them from the history it gives the engine; the loop hook leaks them.
  // They are not the conversation and do not go to memory.
  if (!role || role === "system" || role === "custom") return { counts: false };

  // toolResult -> type: "tool"
  if (role === "toolResult") {
    const toolName = typeof msg.toolName === "string" ? msg.toolName : "tool";
    const output = formatToolResultContent(msg.content) || "";
    // Try multiple field names for tool call ID
    const toolCallId = (msg.toolCallId as string) || (msg.toolUseId as string) || (msg.tool_call_id as string);
    const toolInput = toolCallId && toolUseInputs[toolCallId]
      ? toolUseInputs[toolCallId]
      : (typeof msg.toolInput === "object" && msg.toolInput !== null
        ? msg.toolInput as Record<string, unknown>
        : undefined);
    if (output) {
      return { counts: true, message: {
        role: "assistant",
        parts: [{
          type: "tool",
          toolCallId: toolCallId || undefined,
          toolName,
          toolInput,
          toolOutput: output,
          toolStatus: "completed",
        }],
      } };
    }
    return { counts: true };
  }

  // user/assistant -> type: "text"
  const content = msg.content;
  const text = extractPartText(content);

  // A tool call without text: the model's turn to the tools. Nothing to record by
  // itself (the results carry the call), but it is where a round of results starts:
  // an empty message, so the results of two rounds are not glued into one (11.10:
  // the queue's closed turn glued them, the hook had recorded them by rounds, and the
  // turn went to the server twice).
  if (!text && role === "assistant" && hasToolCallBlocks(content)) {
    return { counts: true, message: { role: "assistant", parts: [] } };
  }

  if (text) {
    // 使用 sanitizeUserTextForCapture 清理所有噪音（Sender 元数据、时间戳等）
    // piqnyx (PLAN-stroki): the same cuts, the line breaks kept -- this is the text recorded in Viking.
    const cleanedText = cleanRecordedText(text);
    if (cleanedText) {
      // 保持原始 role，assistant 保持 assistant，user 保持 user
      const ovRole: "user" | "assistant" = role === "assistant" ? "assistant" : "user";
      return { counts: true, message: {
        role: ovRole,
        parts: [{
          type: "text",
          text: cleanedText,
        }],
      } };
    }
  }
  return { counts: true };
}

export function extractNewTurnMessages(
  messages: unknown[],
  startIndex: number,
): { messages: ExtractedMessage[]; newCount: number } {
  const result: ExtractedMessage[] = [];
  let count = 0;
  const toolUseInputs = collectToolUseInputs(messages);
  for (let i = startIndex; i < messages.length; i++) {
    const extracted = extractMessageForCapture(messages[i], toolUseInputs);
    if (extracted.counts) count++;
    if (extracted.message) result.push(extracted.message);
  }
  return { messages: result, newCount: count };
}

export function extractLatestUserText(messages: unknown[] | undefined): string {
  if (!messages || messages.length === 0) {
    return "";
  }
  const texts = extractTextsFromUserMessages(messages);
  for (let i = texts.length - 1; i >= 0; i -= 1) {
    const normalized = sanitizeUserTextForCapture(texts[i] ?? "");
    if (normalized) {
      return normalized;
    }
  }
  return "";
}

/**
 * Backward-compatible wrapper around extractNewTurnMessages.
 * Returns flat text strings in the legacy `[role]: text` format.
 * @deprecated Use extractNewTurnMessages for structured output.
 */
export function extractNewTurnTexts(
  messages: unknown[],
  startIndex: number,
): { texts: string[]; newCount: number } {
  const { messages: extracted, newCount } = extractNewTurnMessages(messages, startIndex);
  const texts: string[] = [];
  for (const msg of extracted) {
    for (const part of msg.parts) {
      if (part.type === "text") {
        texts.push(`[${msg.role}]: ${part.text}`);
      } else if (part.type === "tool") {
        if (part.toolInput && Object.keys(part.toolInput).length > 0) {
          texts.push(`[toolUse: ${part.toolName}] ${JSON.stringify(part.toolInput)}`);
        }
        texts.push(`[${part.toolName} result]: ${part.toolOutput}`);
      }
    }
  }
  return { texts, newCount };
}
