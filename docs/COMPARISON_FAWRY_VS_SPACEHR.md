# مقارنة تحليلية: Fawry HR System مقابل المشروع الأساسي (HR3 -> SPACE HR)

## 1. المميزات المشتركة
- تسجيل الدخول وإدارة الجلسات.
- لوحة تحكم بمؤشرات أداء (KPIs).
- الحضور والانصراف (Check-in / Check-out) وسجل الحضور.
- إدارة الإجازات والموافقات.
- الرواتب وكشوف المرتبات.
- الإشعارات ودعم اللغتين العربية (RTL) والإنجليزية (LTR).

## 2. مميزات Fawry HR التي تم نقلها وتطويرها في SPACE HR
- **تجربة لوحة التحكم والوصول السريع (Quick Actions Grid)** وشريط التنقل السفلي للهواتف (Mobile Bottom Nav).
- **معلومات الوردية التفاعلية (Shift Modal)** من الشاشة الرئيسية.
- **النطاق الجغرافي وأجهزة Wi-Fi (`branches.geofence_*` و `wifi_devices`)** للتحقق من موقع الحضور.
- **طلبات الموارد البشرية العامة (`hr_requests`)**: إذن، عمل إضافي، سلفة، شهادة راتب، عمل عن بُعد.
- **أرصدة الإجازات (`leave_balances`)** وتحديث كلمة المرور وإعدادات الحساب (`ProfileSettingsPage`).

## 3. مميزات المشروع الأساسي (HR3) التي تم الحفاظ عليها
- البنية الحديثة **React 18 + TypeScript + Tailwind CSS + Vite**.
- قاعدة بيانات **Supabase PostgreSQL** مع **Row-Level Security (RLS)** و **SECURITY DEFINER RPCs**.
- نظام الدعوات الآمن (`company_invitations` + `claim_my_invitation` + `create_employee_with_invitation`).
- رفع الشهادات المرضية إلى Storage Bucket خاص (`medical-certificates`) وإرسال بريد إلكتروني عبر **Supabase Edge Function + Resend**.
- تصدير التقارير إلى Excel CSV بالترميز العربي (`UTF-8 BOM`).

## 4. المشكلات البرمجية والأمنية المكتشفة في المشروعين
- **في Fawry HR**: استخدام SQLite محلي غير مناسب لـ SaaS متعدد الشركات، وعدم وجود RLS، ووجود بيانات تجريبية بكلمات مرور ضعيفة (`12345`) في التوثيق، وغياب عزل الفروع والاشتراكات.
- **في HR3 الأساسي قبل التطوير**:
  1. مقصور على شركة واحدة (`002_single_company_security.sql`) ولا يدعم Multi-Tenant SaaS أو الفروع.
  2. غياب دور `owner` وإدارة المنصة والاشتراكات.
  3. واجهة `Layout.tsx` تعرض جميع عناصر القائمة لجميع الأدوار (الاعتماد فقط على RLS).
  4. `exportCsv.ts` لم يكن يحمي من ثغرة **CSV Formula Injection**.
  5. غياب جدول `audit_logs` غير القابل للتعديل.
  6. سياسات `attendance_select_company` و`employees_select_company` كانت تتيح لأي موظف قراءة سجلات زملائه في نفس الشركة.
  7. عدم وجود الوضع الداكن (Dark Mode) أو تجهيز PWA أو Capacitor.
