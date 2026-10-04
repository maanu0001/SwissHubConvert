import fs from "fs";
import { detectFile, sheetNames } from "/home/user/SwissHubConvert/src/lib/detect";
const d = "/home/user/SwissHubConvert/tests/fixtures/generated";
for (const f of fs.readdirSync(d).sort()) { const r = await detectFile(d + "/" + f, f); console.log(f.padEnd(16), JSON.stringify(r)); }
console.log(await sheetNames(d+"/sample.xlsx","xlsx"), await sheetNames(d+"/sample.ods","ods"));
