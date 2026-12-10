// PLAN-stroki (14.11, сверено с кодом 10.12): the conversation goes to Viking with its line breaks. Before,
// every text was squeezed into one line on the way (`\s+` -> " "): Eva saw her past answers and the memory
// was laid out from text without paragraphs, lists or code. The recall query and the capture decisions keep
// the one-line form, byte for byte.
import { describe, expect, it } from "vitest";

import { toOvParts } from "../services/capture-form.js";
import { planTranscriptCatchUp, type BranchRow } from "../services/transcript-catch-up.js";
import { extractNewTurnMessages, sanitizeUserTextForCapture } from "../text-utils.js";

const LIST = "Вот план:\n\n1. Первое\n2. Второе\n\n```js\n  const x = 1;\n```";

function row(id: string, message: unknown): BranchRow {
  return { entryId: id, firstEntryId: id, message };
}

function textOf(parts: ReadonlyArray<{ type: string; text?: string }>): string {
  return parts
    .filter((part) => part.type === "text")
    .map((part) => part.text ?? "")
    .join("|");
}

function recorded(content: unknown, role: "user" | "assistant" = "user"): string {
  const { messages } = extractNewTurnMessages([{ role, content }], 0);
  return messages.map((message) => textOf(toOvParts(message))).join("|");
}

describe("the conversation is recorded with its line breaks", () => {
  it("the catch-up writes the user's and the assistant's text as it was written", () => {
    const { messages } = planTranscriptCatchUp({
      rows: [
        row("a", { role: "user", content: LIST }),
        row("b", { role: "assistant", content: [{ type: "text", text: LIST }] }),
      ],
      seenIds: new Set(),
      holdTrailingQuestion: false,
    });
    expect(messages.map((message) => textOf(message.parts))).toEqual([LIST, LIST]);
  });

  it("the turn's end writes it the same way", () => {
    expect(recorded(LIST)).toBe(LIST);
    expect(recorded([{ type: "text", text: LIST }], "assistant")).toBe(LIST);
  });

  it("the text blocks of one message are joined by a line break", () => {
    expect(recorded([{ type: "text", text: "первый" }, { type: "text", text: "второй" }])).toBe("первый\nвторой");
  });

  it("the separators the server would split a record on become line breaks", () => {
    const text = recorded("раз\u2028два\u0085три\u2029четыре\r\nпять\rшесть");
    expect(text).toBe("раз\nдва\nтри\n\nчетыре\nпять\nшесть");
    expect(text).not.toMatch(/[\u2028\u2029\u0085\r]/);
  });

  it("the record is tidied: spaces at line ends, lines of spaces, runs of empty lines -- indents kept", () => {
    expect(recorded("а   \n   \n\n\n\nб\n    в\t\n")).toBe("а\n\nб\n    в");
  });

  it("a block cut out leaves no stray empty lines", () => {
    expect(recorded("<relevant-memories>\nчто-то\n</relevant-memories>\n\nВопрос\nвторая строка")).toBe(
      "Вопрос\nвторая строка",
    );
  });

  it("a service trigger's marker is dropped from the record as before", () => {
    expect(recorded("::digest-trigger::\nЭва спрашивает Вита\nо новостях")).toBe("Эва спрашивает Вита\nо новостях");
  });

  it("the recall query and the capture decisions keep the one-line form", () => {
    expect(sanitizeUserTextForCapture(LIST)).toBe(LIST.replace(/\s+/g, " ").trim());
    expect(sanitizeUserTextForCapture("раз\u2028два")).toBe("раз два");
  });
});
