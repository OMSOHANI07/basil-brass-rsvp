/**
 * Makes a public-safe copy of a course test kit: every guest email and name is replaced with a
 * placeholder (gNNN@kit.test / "Kit Guest N"), keeping the case pattern so normalisation is still tested.
 * Usage: tsx scripts/anonymize-kit.ts <input.xlsx> <output.xlsx>
 */
import ExcelJS from "exceljs";
import { readFileSync, writeFileSync } from "node:fs";

async function main() {
  const [input, output] = process.argv.slice(2);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(readFileSync(input) as unknown as ArrayBuffer);
  const guests = wb.worksheets.find((w) => /guest/i.test(w.name))!;
  const emails = new Map<string, string>();
  const names = new Map<string, string>();
  guests.eachRow((row, r) => {
    if (r === 1) return;
    const id = String(row.getCell(1).value ?? "").trim();
    const name = String(row.getCell(2).value ?? "").trim();
    const email = String(row.getCell(3).value ?? "").trim();
    if (!id || !email) return;
    emails.set(email.toLowerCase(), `${id.toLowerCase()}@kit.test`);
    if (name) names.set(name, `Kit Guest ${id.replace(/\D/g, "").replace(/^0+/, "")}`);
  });
  const swap = (s: string) => {
    let out = s;
    for (const [real, fake] of emails) {
      out = out.replace(new RegExp(real.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), (m) =>
        m === m.toLowerCase() ? fake : fake.toUpperCase(),
      );
    }
    for (const [real, fake] of names) out = out.split(real).join(fake);
    // single first/last names used inside reply texts ("Om (G001)", "- Adarsh", "Mr. Kulkarni")
    for (const [real] of names)
      for (const word of real.split(/\s+/))
        out = out.replace(new RegExp(`\\b${word}\\b`, "g"), "Guest");
    return out;
  };
  for (const ws of wb.worksheets) {
    ws.eachRow((row) => {
      row.eachCell((cell) => {
        if (typeof cell.value === "string") cell.value = swap(cell.value);
      });
    });
  }
  writeFileSync(output, Buffer.from(await wb.xlsx.writeBuffer()));
  console.log(`anonymised ${emails.size} emails and ${names.size} names -> ${output}`);
}
main();
