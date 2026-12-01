/** Appendix D: builds every fixture workbook from the official template layout into fixtures/. */
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { buildWorkbook, TEMPLATE_PATH } from "../tests/helpers/workbook";
import { FIXTURES } from "../tests/helpers/fixtures";

async function main() {
  mkdirSync("fixtures", { recursive: true });
  copyFileSync(TEMPLATE_PATH, "fixtures/template_sample.xlsx"); // TC-V26: byte-for-byte copy
  for (const [name, spec] of Object.entries(FIXTURES))
    writeFileSync(`fixtures/${name}.xlsx`, await buildWorkbook(spec));
  writeFileSync("fixtures/not_excel.csv", "guest_id,name,email,vip\nG001,Asha,asha@x.test,Yes\n");
  const valid = await buildWorkbook(FIXTURES.valid_basic);
  writeFileSync("fixtures/corrupt.xlsx", valid.subarray(0, Math.floor(valid.length / 2)));
  console.log(`fixtures: ${Object.keys(FIXTURES).length + 3} files written`);
}
main();
