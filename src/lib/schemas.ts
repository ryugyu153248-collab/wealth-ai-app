import { z } from "zod";
import { dec } from "./money";

export const TX_TYPES = [
  "buy", "sell", "dividend", "tax", "fee", "fx_exchange", "deposit", "withdraw",
  "share_adjustment", "cash_adjustment",
] as const;

const numStr = /^-?\d+(\.\d+)?$/;
const optNum = z.preprocess(
  (v) => (v === "" || v === undefined ? null : typeof v === "string" ? v.trim().replace(/,/g, "") : v),
  z.union([z.string().regex(numStr, "ตัวเลขไม่ถูกต้อง"), z.null()]),
);
const optCur = z.preprocess((v) => (v === "" || v === undefined ? null : v), z.enum(["THB", "USD"]).nullable());

/** ข้อมูลธุรกรรมแบบ "draft" ที่ใช้ร่วมกันทั้งฟอร์มกรอกเอง และ parser นำเข้าทุกช่องทาง */
export const txDraftSchema = z.object({
  type: z.enum(TX_TYPES),
  executedAt: z.string().datetime({ offset: true, message: "รูปแบบวันที่-เวลาไม่ถูกต้อง" }),
  symbol: z.preprocess(
    (v) => (typeof v === "string" && v.trim() !== "" ? v.trim().toUpperCase() : null),
    z.string().regex(/^[A-Z0-9.\-]{1,12}$/, "สัญลักษณ์หุ้นไม่ถูกต้อง").nullable(),
  ),
  quantity: optNum,
  price: optNum,
  fxRate: optNum,
  fee: optNum,
  amount: optNum,
  currency: optCur,
  counterAmount: optNum,
  counterCurrency: optCur,
  settleCurrency: optCur,
  amountThbActual: optNum,
  note: z.preprocess((v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null), z.string().max(500).nullable()),
}).superRefine((v, ctx) => {
  const bad = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
  // refinement ของ zod ทำงานแม้ฟิลด์ผิดรูปแบบ จึงต้องตรวจรูปแบบตัวเลขก่อนเรียก dec() ทุกครั้ง
  const isNum = (s: string | null): s is string => s !== null && numStr.test(s);
  const pos = (s: string | null) => isNum(s) && dec(s).gt(0);
  const nonZero = (s: string | null) => isNum(s) && !dec(s).isZero();
  const t = v.type;
  if (isNum(v.fee) && dec(v.fee).lt(0)) bad("fee", "ค่าธรรมเนียมติดลบไม่ได้");
  if (new Date(v.executedAt).getTime() > Date.now() + 24 * 3600 * 1000) bad("executedAt", "วันที่อยู่ในอนาคต");

  if (t === "buy" || t === "sell") {
    if (!v.symbol) bad("symbol", "ต้องระบุสัญลักษณ์หุ้น");
    if (!pos(v.quantity)) bad("quantity", "จำนวนหุ้นต้องมากกว่า 0");
    if (!pos(v.price)) bad("price", "ราคาต้องมากกว่า 0");
    if (!pos(v.fxRate)) bad("fxRate", "ต้องระบุอัตราแลกเปลี่ยน (THB ต่อ USD)");
    if (!v.settleCurrency) bad("settleCurrency", "ต้องระบุสกุลเงินที่ชำระ/รับ");
  } else if (t === "dividend" || t === "tax") {
    if (t === "dividend" && !v.symbol) bad("symbol", "ต้องระบุสัญลักษณ์หุ้น");
    if (!pos(v.amount)) bad("amount", "จำนวนเงิน (USD) ต้องมากกว่า 0");
    if (!pos(v.fxRate)) bad("fxRate", "ต้องระบุอัตราแลกเปลี่ยน");
    if (!v.settleCurrency) bad("settleCurrency", "ต้องระบุสกุลเงินที่รับ/จ่าย");
  } else if (t === "fee") {
    if (!pos(v.amount)) bad("amount", "จำนวนเงิน (USD) ต้องมากกว่า 0");
    if (!v.settleCurrency) bad("settleCurrency", "ต้องระบุสกุลเงินที่จ่าย");
    if (v.settleCurrency === "THB" && !pos(v.fxRate)) bad("fxRate", "ต้องระบุอัตราแลกเปลี่ยน");
  } else if (t === "deposit" || t === "withdraw") {
    if (!pos(v.amount)) bad("amount", "จำนวนเงินต้องมากกว่า 0");
    if (!v.currency) bad("currency", "ต้องระบุสกุลเงิน");
  } else if (t === "fx_exchange") {
    if (!pos(v.amount)) bad("amount", "ยอดต้นทางต้องมากกว่า 0");
    if (!pos(v.counterAmount)) bad("counterAmount", "ยอดปลายทางต้องมากกว่า 0");
    if (!v.currency || !v.counterCurrency) bad("currency", "ต้องระบุสกุลต้นทางและปลายทาง");
    else if (v.currency === v.counterCurrency) bad("counterCurrency", "สกุลต้นทางและปลายทางต้องต่างกัน");
  } else if (t === "cash_adjustment") {
    if (!nonZero(v.amount)) bad("amount", "ต้องระบุยอดปรับ (บวก/ลบ)");
    if (!v.currency) bad("currency", "ต้องระบุสกุลเงิน");
    if (!v.note) bad("note", "ต้องระบุเหตุผลในการปรับยอด");
  } else if (t === "share_adjustment") {
    if (!v.symbol) bad("symbol", "ต้องระบุสัญลักษณ์หุ้น");
    if (!nonZero(v.quantity)) bad("quantity", "ต้องระบุจำนวนที่ปรับ (บวก/ลบ)");
    if (pos(v.price) && pos(v.quantity) && !pos(v.fxRate)) bad("fxRate", "ระบุราคาแล้วต้องระบุ FX");
    if (!v.note) bad("note", "ต้องระบุเหตุผลในการปรับยอด");
  }
});
export type TxDraft = z.infer<typeof txDraftSchema>;
export type TxDraftInput = z.input<typeof txDraftSchema>;

export const corpActionSchema = z.object({
  actionType: z.enum(["split", "reverse_split", "symbol_change"]),
  symbol: z.string().trim().toUpperCase().regex(/^[A-Z0-9.\-]{1,12}$/),
  newSymbol: z.preprocess((v) => (typeof v === "string" && v.trim() !== "" ? v.trim().toUpperCase() : null), z.string().regex(/^[A-Z0-9.\-]{1,12}$/).nullable()),
  ratioNew: optNum,
  ratioOld: optNum,
  effectiveAt: z.string().datetime({ offset: true }),
  note: z.preprocess((v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null), z.string().max(500).nullable()),
}).superRefine((v, ctx) => {
  if (v.actionType === "symbol_change") {
    if (!v.newSymbol) ctx.addIssue({ code: "custom", path: ["newSymbol"], message: "ต้องระบุสัญลักษณ์ใหม่" });
    else if (v.newSymbol === v.symbol) ctx.addIssue({ code: "custom", path: ["newSymbol"], message: "ต้องต่างจากสัญลักษณ์เดิม" });
  } else {
    for (const k of ["ratioNew", "ratioOld"] as const)
      if (!(v[k] !== null && numStr.test(v[k]!) && dec(v[k]).gt(0))) ctx.addIssue({ code: "custom", path: [k], message: "อัตราส่วนต้องมากกว่า 0" });
  }
});
export type CorpActionInput = z.infer<typeof corpActionSchema>;
