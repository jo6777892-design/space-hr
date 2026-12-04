-- 026_service_role_grants_for_edge_functions.sql
-- service_role (used only server-side by Edge Functions) had no table privileges in this
-- project, so send-invite failed with "permission denied for table company_invitations"
-- (surfaced to HR as "could not send the activation link"), and send-leave-email could not
-- save notifications. Grant only what those functions use.

grant select on table public.company_invitations to service_role;
grant select on table public.companies to service_role;
grant select on table public.profiles to service_role;
grant select, insert on table public.notifications to service_role;
