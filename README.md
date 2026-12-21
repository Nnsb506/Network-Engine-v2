# Network-Engine-v2 | محاكي شبكات تفاعلي ثنائي الأبعاد

محاكي شبكات تعليمي خفيف يعمل في المتصفح (ومصمم ليكون مناسبًا للآيباد والجوال والكمبيوتر)، يهدف إلى تبسيط أساسيات هندسة الشبكات لطلاب CCNA والمبتدئين والفنيين، بدون تعقيد الأدوات المكتبية الثقيلة.

## 🔗 روابط مباشرة
- **تطبيق المحاكي (الواجهة):** https://nnsb506.github.io/Network-Engine-v2/
- **صفحة الاختبارات والمختبر النصي (84 اختبارًا آليًا):** https://nnsb506.github.io/Network-Engine-v2/tests.html

## 🎯 الهدف من المشروع
أغلب المحاكيات إما ثقيلة وتعمل على الحاسوب فقط (مثل Packet Tracer)، أو نصية بالكامل وغير مشجعة للمبتدئ. هذا المشروع يفصل "المحرك المنطقي" عن "الواجهة الرسومية":
- واجهة 2D بسيطة بالنقر واللمس (مكتب + راكات + طوبولوجيا وكابلات).
- محرك شبكات حقيقي يتحقق من الإعدادات ويعطي **رسائل فشل تعليمية دقيقة** (مثل `VLAN_MISMATCH`، `NO_RETURN_ROUTE`، `ACL_DENIED`، `ROUTING_LOOP`) مع تلميح لكيفية الإصلاح.
- يعمل بدون إنترنت وبدون مكتبات خارجية (Vanilla JavaScript / HTML / CSS).

## ✨ الميزات الحالية
### المحرك (`engine.js`) — بدون DOM
- الأجهزة: PC، سويتش L2، سويتش L3، راوتر.
- المنافذ: Access / Trunk، Allowed/Native VLAN، Routed Ports (`no switchport`) على L3، إدارة Up/Down، Port Security.
- الطبقة الثانية: VLAN، التبديل، جدول MAC، STP (انتخاب Root، Blocking، BPDU Guard، كشف Broadcast Storm).
- الطبقة الثالثة: SVI، تفعيل/تعطيل `ip routing`، Static Routes، Longest Prefix Match، كشف حلقات التوجيه، مسار العودة.
- DHCP: Pools، Exclusions، Bindings، Relay عبر `ip helper-address`.
- ACL: Standard و Extended (Numbered/Named)، تطبيق In/Out على المنافذ وSVIs، `established`، عدّاد المطابقات، Implicit Deny.
- CLI: محاكي أوامر بأسلوب Cisco IOS مع `running-config` و `startup-config` و `reload` وحفظ/تحميل JSON.
- أدوات تشخيص: `ping`، `telnet`، `show` متعددة.

### الواجهة (`index.html`, `ui.js`, `style.css`)
- شاشة بداية → مكتب (3 أجهزة PC) → راك/ركات لإضافة الأجهزة.
- لوحة جهاز مركزية قابلة للسحب والتحكم بإعدادات الجهاز أو الطرفية.
- عرض طوبولوجيا (Topology View) مع كابلات ملونة (أخضر/أحمر متقطع/برتقالي) حسب حالة الرابط واكتشاف عدم التطابق.
- حفظ تلقائي للمشروع في `localStorage`.
- تصميم عربي RTL، وضع داكن/فاتح، مناسب للمس والآيباد.

### الاختبارات (`tests.html`, `tests.js`)
- 84 اختبارًا آليًا تغطي المحرك وCLI والـ DHCP وACL وSTP والمنافذ الموجهة، مع مختبر تدريبي تفاعلي.

## 🏗️ البنية
```text
net-sim/
├── index.html   # الواجهة
├── style.css    # التنسيق
├── ui.js        # منطق العرض والتفاعل
├── engine.js    # المحرك (بدون DOM) ومصدَّر عبر window.NetEngine
├── tests.html   # صفحة الاختبارات
└── tests.js     # 84 اختبارًا + Practice Lab
