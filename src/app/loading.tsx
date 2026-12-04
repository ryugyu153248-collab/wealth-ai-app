/** แสดงทันทีระหว่างรอข้อมูลของหน้าใหม่ (ทุกหน้าเรนเดอร์ฝั่งเซิร์ฟเวอร์) ให้การกดเมนูรู้สึกตอบสนองเร็วขึ้น */
export default function Loading() {
  return (
    <div className="max-w-6xl mx-auto px-4 pt-6 md:pl-56 space-y-4 animate-pulse" aria-busy="true" aria-label="กำลังโหลด">
      <div className="h-6 w-40 rounded bg-navy-700" />
      <div className="h-32 rounded-2xl bg-navy-900 border border-navy-700" />
      <div className="h-48 rounded-2xl bg-navy-900 border border-navy-700" />
    </div>
  );
}
