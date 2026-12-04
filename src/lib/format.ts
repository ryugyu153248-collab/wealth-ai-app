export const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString("th-TH", { timeZone: "Asia/Bangkok", dateStyle: "medium", timeStyle: "short" });
export const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok", dateStyle: "medium" });
/** ค่าสำหรับ <input type="datetime-local"> เป็นเวลาไทย */
export function toBangkokLocalInput(iso: string): string {
  const d = new Date(new Date(iso).getTime() + 7 * 3600 * 1000);
  return d.toISOString().slice(0, 16);
}
export const TYPE_LABEL: Record<string, string> = {
  buy: "ซื้อ", sell: "ขาย", dividend: "ปันผล", tax: "ภาษีหัก ณ ที่จ่าย", fee: "ค่าธรรมเนียม", fx_exchange: "แลกเงิน",
  deposit: "ฝากเงิน", withdraw: "ถอนเงิน", share_adjustment: "ปรับยอดหุ้น", cash_adjustment: "ปรับยอดเงินสด",
};
