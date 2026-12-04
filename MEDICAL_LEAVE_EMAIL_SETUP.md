# Medical leave certificates and email notifications

## What is included
- A private Supabase Storage bucket named `medical-certificates`.
- PDF, JPG, and PNG uploads up to 5 MB.
- Employees can upload a certificate with a sick-leave request. HR can open it through a short-lived signed URL.
- HR configures the notification recipient in the Leaves page.
- The `send-leave-email` Edge Function creates in-app notifications and sends email through Resend when configured.

## One-time email setup
The Edge Function is deployed, but outbound email requires a Resend account and a verified sender domain/address.

In Supabase Dashboard → Project Settings → Edge Functions → Secrets, add:
- `RESEND_API_KEY`: the API key from Resend.
- `MAIL_FROM`: a sender address verified in Resend, for example `HR System <notifications@your-verified-domain.com>`.
- Optional `APP_URL`: the deployed HR3 URL.

Do not put these values in frontend code, GitHub files, or chat messages. After setting the secrets, HR should open the Leaves page and save the HR notification email address in the dedicated field. Test a request with a non-sensitive sample file before using real employee medical records.

## Account access
There is no public self-sign-up form. HR adds an authorized email in Employees → Authorize User. The matching user account must then be created in Supabase Auth and email-confirmed; on first sign-in, the app claims the pending invitation and creates the employee profile.
