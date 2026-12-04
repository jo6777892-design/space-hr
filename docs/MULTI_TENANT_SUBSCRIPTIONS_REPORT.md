# تقرير الشركات والاشتراكات — Multi-Tenant & Subscriptions Report

## عزل البيانات متعدد الشركات والفروع
- تعتمد جميع الجداول الأساسية والتشغيلية على `company_id` و`branch_id`.
- تُفرض الحدود داخل PostgreSQL عبر `current_company_id()`, `current_branch_id()`, و`is_platform_owner()` في سياسات RLS، فلا يمكن تجاوز العزل بتعديل الطلبات من المتصفح أو API.

## دورة تسجيل الشركات
1. يقدم العميل طلب إنشاء شركة من تبويب **تسجيل شركة جديدة** (`submit_company_registration`).
2. يراجع **OWNER** الطلب من لوحة إدارة المنصة (`PlatformOwnerPage`) ويوافق أو يرفض (`review_company_registration`).
3. عند الموافقة: يتم تلقائياً إنشاء الشركة (`companies`)، الفرع الرئيسي (`branches`)، اشتراك تجريبي 14 يوماً (`company_subscriptions`)، ودعوة مسؤول الشركة الأول (`company_invitations`).

## الباقات والاشتراكات
- الباقات الافتراضية: **Starter** (25 موظف)، **Business** (150 موظف، 5 فروع)، **Enterprise** (1000 موظف، 50 فرع) مع تسعير شهري وسنوي.
- يتم التحقق تلقائياً من حد الموظفين عبر Trigger `trg_check_company_employee_limit` عند إضافة أو تفعيل موظف.
- جاهزية الدفع: يدعم جدول `company_subscriptions` و`subscription_payments` حقل `payment_provider` (`manual`, `stripe`, `paymob`, `fawry_pay`) لإضافة بوابة الدفع مستقبلاً دون تغيير بنية قاعدة البيانات.
