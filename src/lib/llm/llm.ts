import { z } from "zod";

/** LLM ใช้เฉพาะ "อ่าน/สรุปข้อความ/แยกข้อมูลจากภาพ" — ห้ามคำนวณตัวเลข (ตัวเลขทุกตัวคำนวณในโค้ด) */
export interface LlmClient {
  complete(args: { system: string; user: string; imageBase64?: { mediaType: string; data: string } }): Promise<string>;
}

export const LLM_MODEL = "claude-haiku-5-5";

export function anthropicClient(apiKey: string, fetcher: typeof fetch = fetch): LlmClient {
  return {
    async complete({ system, user, imageBase64 }) {
      const content: unknown[] = [];
      if (imageBase64) content.push({ type: "image", source: { type: "base64", media_type: imageBase64.mediaType, data: imageBase64.data } });
      content.push({ type: "text", text: user });
      const res = await fetcher("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({ model: LLM_MODEL, max_tokens: 2000, system, messages: [{ role: "user", content }] }),
      });
      if (!res.ok) throw new Error(`LLM HTTP ${res.status}`);
      const b = (await res.json()) as { content?: { type: string; text?: string }[] };
      const t = b.content?.find((c) => c.type === "text")?.text;
      if (!t) throw new Error("LLM ไม่ตอบข้อความ");
      return t;
    },
  };
}

/** ดึง JSON ก้อนแรกจากข้อความของ LLM (อาจมี ```json ครอบ) */
export function extractJson(text: string): unknown {
  const m = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const raw = (m ? m[1] : text).trim();
  const start = raw.search(/[\[{]/);
  if (start < 0) throw new Error("ไม่พบ JSON");
  return JSON.parse(raw.slice(start));
}

const newsOut = z.object({ summary_th: z.string().min(1).max(600), sentiment: z.enum(["positive", "neutral", "negative"]) });
export async function summarizeNewsTh(headline: string, snippet: string | null, llm: LlmClient) {
  const out = await llm.complete({
    system: "คุณสรุปข่าวการเงินเป็นภาษาไทยสั้น ๆ 1-2 ประโยค โดยใช้เฉพาะข้อมูลที่ให้มา ห้ามเพิ่มตัวเลข/ข้อเท็จจริงที่ไม่มีในข้อความ และห้ามให้คำแนะนำซื้อขาย ตอบเป็น JSON: {\"summary_th\":string,\"sentiment\":\"positive\"|\"neutral\"|\"negative\"} โดย sentiment คือโทนของข่าวต่อบริษัท",
    user: `พาดหัว: ${headline}\nเนื้อหาย่อ: ${snippet ?? "(ไม่มี)"}`,
  });
  return newsOut.parse(extractJson(out));
}
