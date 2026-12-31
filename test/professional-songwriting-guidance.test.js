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


test("vocal direction provides actionable section-level technique choices and safety", () => {
  const result = buildProfessionalSongwritingGuidance({ language: "Khmer", action: "vocal_direction" });
  assert.match(result, /VOCAL TECHNIQUE DIRECTOR/);
  assert.match(result, /chest voice, head voice, mix or light falsetto/);
  assert.match(result, /breath plan/);
  assert.match(result, /articulation and diction/);
  assert.match(result, /TECHNIQUE SAFETY AND REALISM/);
  assert.match(result, /Never tell a singer to force a high note/);
  assert.match(result, /comfortable alternative/);
});

test("companion chat receives actionable vocal direction while lyric-only generation stays focused", () => {
  const chat = buildProfessionalSongwritingGuidance({ language: "Khmer", action: "companion_chat" });
  assert.match(chat, /VOCAL TECHNIQUE DIRECTOR/);
  assert.match(chat, /exact section or lyric-line anchors/);
  const lyrics = buildProfessionalSongwritingGuidance({ language: "Khmer", action: "generate_lyrics" });
  assert.doesNotMatch(lyrics, /VOCAL TECHNIQUE DIRECTOR/);
});

test("unified companion chat routes requests across songwriting, vocal and production skills", () => {
  const result = buildProfessionalSongwritingGuidance({ language: "Khmer", action: "companion_chat" });
  assert.match(result, /UNIFIED AI CHAT SKILL ROUTER/);
  assert.match(result, /Songwriter for concepts, titles, stories and complete original lyrics/);
  assert.match(result, /Vocal Director for section-by-section register, tone, onset, breath/);
  assert.match(result, /Music Producer for genre, groove, tempo, instrumentation/);
  assert.match(result, /Song Description Specialist/);
  assert.match(result, /Do not expose internal skill names or routing logic/);
  assert.match(result, /Do not force the user to select a mode/);
  assert.match(result, /do not overwrite source fields/);
  assert.doesNotMatch(
    buildProfessionalSongwritingGuidance({ language: "Khmer", action: "generate_lyrics" }),
    /UNIFIED AI CHAT SKILL ROUTER/
  );
});

test("companion chat includes a Khmer heartbreak profile without glorifying alcohol", () => {
  const result = buildProfessionalSongwritingGuidance({ language: "Khmer", action: "companion_chat" });
  assert.match(result, /HEARTBREAK \/ LATE-NIGHT DRINKING BALLAD PROFILE/);
  assert.match(result, /controlled breath/);
  assert.match(result, /never present heavy drinking as a real cure/);
  assert.match(result, /Do not automatically reuse rain, bars, whiskey/);
});

test("companion chat includes original motivational Khmer rap and pop-rock craft guidance", () => {
  const result = buildProfessionalSongwritingGuidance({ language: "Khmer", action: "companion_chat" });
  assert.match(result, /MOTIVATIONAL KHMER RAP \/ POP-ROCK PROFILE/);
  assert.match(result, /varied cadence/);
  assert.match(result, /short, chantable central statement/);
  assert.match(result, /half-time or stripped-back bridge/);
});

test("companion chat includes respectful original Chapei fusion rap guidance", () => {
  const result = buildProfessionalSongwritingGuidance({ language: "Khmer", action: "companion_chat" });
  assert.match(result, /KHMER CHAPEI FUSION RAP PROFILE/);
  assert.match(result, /Chapei Dang Veng/);
  assert.match(result, /Khmer flute, ranat ek and electric guitar/);
  assert.match(result, /without imitating VannDa's or Master Kong Nay's distinctive voice/);
  assert.match(result, /clone an artist's voice/);
});

test("Khmer creative reference profiles are scoped to the unified chat, not generic lyric generation", () => {
  const result = buildProfessionalSongwritingGuidance({ language: "Khmer", action: "generate_lyrics" });
  assert.doesNotMatch(result, /HEARTBREAK \/ LATE-NIGHT DRINKING BALLAD PROFILE/);
  assert.doesNotMatch(result, /MOTIVATIONAL KHMER RAP \/ POP-ROCK PROFILE/);
  assert.doesNotMatch(result, /KHMER CHAPEI FUSION RAP PROFILE/);
});

test("creative actions discover a unique song identity and signature listener moment", () => {
  for (const action of ["generate_lyrics", "companion_chat", "song_blueprint", "generate_description"]) {
    const result = buildProfessionalSongwritingGuidance({ language: "Khmer", action });
    assert.match(result, /distinct artistic work with its own emotional fingerprint/);
    assert.match(result, /DISCOVER THE SONG'S SIGNATURE MOMENT/);
    assert.match(result, /chorus must always be the most memorable section/);
  }
});

test("adaptive structure explicitly avoids forcing identical section templates", () => {
  const result = buildProfessionalSongwritingGuidance({ language: "Khmer", action: "companion_chat" });
  assert.match(result, /ADAPTIVE STRUCTURE/);
  assert.match(result, /Do not force a pre-chorus or bridge/);
  assert.match(result, /same line counts/);
  assert.match(result, /ANTI-TEMPLATE AND ANTI-REPETITION/);
  assert.match(result, /same crescendo-to-belting arc/);
});

test("Song Description adapts vocal and production directions without inventing exact musical facts", () => {
  const result = buildProfessionalSongwritingGuidance({ language: "Khmer", action: "generate_description" });
  assert.match(result, /ADAPTIVE SONG DESCRIPTION/);
  assert.match(result, /never invent precise musical facts as if verified/);
  assert.match(result, /SECTION-SPECIFIC VOCAL AND ARRANGEMENT MAP/);
  assert.match(result, /CREATIVE SELF-REVIEW BEFORE RESPONDING/);
});

test("lyrics generation receives anti-template guidance without forcing a production prompt", () => {
  const result = buildProfessionalSongwritingGuidance({ language: "Khmer", action: "generate_lyrics" });
  assert.match(result, /LYRIC CRAFT AND LISTENER CONNECTION/);
  assert.match(result, /hook is not generic/);
  assert.doesNotMatch(result, /SONG DESCRIPTION OUTPUT CHECKLIST/);
});


test("Simple and Professional response modes have distinct, explicit output behavior", () => {
  const { buildAssistantResponseDetailGuidance } = require("../lib/professional-songwriting-guidance");
  const simple = buildAssistantResponseDetailGuidance("simple");
  const professional = buildAssistantResponseDetailGuidance("professional");
  assert.match(simple, /RESPONSE DETAIL: SIMPLE MODE/);
  assert.match(simple, /everyday language/);
  assert.match(simple, /Never reduce the quality, originality, singability or emotional depth/);
  assert.match(professional, /RESPONSE DETAIL: PROFESSIONAL MODE/);
  assert.match(professional, /section-by-section vocal delivery and technique/);
  assert.match(professional, /signature moment/);
  assert.match(professional, /Separate confirmed facts from creative proposals/);
  assert.notEqual(simple, professional);
});

test("unknown response detail safely defaults to Simple Mode", () => {
  const { buildAssistantResponseDetailGuidance } = require("../lib/professional-songwriting-guidance");
  assert.match(buildAssistantResponseDetailGuidance("unknown"), /RESPONSE DETAIL: SIMPLE MODE/);
  assert.match(buildAssistantResponseDetailGuidance(undefined), /RESPONSE DETAIL: SIMPLE MODE/);
});
