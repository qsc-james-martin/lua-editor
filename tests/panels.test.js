import assert from "node:assert/strict";
import { test } from "node:test";
import { debugText } from "../editor/panels.js";

test("debug formatting separates timestamps without duplicating existing whitespace", () => {
  const time = "2026-12-10T13:33:07.194";
  assert.equal(debugText([`${time}Tick 069`, `${time}\tTick 070`, `${time} Tick 071`, `${time}Zone 1`]),
    `${time}\tTick 069\n${time}\tTick 070\n${time} Tick 071\n${time}\tZone 1`);
});

test("debug formatting preserves multiline, mixed characters, duplicates and hex", () => {
  const entries = ["first\n  second", "Tick\u2420065", "same", "same", "54 69 63 6b", "<tag> &"];
  assert.equal(debugText(entries), entries.join("\n"));
  assert.equal(debugText([]), "");
});
