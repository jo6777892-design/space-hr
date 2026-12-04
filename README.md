# SPACE HR — Enterprise Multi-Tenant HR SaaS

منصة **SPACE HR** هي نظام SaaS تجاري متعدد الشركات والفروع لإدارة الموارد البشرية (الموظفين، الحضور والانصراف بالنطاق الجغرافي، الإجازات والطلبات، الرواتب، التقارير، الاشتراكات، وسجل العمليات Audit Logs)، مع دعم كامل للغة العربية (RTL) والإنجليزية (LTR)، والوضع الداكن (Dark Mode)، وتطبيق ويب تقدمي قابل للتثبيت (PWA)، وبنية جاهزة للتحويل إلى تطبيق Android و iOS عبر Capacitor.

## المتطلبات الأساسية
- Node.js 18+ و npm 9+
- مشروع Supabase (PostgreSQL + Auth + Storage + Edge Functions)
- حساب Resend (اختياري لإرسال إشعارات البريد الإلكتروني)

## التثبيت والتشغيل المحلي

```bash
# 1. تثبيت الحزم
npm install

# 2. نسخ ملف البيئة وإضافة مفاتيح Supabase (بدون Service Role Key!)
cp .env.example .env

# 3. تشغيل بيئة التطوير
npm run dev

# 4. بناء نسخة الإنتاج
npm run build
```

## تهيئة قاعدة البيانات (Supabase Migrations)
نفّذ ملفات الترحيل بالترتيب من `001` إلى `018` داخل `supabase/migrations/` عبر Supabase CLI أو SQL Editor:
```bash
supabase db push
```
- الترحيلات `001` إلى `013`: البنية الأساسية للمشروع الرئيسي (محفوظة بالكامل).
- `014_space_hr_rbac_and_multi_tenant.sql`: دور `owner`، الفروع `branches`، أجهزة `wifi_devices`، إعدادات المنصة `platform_settings`، وطلبات تسجيل الشركات.
- `015_subscriptions_and_plans.sql`: الباقات `subscription_plans`، اشتراكات الشركات، المدفوعات، وحد الموظفين.
- `016_fawry_features_requests_docs_geofence.sql`: طلبات HR، مستندات الموظفين، أرصدة الإجازات، والتحقق الجغرافي للحضور.
- `017_audit_logs_and_security_hardening.sql`: سجل العمليات غير القابل للتعديل `audit_logs` وتشديد سياسات RLS.
- `018_owner_setup_and_saas_rpcs.sql`: تهيئة المالك الأول لمرة واحدة، وتسجيل الشركات ومراجعتها.

## تهيئة المالك الأول (Owner Setup)
1. افتح التطبيق بعد تشغيل الترحيلات.
2. سيظهر تبويب **تهيئة المالك الأول (Initial Owner Setup)** تلقائيًا طالما لم يتم إنشاء أي مالك.
3. أدخل بياناتك وأنشئ الحساب — بعد إتمام التهيئة يُغلق هذا التبويب نهائيًا على مستوى قاعدة البيانات ولا يمكن تكراره.

## نشر Edge Function (Resend Email)
```bash
supabase secrets set RESEND_API_KEY=re_xxx MAIL_FROM="SPACE HR <no-reply@yourdomain.com>" APP_URL="https://app.yourdomain.com"
supabase functions deploy send-leave-email
```

## الوثائق والتقارير المرفقة
- `docs/COMPARISON_FAWRY_VS_SPACEHR.md`
- `docs/SECURITY_AUDIT_REPORT.md`
- `docs/RBAC_AND_ROLES_REPORT.md`
- `docs/MULTI_TENANT_SUBSCRIPTIONS_REPORT.md`
- `docs/PWA_AND_MOBILE_INSTALL_GUIDE.md`
- `docs/FEATURES_STATUS.md`
