-- 030: cashier role (enum values must be committed before they are used; wiring is in 031)
alter type public.app_role add value if not exists 'cashier';
