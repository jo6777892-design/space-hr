# تقرير المراجعة الأمنية — SPACE HR Security Audit Report

## 1. الثغرات والمشكلات المكتشفة وطريقة معالجتها

| # | الثغرة / المشكلة | الخطورة | المعالجة المنفذة |
|---|---|---|---|
| 1 | عدم وجود عزل بين الشركات والفروع في بعض استعلامات القراءة (`employees`, `attendance_logs`) | **عالية (High)** | استبدال السياسات بسياسات `*_select_scoped` في `017_audit_logs_and_security_hardening.sql` لتقييد الموظف بسجله، والمدير بفرعه، وHR/Owner بالشركة فقط. |
| 2 | إمكانية تعرّض تصدير CSV لهجوم CSV Formula Injection (`=`, `+`, `-`, `@`) | **متوسطة (Medium)** | تحديث `exportCsv.ts` لإضافة بادئة `'` لأي خلية تبدأ برموز الصيغ. |
| 3 | عرض صفحات غير مصرح بها في القائمة الجانبية بالواجهة الأمامية | **متوسطة (Medium)** | إضافة `src/config/rbac.ts` وفرض التصفية في `Layout.tsx` وحارس المسارات في `App.tsx`. |
| 4 | غياب سجل عمليات غير قابل للتعديل (Audit Logs) | **عالية (High)** | إنشاء جدول `audit_logs` بدون سياسات `UPDATE` أو `DELETE` للمستخدمين، مع Triggers تلقائية للرواتب والأدوار والإجازات والشركات (`017`). |
| 5 | عدم وجود آلية Setup محمية للأونر الأول | **حرج (Critical)** | إنشاء `platform_settings` وRPC `complete_initial_owner_setup` بقفل صف (`FOR UPDATE`) بدون أي كلمات مرور ثابتة في الكود (`018`). |
| 6 | تخزين بيانات حساسة في Service Worker Cache | **عالية (High)** | تهيئة `public/sw.js` لتجاهل جميع مسارات Supabase (`/rest/`, `/auth/`, `/storage/`, `/functions/`) وعدم تخزين أي بيانات موظفين أو رواتب أو جلسات. |
| 7 | ثغرات تصعيد الصلاحيات (`role` self-escalation) | **حرج (Critical)** | تحديث `prevent_profile_privilege_escalation()` لمنع أي مستخدم من تغيير دوره أو `company_id` بنفسه أو منح دور `owner` أو `hr`. |

## 2. الأسرار والإعدادات (Secrets & Configuration)
- لا توجد أي مفاتيح سرية (`SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`) في الكود أو في Frontend.
- تم توفير `.env.example` خالٍ من الأسرار الحقيقية.

## 3. اختبارات الأمان المنفذة وما يحتاج بيئة إنتاجية
- **تم التحقق عملياً داخل البيئة**: فحص سلامة بناء ملفات SQL، التحقق من عدم وجود أسرار في الكود، اختبار منطق CSV Formula Injection، وفحص صلاحيات `rbac.ts` ومحتوى `sw.js`.
- **يتطلب التنفيذ في بيئة Supabase الفعلية**: تشغيل الاختبارات الحية لسياسات RLS عبر أدوار مختلفة بعد تنفيذ `supabase db push`، وتفعيل HTTPS وSecurity Headers (CSP, X-Frame-Options, HSTS) على مزود الاستضافة (Vercel / Cloudflare / Nginx)، وتفعيل Rate Limiting من لوحة تحكم Supabase Auth.
