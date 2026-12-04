# دليل تثبيت SPACE HR كتطبيق (PWA) وتجهيزه لـ Android و iOS

## أولاً: تثبيت SPACE HR على الهاتف (PWA)
### على هواتف Android (Chrome / Edge):
1. افتح رابط منصة SPACE HR في متصفح Chrome.
2. اضغط على زر **تثبيت التطبيق (Install App)** داخل القائمة الجانبية أو صفحة الإعدادات، أو اختر **Install app** من قائمة المتصفح (⋮).
3. سيظهر التطبيق على الشاشة الرئيسية بأيقونة **SPACE HR** ويفتح في نافذة مستقلة تماماً (`display: standalone`) بدون شريط المتصفح.

### على هواتف iPhone / iPad (Safari):
1. افتح رابط SPACE HR في متصفح **Safari**.
2. اضغط على أيقونة **المشاركة (Share)** أسفل الشاشة.
3. اختر **إضافة إلى الشاشة الرئيسية (Add to Home Screen)** ثم اضغط **Add**.

### ما يعمل Offline وما يتطلب إنترنت:
- **يعمل Offline**: هيكل التطبيق الثابت، الشعار، وصفحة `offline.html` التوضيحية.
- **يتطلب اتصال إنترنت**: تسجيل الدخول، بيانات الموظفين، الحضور والانصراف، الإجازات، والرواتب (لضمان عدم تخزين بيانات حساسة أو جلسات في Cache غير آمن).

## ثانياً: خطوات بناء تطبيق Android و iOS عبر Capacitor مستقبلاً
تم تجهيز `capacitor.config.ts` وفصل واجهة المستخدم عن منطق الخلفية (Supabase APIs). عند الرغبة في إصدار تطبيق متاجر (APK/AAB و IPA):
```bash
npm install @capacitor/core @capacitor/cli @capacitor/android @capacitor/ios
npm run build
npx cap add android
npx cap add ios
npx cap sync
npx cap open android   # لبناء APK/AAB عبر Android Studio
npx cap open ios       # لبناء IPA عبر Xcode
```
