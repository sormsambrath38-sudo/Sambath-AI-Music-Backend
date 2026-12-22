"use strict";

function summarizeAdminSecurityEvents(events = []) {
  if (!Array.isArray(events)) throw new TypeError("events must be an array");
  const denied = events.filter((event) => String(event?.event_type || "") === "admin_access_denied");
  const granted = events.filter((event) => String(event?.event_type || "") === "admin_access_granted");
  const deniedIps = new Set(denied.map((event) => String(event?.ip_address || "").trim()).filter(Boolean));
  return {
    total_events: events.length,
    denied_attempts: denied.length,
    granted_admin_requests: granted.length,
    unique_denied_ips: deniedIps.size
  };
}

function buildAdminSecurityWarnings(events = []) {
  const summary = summarizeAdminSecurityEvents(events);
  const warnings = [];
  if (summary.denied_attempts >= 5) {
    warnings.push({
      severity: "warning",
      message: summary.denied_attempts + " denied Admin access attempts appear in the latest 200 audit events. Review the event list and confirm whether the attempts are expected."
    });
  }
  if (summary.unique_denied_ips >= 3) {
    warnings.push({
      severity: "warning",
      message: summary.unique_denied_ips + " distinct IP addresses appear in denied Admin access events. Review for unusual access patterns."
    });
  }
  return warnings;
}

function buildAdminSystemChecks(config = {}) {
  const checks = [
    {
      ok: Boolean(config.supabaseConfigured),
      label: "Supabase backend configuration",
      detail: config.supabaseConfigured ? "Supabase server connection settings are present." : "Supabase server connection settings are missing. Authenticated features cannot operate.",
      severity: config.supabaseConfigured ? "success" : "critical"
    },
    {
      ok: Boolean(config.musicProviderConfigured),
      label: "Music generation provider",
      detail: config.musicProviderConfigured ? "The configured music generation API URL is present. Provider health still requires a live health check." : "The music generation provider URL is not configured. New music generation cannot start.",
      severity: config.musicProviderConfigured ? "success" : "warning"
    },
    {
      ok: Boolean(config.heartmulaConfigured),
      label: "HeartMuLa API provider",
      detail: config.heartmulaConfigured ? "HeartMuLa API credentials are configured on the server. Provider account availability still requires a live API check." : "HeartMuLa API key is not configured. Song generation is safely disabled until the owner adds the key.",
      severity: config.heartmulaConfigured ? "success" : "warning"
    },
    {
      ok: Boolean(config.heartmulaConfigured),
      label: "HeartMuLa API configuration",
      detail: config.heartmulaConfigured ? "The HeartMuLa API key is configured. Provider account plan, credits and live availability still require a separate check." : "HeartMuLa is not configured. New HeartMuLa song generation is disabled until the owner adds an API key and confirms an eligible plan.",
      severity: config.heartmulaConfigured ? "success" : "warning"
    },
    {
      ok: Boolean(config.userAiConfigured),
      label: "User AI Assistant",
      detail: config.userAiConfigured ? "User AI Assistant credentials and model settings are configured." : "User AI Assistant is disabled until its separate provider URL, key and model are configured.",
      severity: config.userAiConfigured ? "success" : "info"
    },
    {
      ok: Boolean(config.adminAiConfigured),
      label: "Admin AI Finance Assistant",
      detail: config.adminAiConfigured ? "Admin AI Finance Assistant credentials and model settings are configured separately from User AI." : "Admin AI Finance Assistant is disabled until its separate provider URL, key and model are configured.",
      severity: config.adminAiConfigured ? "success" : "info"
    },
    {
      ok: Boolean(config.auditTableReady),
      label: "Admin security audit storage",
      detail: config.auditTableReady ? "The server can read the Admin security audit table." : "The Admin security audit table is unavailable. Audit history cannot be confirmed.",
      severity: config.auditTableReady ? "success" : "warning"
    }
  ];
  return checks;
}

module.exports = { summarizeAdminSecurityEvents, buildAdminSecurityWarnings, buildAdminSystemChecks };
