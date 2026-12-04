import type { Dec } from "../money";

export type TxType =
  | "buy" | "sell" | "dividend" | "tax" | "fee"
  | "fx_exchange" | "deposit" | "withdraw"
  | "share_adjustment" | "cash_adjustment";
export type Currency = "THB" | "USD";
export type CostMethod = "WAC" | "FIFO";
export type CorpActionType = "split" | "reverse_split" | "symbol_change";

/** แถวธุรกรรมตามที่ได้จาก DB (numeric = string) */
export interface LedgerTx {
  id: string;
  type: TxType;
  executedAt: string;
  createdAt: string;
  assetId: string | null;
  quantity: string | null;
  price: string | null;
  fxRate: string | null;
  fee: string | null;
  amount: string | null;
  currency: Currency | null;
  counterAmount: string | null;
  counterCurrency: Currency | null;
  settleCurrency: Currency | null;
  amountThbActual: string | null;
  note: string | null;
  deletedAt: string | null;
}

export interface LedgerCorpAction {
  id: string;
  actionType: CorpActionType;
  assetId: string;
  newAssetId: string | null;
  ratioNew: string | null;
  ratioOld: string | null;
  effectiveAt: string;
  createdAt: string;
  deletedAt: string | null;
}

export type ErrorCode =
  | "NEGATIVE_SHARES" | "MISSING_FX" | "BAD_PRICE" | "BAD_QUANTITY"
  | "FUTURE_DATE" | "MISSING_ASSET" | "BAD_AMOUNT" | "BAD_ACTION";

export interface LedgerIssue {
  code: ErrorCode | "NEGATIVE_CASH" | "FX_VARIANCE";
  txId: string;
  message: string;
}

export interface Lot {
  id: string;            // = id ของธุรกรรมที่สร้าง lot
  assetId: string;
  acquiredAt: string;
  qtyOriginal: Dec;
  qtyRemaining: Dec;
  principalUsd: Dec;     // Σ qty*price (ส่วนที่เหลือ)
  principalThb: Dec;     // Σ qty*price*fx
  qtyFx: Dec;            // Σ qty*fx
  feeUsd: Dec;
  feeThb: Dec;
}

export interface Allocation {
  sellTxId: string;
  lotId: string;
  qty: Dec;
  costThb: Dec;          // principal + fee ที่ตัดออก
  costUsd: Dec;
  realizedStockThb: Dec;
  realizedFxThb: Dec;
  realizedFeeThb: Dec;   // ค่าธรรมเนียมซื้อ (ติดลบ)
}

export interface SellResult {
  txId: string;
  assetId: string;
  executedAt: string;
  qty: Dec;
  proceedsThb: Dec;      // สุทธิหลังหักค่าธรรมเนียมขาย
  costThb: Dec;
  realizedThb: Dec;      // = proceeds - cost
  stockThb: Dec;
  fxThb: Dec;
  feeThb: Dec;           // ค่าธรรมเนียมซื้อที่ถูกตัด + ค่าธรรมเนียมขาย (เป็นค่าบวก)
  isAdjustment: boolean; // true = ตัดหุ้นออกจากการปรับยอด (ไม่มีเงินเข้า)
  allocations: Allocation[];
}

export interface Position {
  assetId: string;
  qty: Dec;
  principalUsd: Dec;
  principalThb: Dec;
  qtyFx: Dec;
  feeUsd: Dec;
  feeThb: Dec;
  costThb: Dec;          // principal + fee
  costUsd: Dec;
  lots: Lot[];
}

export interface DividendSummary {
  grossUsd: Dec; taxUsd: Dec; grossThb: Dec; taxThb: Dec;
}

export interface LedgerInput {
  transactions: LedgerTx[];
  corporateActions: LedgerCorpAction[];
  method: CostMethod;
  /** ใช้ตรวจวันที่ในอนาคต (ค่าเริ่มต้น = เวลาปัจจุบัน) */
  now?: Date;
}

export interface LedgerResult {
  method: CostMethod;
  positions: Map<string, Position>;
  lots: Lot[];                         // ทุก lot รวมที่เหลือ 0
  allocations: Allocation[];
  sells: SellResult[];
  cash: { THB: Dec; USD: Dec };
  dividendsByAsset: Map<string, DividendSummary>;
  dividendTotals: DividendSummary;
  standaloneFeesUsd: Dec;
  contributionsThb: Dec;               // เงินฝาก THB - ถอน THB
  fxVariances: { txId: string; calculatedThb: Dec; actualThb: Dec; diffThb: Dec }[];
  errors: LedgerIssue[];               // ปฏิเสธการบันทึกเมื่อมี
  warnings: LedgerIssue[];
}
