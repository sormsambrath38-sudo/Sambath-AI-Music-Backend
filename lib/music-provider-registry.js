"use strict";

// Provider capability/readiness registry. No external provider calls are made here.
// Product priority is Suno first and HeartMuLa second. Neither is enabled until
// its official access, adapter contract, rights and cost are verified by the owner.
const PROVIDERS = Object.freeze({
  suno: Object.freeze({
    id: "suno",
    displayName: "Suno",
    priority: 1,
    integration: "official_partner_access_required",
    supportsAsyncJobs: null,
    supportsLyricsInput: null,
    supportsInstrumental: null
  }),
  heartmula: Object.freeze({
    id: "heartmula",
    displayName: "HeartMuLa",
    priority: 2,
    integration: "adapter_and_owner_approved_api_access_required",
    supportsAsyncJobs: null,
    supportsLyricsInput: null,
    supportsInstrumental: null
  }),
  ace_step: Object.freeze({
    id: "ace_step",
    displayName: "ACE-Step",
    priority: null,
    integration: "disabled_by_product_decision",
    supportsAsyncJobs: null,
    supportsLyricsInput: null,
    supportsInstrumental: null
  })
});

function getMusicProviderReadiness() {
  return {
    selected_provider: null,
    generation_available: false,
    preferred_order: ["suno", "heartmula"],
    providers: Object.values(PROVIDERS).map(provider => ({
      ...provider,
      configured: false,
      selectable: false,
      status: provider.id === "suno"
        ? "awaiting_verified_official_partner_access"
        : provider.id === "heartmula"
          ? "awaiting_adapter_and_owner_approved_api_access"
          : "disabled_by_product_decision"
    }))
  };
}

module.exports = { PROVIDERS, getMusicProviderReadiness };
