import { createHash } from "node:crypto";
import { z } from "zod";
import { ProviderError, type Fetcher } from "../market/types";

export interface NewsItem { symbol: string; url: string; headline: string; source: string; publishedAt: string }

/** ทำให้พาดหัวเทียบกันได้ข้ามแหล่ง (ตัวพิมพ์เล็ก ตัดเครื่องหมาย/ช่องว่างซ้ำ) */
export function titleHash(headline: string): string {
  const n = headline.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return createHash("sha256").update(n).digest("hex").slice(0, 32);
}

/** ตัดข่าวซ้ำ: url เดียวกัน หรือพาดหัวเหมือนกัน (ต่อ symbol) — เก็บฉบับที่เก่าที่สุดไว้ */
export function dedupeNews(items: NewsItem[]): NewsItem[] {
  const seenUrl = new Set<string>(), seenTitle = new Set<string>(), out: NewsItem[] = [];
  for (const it of [...items].sort((a, b) => a.publishedAt.localeCompare(b.publishedAt))) {
    const t = `${it.symbol}|${titleHash(it.headline)}`;
    const dup = seenUrl.has(it.url) || seenTitle.has(t);
    seenUrl.add(it.url); seenTitle.add(t); // จำ url/พาดหัวไว้แม้ฉบับนี้ถูกตัด เพื่อกัน url เดิมกลับมาด้วยพาดหัวอื่น
    if (!dup) out.push(it);
  }
  return out;
}

const finnhubNewsRow = z.object({ headline: z.string().min(1), url: z.string().url(), source: z.string().default("finnhub"), datetime: z.number().positive() });

/** Finnhub /company-news — แถวที่ไม่ครบ/พัง ถูกข้าม (ไม่เดาข้อมูล) */
export async function fetchCompanyNews(symbol: string, from: string, to: string, token: string, f: Fetcher): Promise<NewsItem[]> {
  const res = await f(`https://finnhub.io/api/v1/company-news?symbol=${encodeURIComponent(symbol)}&from=${from}&to=${to}&token=${encodeURIComponent(token)}`).catch((e) => { throw new ProviderError("network", "finnhub", (e as Error).message); });
  if (res.status === 429) throw new ProviderError("rate_limit", "finnhub", "HTTP 429");
  if (res.status >= 400) throw new ProviderError(res.status === 401 || res.status === 403 ? "auth" : "network", "finnhub", `HTTP ${res.status}`);
  const body = await res.json().catch(() => { throw new ProviderError("parse", "finnhub", "ไม่ใช่ JSON"); });
  if (!Array.isArray(body)) throw new ProviderError("parse", "finnhub", "รูปแบบไม่ใช่ array");
  const out: NewsItem[] = [];
  for (const r of body) {
    const p = finnhubNewsRow.safeParse(r);
    if (p.success) out.push({ symbol, url: p.data.url, headline: p.data.headline, source: p.data.source, publishedAt: new Date(p.data.datetime * 1000).toISOString() });
  }
  return out;
}

export interface EarningsEvent { symbol: string; date: string; detail: Record<string, unknown> }
const earningsRow = z.object({ symbol: z.string(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).passthrough();

/** Finnhub /calendar/earnings (ความพร้อมใช้บนแผนฟรียังไม่ยืนยัน — ถ้า API ปฏิเสธจะได้ error ไม่ใช่ข้อมูลปลอม) */
export async function fetchEarnings(from: string, to: string, token: string, f: Fetcher): Promise<EarningsEvent[]> {
  const res = await f(`https://finnhub.io/api/v1/calendar/earnings?from=${from}&to=${to}&token=${encodeURIComponent(token)}`).catch((e) => { throw new ProviderError("network", "finnhub", (e as Error).message); });
  if (res.status === 429) throw new ProviderError("rate_limit", "finnhub", "HTTP 429");
  if (res.status >= 400) throw new ProviderError(res.status === 401 || res.status === 403 ? "auth" : "network", "finnhub", `HTTP ${res.status}`);
  const body = (await res.json().catch(() => { throw new ProviderError("parse", "finnhub", "ไม่ใช่ JSON"); })) as { earningsCalendar?: unknown };
  if (!Array.isArray(body.earningsCalendar)) throw new ProviderError("parse", "finnhub", "ไม่มี earningsCalendar");
  const out: EarningsEvent[] = [];
  for (const r of body.earningsCalendar) {
    const p = earningsRow.safeParse(r);
    if (p.success) out.push({ symbol: p.data.symbol, date: p.data.date, detail: { hour: (p.data as any).hour ?? null } });
  }
  return out;
}
