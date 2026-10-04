import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

/** Resets the test database and storage, and makes sure fixtures exist. */
export default async function setup() {
  const root = path.resolve(__dirname, "..");
  const fixtures = path.join(root, "tests/fixtures/generated");
  if (!fs.existsSync(path.join(fixtures, "sample.pdf"))) {
    execFileSync("bash", [path.join(root, "tests/make-fixtures.sh")], { stdio: "inherit" });
  }
  fs.rmSync(path.join(root, "tests/.tmp"), { recursive: true, force: true });
  const url = process.env.TEST_DATABASE_URL ?? "postgres://swisshub:swisshub@localhost:5432/swisshub_test";
  const pg = (await import("pg")).default;
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  await c.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await c.end();
}
