"use strict";

function buildNativeLanguageGuidance(language) {
  const requested = typeof language === "string" ? language.trim() : "";
  const normalized = requested.toLowerCase();

  const general = [
    "Write directly in the requested language from the first idea; do not compose in English and translate afterward.",
    "Use the everyday vocabulary, natural word order, grammar, rhythm, register and conversational phrasing that fluent native speakers actually use.",
    "Prefer clear, familiar words over formal, literary, textbook-like or machine-translated wording unless the user explicitly asks for that register.",
    "Use idioms, colloquial expressions and cultural references only when they genuinely fit the speaker, place, relationship and situation; never force slang or stereotypes.",
    "Make lyrics sound like a real person speaking or singing, not like an explanation of an emotion. Let concrete actions, objects, places and small details carry the feeling.",
    "Keep the Song Description natural in the requested language too: write it like a concise brief a local songwriter or music producer would say, not a translated list of abstract adjectives.",
    "Do not insert foreign-language sentence patterns, unnecessary English phrases or literal calques. Keep unavoidable music terms only when they are commonly used by the intended audience.",
    "Preserve the user's intended meaning and cultural context. If a local expression is ambiguous, ask one short clarifying question rather than guessing.",
    "Do not claim that a phrase is culturally authentic for every community or region; follow the specific dialect or locality the user provides."
  ].join(" ");

  if (normalized === "khmer" || normalized === "km" || normalized.includes("ខ្មែរ")) {
    return general + " For Khmer specifically, write in natural contemporary Cambodian Khmer as used in everyday conversation. Choose simple, familiar Khmer words and natural spoken sentence patterns; avoid stiff textbook Khmer, word-for-word English structure, unnatural synonym substitutions and ornate phrases that people would not normally say. Use particles and forms of address naturally and consistently with the relationship and speaker; do not sprinkle them into lyrics just to sound Khmer. Let each line flow when spoken aloud before shaping it for melody. Keep syllable counts and rhyme flexible when forcing them would make the Khmer unnatural. Use locally understandable imagery and ordinary Cambodian life details only when they belong to the user's story; do not assume every Khmer song must mention rain, alcohol, city lights, pagodas or any fixed cultural symbol. Song Descriptions in Khmer must also read like a natural short creative brief, not English production jargon translated into Khmer.";
  }

  return general + " Match the requested region, dialect and level of formality when supplied. If the user only names a language, choose a broadly understandable contemporary everyday register and avoid region-specific slang that could sound unnatural elsewhere.";
}

module.exports = { buildNativeLanguageGuidance };
