-- Draft only: owner-approved pilot price for one generated vocal song.
-- This configures the SAMBATH wallet price; it does NOT represent HeartMuLa provider credits or USD.
-- This migration is not applied to production by this PR.
insert into public.credit_cost_rules (credit_type, credits_per_unit, is_enabled, updated_at, updated_by)
values ('generation', 10, true, now(), null)
on conflict (credit_type) do update
set credits_per_unit = excluded.credits_per_unit,
    is_enabled = true,
    updated_at = now(),
    updated_by = null;
