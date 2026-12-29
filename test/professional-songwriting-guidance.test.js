"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { buildProfessionalSongwritingGuidance } = require("../lib/professional-songwriting-guidance");

test("English guidance prioritizes natural spoken stress, meter and singability", () => {
  const result = buildProfessionalSongwritingGuidance({ language: "English", action: "generate_lyrics" });
  assert.match(result, /natural spoken English syntax/);
  assert.match(result, /lexical stress/);
  assert.match(result, /consonant clusters/);
  assert.match(result, /Do not invert word order/);
});

test("Mandarin guidance checks lexical tones, tone sandhi and melody intelligibility", () => {
  const result = buildProfessionalSongwritingGuidance({ singingLanguage: "Mandarin Chinese", action: "generate_lyrics" });
  assert.match(result, /idiomatic contemporary Mandarin/);
  assert.match(result, /lexical tones and tone sandhi/);
  assert.match(result, /melodic movement/);
});

test("Cantonese has distinct tone-melody guidance", () => {
  const result = buildProfessionalSongwritingGuidance({ language: "Cantonese" });
  assert.match(result, /lexical-tone and melody correspondence/);
  assert.match(result, /Do not use Mandarin grammar/);
});

test("Khmer guidance avoids forced rhyme and generic cultural imagery", () => {
  const result = buildProfessionalSongwritingGuidance({ language: "Khmer" });
  assert.match(result, /contemporary Cambodian Khmer/);
  assert.match(result, /Do not force rhyme/);
  assert.match(result, /Do not assume rain, alcohol/);
});

test("natural vocal direction is added only to relevant creative actions", () => {
  const vocal = buildProfessionalSongwritingGuidance({ language: "English", action: "vocal_direction" });
  assert.match(vocal, /NATURAL HUMAN VOCAL DIRECTION/);
  assert.match(vocal, /speech-connected phrasing/);
  assert.match(vocal, /safe, comfortable delivery/);
  const lyrics = buildProfessionalSongwritingGuidance({ language: "English", action: "generate_lyrics" });
  assert.doesNotMatch(lyrics, /NATURAL HUMAN VOCAL DIRECTION/);
});

test("Song Description actions receive a production-ready checklist", () => {
  const result = buildProfessionalSongwritingGuidance({ language: "Chinese", action: "generate_description" });
  assert.match(result, /SONG DESCRIPTION OUTPUT CHECKLIST/);
  assert.match(result, /section-by-section vocal delivery/);
  assert.match(result, /remove contradictions/);
});

test("other languages get cautious language-specific guidance rather than invented rules", () => {
  const result = buildProfessionalSongwritingGuidance({ language: "Swahili", action: "generate_lyrics" });
  assert.match(result, /LANGUAGE-SPECIFIC CRAFT/);
  assert.match(result, /avoid inventing rules/);
});
