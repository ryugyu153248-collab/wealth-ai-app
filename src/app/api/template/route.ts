import { CSV_TEMPLATE_TEXT } from "@/lib/import/csvTemplate";

export function GET() {
  return new Response("﻿" + CSV_TEMPLATE_TEXT, {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="wealth-ai-template.csv"' },
  });
}
