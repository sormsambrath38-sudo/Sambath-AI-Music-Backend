"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { buildProfessionalSongwritingGuidance } = require("../lib/professional-songwriting-guidance");

test("professional songwriting guidance includes narrative craft and non-template quality control", () => {
  const guidance = buildProfessionalSongwritingGuidance({ action: "generate_lyrics", language: "Khmer" });
  assert.match(guidance, /PROFESSIONAL WRITER'S ROOM METHOD/);
  assert.match(guidance, /NARRATIVE AND LYRIC ARCHITECTURE/);
  assert.match(guidance, /HOOK DEVELOPMENT/);
  assert.match(guidance, /TWO-PASS QUALITY CONTROL/);
  assert.match(guidance, /ANTI-TEMPLATE AND ANTI-REPETITION/);
});

test("professional guidance supports multilingual and bilingual composition without translation-first drafting", () => {
  const guidance = buildProfessionalSongwritingGuidance({ action: "companion_chat", singingLanguage: "English" });
  assert.match(guidance, /MULTILINGUAL AND BILINGUAL AUTHORSHIP/);
  assert.match(guidance, /compose natively in that language/);
  assert.match(guidance, /bilingual song/);
  assert.match(guidance, /ENGLISH LYRIC CRAFT/);
});

test("Song Description guidance is a coherent production brief and avoids invented musical facts", () => {
  const guidance = buildProfessionalSongwritingGuidance({ action: "generate_description", language: "Khmer" });
  assert.match(guidance, /PROFESSIONAL SONG DESCRIPTION — PRODUCER'S BRIEF/);
  assert.match(guidance, /arrangement entrances, drops, fills and transitions/);
  assert.match(guidance, /label suggestions as proposals/);
  assert.match(guidance, /generator-ready/);
});

test("voice guidance remains safe and avoids unsupported claims about a singer", () => {
  const guidance = buildProfessionalSongwritingGuidance({ action: "vocal_direction", language: "Khmer" });
  assert.match(guidance, /TECHNIQUE SAFETY AND REALISM/);
  assert.match(guidance, /Do not prescribe a register, range, key or technique as fact/);
});
