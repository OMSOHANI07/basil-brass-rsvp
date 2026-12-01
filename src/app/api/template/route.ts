import { readFileSync } from "node:fs";
import path from "node:path";

export const runtime = "nodejs";

export async function GET() {
  const bytes = readFileSync(path.join(process.cwd(), "docs", "BasilBrass_Input_Template.xlsx"));
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="BasilBrass_Input_Template.xlsx"',
    },
  });
}
