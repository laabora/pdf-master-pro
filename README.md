# PDF Master Pro

محرر وقارئ PDF احترافي يشتغل في المتصفح بالكامل: فتح، قراءة، بحث، تحرير، وحفظ ملف PDF حقيقي.
مفيش سيرفر، مفيش حساب، مفيش اشتراك. كل الملفات بتتفتح وتتحفظ على جهاز المستخدم.

النسخة المنشورة: https://laabora.github.io/pdf-master-pro/

## اللي شغال فعلًا

**الملفات**
- فتح ملفات PDF من الموبايل أو الكمبيوتر (اختيار ملف أو سحب وإفلات)، وأكثر من ملف مرة واحدة.
- فتح ملفات محمية بكلمة سر (لو المستخدم عارفها).
- إنشاء ملف جديد فارغ، إضافة صفحات فاضية.
- دمج: إضافة ملف PDF تاني لنفس المستند.
- تقسيم: كل صفحة في ملف، أو نطاقات (1-3, 4, 5-8) → ZIP.
- ترتيب الصفحات، حذف، تدوير 90°، تكرار.
- إنشاء PDF من صور، وتصدير الصفحات كصور (PNG/JPEG بدقة مختارة) → ZIP.
- استخراج النصوص (TXT) واستخراج الصور المدمجة (ZIP).

**القراءة**
- عرض كل الصفحات مع تحميل تدريجي (ملفات كبيرة بتشتغل).
- تكبير/تصغير/ملاءمة، صفحة واحدة أو صفحتين، وضع ليلي (عكس ألوان الصفحة).
- بحث في النص العربي والإنجليزي مع تظليل النتائج والتنقل بينها.
- حفظ آخر صفحة وفتحها تاني، واستعادة آخر جلسة تحرير بعد إغلاق المتصفح.

**التحرير**
- نص بأي مكان: خط، حجم، لون، شفافية، تحريك، تكبير، تدوير.
- قلم جاف، رصاص، هايلايتر، ممحاة، تسطير، شطب.
- أشكال: مستطيل، دائرة، خط، سهم (مع تعبئة أو بدون).
- توقيع إلكتروني (لوحة رسم).
- ملاحظات لاصقة.
- أداة «تغطية» لمحو نص موجود ثم الكتابة فوقه (الطريقة المعتمدة لتعديل نص جاهز).
- تحديد أي عنصر → تحريك، تحجيم، تدوير، تكرار، حذف، «للمقدمة».
- Undo/Redo لكل أدوات التحرير.
- كل الأدوات بتشتغل باللمس والماوس والقلم الإلكتروني (Pointer Events + pointerType).

**Color Studio**
- عجلة ألوان تفاعلية، سلايدرات: درجة اللون، التشبع، السطوع، شدة اللون، الشفافية.
- إدخال HEX و RGB و HSL.
- معاينة مباشرة أثناء التعديل، ألوان أخيرة، ألوان مفضلة، درجات جاهزة.
- نفس اللون بيشتغل في النص والقلم والتظليل والأشكال، وبيتذكر آخر إعدادات.

**الحفظ والتصدير**
- تصدير PDF حقيقي عبر pdf-lib: النص الأصلي بيفضل نص قابل للبحث والتحديد، والتعديلات بتترسم فوقه كطبقة.
- النص المضاف بيترسم بدقة عالية (3× افتراضي) عشان العربي يطلع صح.
- أرقام صفحات، علامة مائية، ضغط (تحويل الصفحات لصور JPEG).
- مشاركة الملف (Web Share API) أو تنزيل، وطباعة، وتنزيل النسخة الأصلية قبل التعديل.
- حفظ تلقائي للمستند كامل (مع الملف الأصلي) في IndexedDB على الجهاز.

**OCR**
- قراءة النص من الصفحات المصوّرة (عربي + إنجليزي) عبر tesseract.js.
- بيتحمّل عند أول استخدام من CDN، فمحتاج إنترنت أول مرة.

## اللي مش موجود (بصراحة)

- **إضافة كلمة سر / تشفير الملف**: pdf-lib مش بتعمل تشفير AES، ومفيش مكتبة تشفير PDF مفتوحة بتشتغل في المتصفح بشكل موثوق. مفيش زرار شكله بيحمي وهو مش بيحمي. (إزالة كلمة سر من ملف مفتوح شغالة: بتصدّر نسخة جديدة بدون تشفير.)
- **تعديل النص الموجود جوه الملف مباشرة**: مش متاح لأي محرر ويب حقيقي؛ الحل المستخدم هو التغطية + كتابة نص جديد فوقه.
- **فتح من Google Drive**: محتاج OAuth وتسجيل تطبيق عند جوجل — خطوة لاحقة.
- **ضغط الملفات النصية**: الضغط بيعمل على الملفات المصوّرة (تحويل لصور). للملفات النصية ممكن يكبر الحجم، والتطبيق بيقول ده وبيخيّر المستخدم.

## التشغيل محليًا

```bash
cd site
python3 -m http.server 8080
# افتح http://localhost:8080
```

لازم يشتغل من سيرفر (مش `file://`) عشان Web Workers و ES Modules.

## النشر على الويب

النسخة الحالية منشورة على GitHub Pages من الفرع `main` في مجلد `site` (مجلد الجذر في الريبو = محتوى `site`).
أي تعديل: `git add -A && git commit -m "..." && git push`، وGitHub Pages بينشر تلقائي.

## بناء تطبيق أندرويد (APK)

المشروع ويب ثابت، فأسهل طريق هو TWA أو Capacitor:

```bash
npm i -D @capacitor/cli @capacitor/core @capacitor/android
npx cap init "PDF Master Pro" com.laabora.pdfmasterpro --web-dir=site
npx cap add android
npx cap sync android
cd android && ./gradlew assembleDebug
# APK: android/app/build/outputs/apk/debug/app-debug.apk
```

ملاحظات:
- لازم HTTPS أو `localhost` (Capacitor بيستخدم `https://localhost` داخليًا، فشغال).
- التنزيل/المشاركة على أندرويد: Capacitor WebView بيدعم التنزيل؛ لو حصلت مشكلة استخدم `@capacitor/filesystem` + `@capacitor/share`.
- لتشفير كلمة السر في نسخة أندرويد ممكن استخدام مكتبة أصلية (مثلاً PDFBox-Android) — الويب مش بيدعمها.

## بناء iOS

المشروع بيشتغل في WKWebView. البناء والنشر **محتاج جهاز ماك + حساب Apple Developer**، ومش ممكن يتم من غيرهم:

```bash
npx cap add ios
npx cap sync ios
npx cap open ios   # Xcode → Signing → Run
```

## المكتبات والتراخيص

| المكتبة | الاستخدام | الترخيص |
|---|---|---|
| [PDF.js](https://mozilla.github.io/pdf.js/) 4.10 | عرض، قراءة نص، بحث | Apache-2.0 |
| [pdf-lib](https://pdf-lib.js.org/) 1.17 | إنشاء/تعديل/حفظ PDF | MIT |
| [JSZip](https://stuk.github.io/jszip/) 3.10 | ضغط الملفات الناتجة | MIT أو GPLv3 |
| [Tesseract.js](https://tesseract.projectnaptha.com/) 5.1 | OCR | Apache-2.0 |

كل المكتبات مفتوحة المصدر ومجانية، ومفيش أي خدمة مدفوعة أو اشتراك.

## بنية المشروع

```
site/
  index.html
  css/app.css
  js/app.js        # الواجهة والتحكم
  js/viewer.js     # pdf.js: عرض، تكبير، بحث
  js/annotate.js   # أدوات التحرير والرسم
  js/export.js     # بناء PDF عبر pdf-lib
  js/tools.js      # OCR، دمج/تقسيم/ضغط، استخراج، أرقام صفحات، علامة مائية
  js/color.js      # Color Studio
  js/menu.js       # قائمة الأدوات
  js/core.js       # الحالة، التخزين، السجل (Undo/Redo)
  vendor/          # PDF.js, pdf-lib, JSZip
```

## الاختبارات

`test/` فيها سكربتات Puppeteer بتشغّل التطبيق في Chrome وتختبر السيناريوهات الحقيقية
(فتح ملف، تحرير، تراجع، تصدير، ملف 40 صفحة، تدوير، دمج، ضغط، إعادة فتح الجلسة، OCR).

## تطبيق أندرويد (APK)

`downloads/pdf-master-pro.apk` (21 KB، موقّع، minSdk 24 / target 33) — تطبيق WebView يفتح نسخة الويب المنشورة،
بيدعم اختيار الملفات من الجهاز، تنزيل الملفات المصدَّرة، وزر الرجوع.

بناء نفس الـAPK من المصدر بدون Gradle:

```bash
# 1) Android SDK: build-tools 33.0.2 + platform android-33 (android.jar)
# 2) JDK 17
aapt2 compile --dir res -o build/res.zip
aapt2 link -o build/app-unsigned.apk -I android.jar --manifest AndroidManifest.xml \
    build/res.zip --java build/gen --min-sdk-version 24 --target-sdk-version 33 \
    --version-code 1 --version-name "1.0"
javac -encoding UTF-8 --release 11 -classpath android.jar -d build/classes \
    java/com/laabora/pdfmasterpro/MainActivity.java build/gen/com/laabora/pdfmasterpro/R.java
d8 --lib android.jar --min-api 24 --output build build/classes/com/laabora/pdfmasterpro/*.class
cp build/app-unsigned.apk build/app.apk && zip -j build/app.apk build/classes.dex
zipalign -f 4 build/app.apk build/app-aligned.apk
apksigner sign --ks keystore.jks --out pdf-master-pro.apk build/app-aligned.apk
```

المصدر: `android/app/` (Manifest + MainActivity + res).
