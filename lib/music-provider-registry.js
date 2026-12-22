"use strict";

// Provider capability/readiness registry. No external provider calls are made here.
const PROVIDERS = Object.freeze({
  ace_step: Object.freeze({ id: "ace_step", displayName: "ACE-Step", integration: "existing_backend", supportsAsyncJobs: true, supportsLyricsInput: true, supportsInstrumental: true }),
  heartmula: Object.freeze({ id: "heartmula", displayName: "HeartMuLa", integration: "planned_adapter", supportsAsyncJobs: null, supportsLyricsInput: true, supportsInstrumental: null }),
  suno: Object.freeze({ id: "suno", displayName: "Suno", integration: "official_partner_access_required", supportsAsyncJobs: null, supportsLyricsInput: null, supportsInstrumental: null })
});

function getMusicProviderReadiness(env = process.env) {
  const selected = String(env.MUSIC_PROVIDER || "ace_step").trim().toLowerCase();
  const aceConfigured = Boolean(String(env.ACE_STEP_API_URL || "").trim());
  return {
    selected_provider: selected,
    providers: Object.values(PROVIDERS).map(provider => {
      if (provider.id === "ace_step") return { ...provider, configured: aceConfigured, selectable: aceConfigured, status: aceConfigured ? "configured_existing_integration" : "missing_configuration" };
      if (provider.id === "suno") return { ...provider, configured: false, selectable: false, status: "awaiting_verified_official_partner_contract" };
      return { ...provider, configured: false, selectable: false, status: "adapter_not_implemented" };
    })
  };
}

module.exports = { PROVIDERS, getMusicProviderReadiness };
