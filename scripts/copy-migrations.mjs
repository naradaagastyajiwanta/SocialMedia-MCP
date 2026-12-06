// tsc does not copy .sql files, so copy them next to the compiled migrate.js.
import { cpSync } from "node:fs";

cpSync("src/store/migrations", "dist/store/migrations", { recursive: true });
