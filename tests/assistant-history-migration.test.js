"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const migration = fs.readFileSync(path.join(
  __dirname,
  "../supabase/migrations/20261230110000_grant_assistant_history_service_role.sql"
), "utf8").toLowerCase();

test("assistant history grants access only to the backend service role", () => {
  assert.match(migration, /grant\s+select\s*,\s*insert\s*,\s*update\s*,\s*delete\s+on\s+table\s+public\.assistant_conversations\s*,\s*public\.assistant_messages\s+to\s+service_role\s*;/);
  assert.doesNotMatch(migration, /to\s+(?:anon|authenticated)\b/);
  assert.doesNotMatch(migration, /grant\s+all\s+on\s+table/);
});
