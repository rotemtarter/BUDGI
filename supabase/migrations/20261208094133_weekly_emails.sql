-- "Weekly emails" switch in Settings (PRD 4.10, DESIGN.md 1.10 area 4).
-- On by default; turns off the weekly Advisor digest and the data reminder.

alter table public.profiles
  add column weekly_emails_enabled boolean not null default true;

-- The user can change it; other profile columns keep their grants
grant update (weekly_emails_enabled) on public.profiles to authenticated;
