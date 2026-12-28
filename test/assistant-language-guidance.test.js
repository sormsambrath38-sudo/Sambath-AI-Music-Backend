"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { buildNativeLanguageGuidance } = require("../lib/assistant-language-guidance");

test("all requested languages receive direct-composition and anti-translation guidance", () => {
  const guidance = buildNativeLanguageGuidance("English");
  assert.match(guidance, /Write directly in the requested language/);
  assert.match(guidance, /do not compose in English and translate afterward/);
  assert.match(guidance, /everyday vocabulary/);
  assert.match(guidance, /Song Description/);
  assert.match(guidance, /avoid region-specific slang/);
});

test("Khmer receives specific everyday Cambodian language and cultural guidance", () => {
  const guidance = buildNativeLanguageGuidance("Khmer");
  assert.match(guidance, /contemporary Cambodian Khmer/);
  assert.match(guidance, /simple, familiar Khmer words/);
  assert.match(guidance, /stiff textbook Khmer/);
  assert.match(guidance, /particles and forms of address naturally/);
  assert.match(guidance, /forcing them would make the Khmer unnatural/);
  assert.match(guidance, /not English production jargon translated into Khmer/);
});

test("Khmer language code receives the same native-language guidance", () => {
  assert.equal(buildNativeLanguageGuidance("km"), buildNativeLanguageGuidance("Khmer"));
});

test("other named languages receive a broadly understandable everyday register", () => {
  const guidance = buildNativeLanguageGuidance("Thai");
  assert.match(guidance, /broadly understandable contemporary everyday register/);
  assert.match(guidance, /Match the requested region, dialect/);
  assert.doesNotMatch(guidance, /Cambodian Khmer/);
});
