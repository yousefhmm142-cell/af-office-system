# لوحة المدير العام — مواصفات التنفيذ (Codex)

> **اقرأ أولاً** `docs/CODEX-NEXT.md` (القواعد ولغة التصميم وطريقة التشغيل). هذا الملف يكمّله.
> **لا تبنِ صفحة جديدة.** كل ما هنا **إضافة** إلى لوحة القيادة الموجودة، تظهر حين يكون المستخدم دوره `management` (أو `super_admin`).
> **لا تحذف ولا تغيّر** ما يراه شؤون الموظفين (`hr`) الآن.

---

## 0) الوضع الحالي — افهمه قبل أن تبدأ

| الملف | ماذا فيه |
|---|---|
| `frontend/src/pages/command/CommandCenter.tsx` | اللوحة: النبض، الفلاتر، قائمة الحضور الحية، الملف السريع |
| `frontend/src/pages/command/Center.tsx` | `Decisions` (ينتظر قرارك)، `Alerts`، `WeekBrief`، `BranchMap`، `FieldNow` |
| `frontend/src/pages/command/Extras.tsx` | `TwoWeeks`، `HrFollow`، `NotesTab` |
| `backend/app/Http/Controllers/Api/CommandController.php` → `center()` | يرجّع كل بيانات العمود الجانبي في طلب واحد `GET /api/command/center` |
| `backend/app/Http/Controllers/Api/AttendanceController.php` → `boardRows()` (public) | حالة كل موظف اليوم: present/late/left/absent/leave/off/not_yet |

**مهم:** في `center()` المتغير `$canTasks` يمنع الإدارة من رؤية المهام الآن (لأن شؤون الموظفين تتابع الميدان). المدير العام يريد الآن **ملخصاً مختصراً جداً** للمهام فقط (أرقام)، **لا** قائمة الفنيين التفصيلية «الفنيون الآن». انتبه للفرق.

**الطريقة:** أضف مفتاحاً جديداً واحداً في رد `center()` اسمه `gm` يُحسب **فقط** إذا كان الدور `management` أو `super_admin`، وإلا يكون `null`. كل الأقسام أدناه تقرأ من `gm`.

---

## 1) أين البيانات الخام (حتى لا تخترع)

### تقرير التوليد اليومي — جدول `generation_reports`
- الأعمدة: `branch_id, report_date, status (draft|submitted|approved|returned), figures (JSON)`.
- `figures.fuel[]`: لكل نوع وقود `{ fuelTypeId, openingBalance, receivedQty, closingBalance, consumption }` (باللتر).
- `figures.generators[]`: لكل مولد `{ generatorId, didRun (bool), runs:[{start,end}], loadUnit:"A", loads:[3 قراءات أمبير], bandLoads:[...], temperatureC, oilPressure, runHours }`.
- `figures.maintenance[]`: صيانات ذلك اليوم.

### المولدات — جدول `generation_generators`
- `id, branch_id, name, capacity_kva, liters_per_hour, is_active`.

### جدول الصيانة
- `BranchSetupController::plan($branchId)` يرجّع الخطة، مثلاً `oil_filter: {hours:250}`, `battery: {days:60}`.
- **الحساب موجود جاهزاً في الواجهة:** `frontend/src/pages/generation/maintenance.ts` → `maintenanceSchedule(generatorId, reports, settings, today)` يرجّع `DueItem[]` بحالة `ok|soon|due|unknown`. **انقل نفس المنطق حرفياً إلى PHP** (خدمة جديدة `app/Services/MaintenanceDue.php`) ولا تخترع منطقاً آخر.

### كشف التوزيع — جدول `distribution_sheets`
- `figures.zones[]`: `{ zoneId, supplied (bool), runs:[{start,end,loadUnit:"A",loads:[3 قراءات]}], bands:[[..],[..]], supplyHours }`.

### المهام — `App\Models\Task`
- `status ∈ new|sent|seen|in_progress|done|cancelled`، و `Task::OPEN = [new,sent,seen,in_progress]`.
- `expected_minutes, sent_at, started_at, completed_at`، والفنيون عبر `$task->assignees`.
- المهمة «متأخرة» = مفتوحة و(الوقت منذ `started_at` أو `sent_at` أو `created_at`) > (`expected_minutes` أو 240 دقيقة). **نفس القاعدة الموجودة في `center()`** — أعد استعمالها لا تكتب غيرها.

### الحضور — `attendance_days`
- `check_in, check_out, worked_minutes, late_minutes, overtime_minutes, approval_status (pending|approved)`.
- الدوام من `boardRows()` في الحقل `schedule` بصيغة `"07:30–15:30"`.

### الإجازات — `leave_requests`
- `status ∈ pending|escalated|approved|rejected|cancelled`. المدير العام يقرر في `escalated` فقط.

### التحصيل
- **لا يوجد في النظام تحصيل مالي يومي للفروع.** الموجود فقط تقارير أداء ميداني للموظف (`metrics.collected`, `metrics.target`) عبر `EmployeeController::saveFieldReport`. **لا تبنِ مؤشر تحصيل.** اكتب في الواجهة نصاً صغيراً «التحصيل غير مربوط بالنظام بعد» إن احتجت مكاناً له.

---

## 2) ما تبنيه — الأقسام الخمسة

### القسم 1 — نبض التوليد والتوزيع (أهم قسم، أعلى اللوحة للمدير العام)

**الخادم (`gm.generation`)** — لكل فرع فعّال قسم التوليد فيه (`BranchModule` ليس مغلقاً):
```
{
  branch_id, branch,
  report: "none" | "draft" | "submitted" | "approved" | "returned",   // تقرير اليوم
  generators: { total, running, stopped, maintenance_due },
  fuel: { litres, daily_use, days_left, critical: bool, as_of },
  load: { peak_pct, worst_generator, over_safe: bool },
  distribution: { report: "none"|..., zones_total, zones_supplied, supply_hours_avg },
  anomalies: [ { kind, text } ]
}
```
القواعد بالضبط:
- **المصدر:** آخر تقرير توليد للفرع بحالة `submitted` أو `approved` (لا تأخذ المسودات).
- `generators.total` = مولدات الفرع `is_active=1`. `running` = عدد `figures.generators[].didRun === true` في تقرير **اليوم** إن وُجد، وإلا آخر تقرير. `stopped = total - running`.
- `maintenance_due` = عدد المولدات التي فيها بند واحد على الأقل بحالة `due` من `MaintenanceDue`.
- `fuel.litres` = مجموع `closingBalance`. `daily_use` = متوسط `consumption` لآخر 7 تقارير مُرسلة. `days_left = litres / daily_use` (رقم عشري واحد). `critical = days_left < 2`.
- **الحمل:** تحويل الأمبير إلى kVA للنظام ثلاثي الطور 400 فولت: `kVA = 0.693 × A`. ضع الثابت في `config/operations.php` (`'volts' => 400`) ولا تكتبه رقماً داخل الكود.
  - لكل مولد: `peak = max(loads)` ← `pct = round(0.693 × peak / capacity_kva × 100)`.
  - `peak_pct` = أعلى نسبة في الفرع، و`worst_generator` = اسم المولد صاحبها.
  - `over_safe = peak_pct >= 85`. الحد في `config/operations.php` (`'safe_load_pct' => 85`).
  - مولد بلا `capacity_kva` → يُتجاهل في النسبة.
- **التوزيع:** من كشف **اليوم**: `zones_supplied` = عدد `supplied:true`، و`supply_hours_avg` = متوسط `supplyHours`.
- **`anomalies` (الانحرافات):** قارن تقرير اليوم بمتوسط آخر 7 تقارير مُرسلة للفرع نفسه:
  - `fuel_jump`: استهلاك اليوم > متوسط الاستهلاك × 1.4 ← «استهلاك سولار أعلى من المعتاد بـ X%».
  - `load_jump`: ذروة الحمل > متوسط الذروة × 1.3 ← «قفزة في الأحمال».
  - `supply_drop`: متوسط ساعات التغذية < متوسطها السابق × 0.7 ← «انخفاض ساعات التغذية».
  - `report_late`: الساعة ≥ 12:00 ظهراً بتوقيت غزة ولا تقرير توليد لليوم.
  - ضع النسب (1.4، 1.3، 0.7، 12) في `config/operations.php`.

**الواجهة:** مكوّن جديد `GenerationPulse` في ملف جديد `frontend/src/pages/command/Operations.tsx`:
- **صف مختصر بالأرقام للشركة كلها** (بطاقات `NxStat`): مولدات تعمل X من Y، تحتاج صيانة، فروع وقودها حرج، فروع حملها فوق الآمن، تقارير اليوم المُرسلة X من 9.
- **تحته شبكة بطاقة لكل فرع** (نفس أسلوب `BranchMap` في `Center.tsx` — اقرأه وقلّده). البطاقة فيها:
  - عدّاد مولدات صغير (نقاط خضراء للعاملة، ورمادية للمتوقفة، وكهرمانية لمن تحتاج صيانة).
  - شريط وقود بالأيام: أحمر تحت يومين، وكهرماني تحت 4 أيام.
  - مقياس حمل نصف دائري (`Gauge` موجود في `frontend/src/ui/fx/Gauge.tsx` — استعمله).
  - شارة حالة تقرير التوليد وكشف التوزيع.
  - الانحرافات كسطور صغيرة بأيقونة تحذير.
- **الحافة:** إذا كان في الفرع أي شيء حرج (وقود، أو حمل، أو انحراف) تصبح الحافة العلوية حمراء (كما في `.cx-branch[data-warn]`).
- **الضغط على بطاقة:** يفتح `/generation?branch_id=ID`. إذا لم تقبل الصفحة `branch_id`، افتح `/branches/ID`.

### القسم 2 — المهام الميدانية (ملخص مختصر جداً)

**الخادم (`gm.tasks`):**
```
{
  totals: { open, in_progress, done_today, overdue },
  by_branch: [ { branch, open, in_progress, done_today, overdue } ],
  load: { busiest: { name, open }, idle_technicians: n, max_per_person: n, avg_per_person: n },
  hotspot: { zone, open } | null
}
```
- `done_today` = `completed_at` اليوم بتوقيت غزة.
- `load`: لكل فني عدد مهامه المفتوحة. `busiest` = صاحب العدد الأعلى. `idle_technicians` = فنيون حاضرون اليوم (من `boardRows`) بلا أي مهمة مفتوحة.
- `hotspot` = المنطقة (`zone_id`) ذات أكبر عدد مهام مفتوحة، بشرط أن تكون ≥ 5.

**الواجهة:** بطاقة واحدة `TasksBrief`:
- أربعة أرقام في صف: معلّقة، قيد التنفيذ، أُنجزت اليوم، متأخرة (الأحمر للمتأخرة فقط).
- تحتها **شريط أفقي واحد** لكل فرع يقسم المهام بالألوان (مكتملة اليوم، قيد التنفيذ، معلّقة، متأخرة).
- سطر نصي واحد للضغط، مثل: «أكثر فني ضغطاً: فلان (7 مهام)، 3 فنيين حاضرون بلا مهام».
- سطر المنطقة الساخنة إن وُجدت.
- **لا قائمة مهام ولا أسماء فنيين أكثر من ذلك.** المدير العام لا يريد التفاصيل.

### القسم 3 — الحضور والانضباط (الاستثناءات فقط)

النبض العلوي الموجود يعرض الإجمالي. **أضف بطاقة استثناءات** `Exceptions` تجمع في مكان واحد:
- **تأخر متكرر:** موجود في `alerts.late_repeat`، أعد استعماله.
- **خروج مبكر (جديد):** في آخر 7 أيام، أيام فيها `check_out` قبل نهاية الدوام بأكثر من 15 دقيقة. **احسبها في الخادم** من `attendance_days` مع دوام الموظف (`WorkSchedule` الخاص به أو الأساسي للفرع). اعرض الاسم وعدد المرات.
- **سجلات غير مكتملة (جديد):** أيام سابقة فيها `check_in` بلا `check_out` (آخر 7 أيام).
- **غياب متتالٍ:** موجود في `alerts.absent_streak`.
- **في مهمة خارجية:** الموظفون الحاضرون الذين لديهم مهمة `in_progress` الآن. اعرض العدد فقط.

كل اسم يفتح الملف السريع (`onPerson(id)`، الموجود في اللوحة). أقصى 6 أسماء لكل نوع، ثم «و X آخرون».

### القسم 4 — مركز القرارات (موجود، أكمله)

`Decisions` في `Center.tsx` يعرض الآن: الإجازات، ودفعات الرواتب، وأيام الحضور.
**أضف للمدير العام:**
1. **تقارير توليد/توزيع بانتظار الاعتماد** (`status = submitted`)، لكل فرع: زر «فتح» إلى صفحة التقرير. **لا تعتمدها من اللوحة** (الاعتماد صلاحية مدير الفرع).
2. **زر ملاحظة على كل قرار إجازة:** عند «رفض» أو «موافقة» تظهر نافذة خفيفة (`Dialog`) فيها حقل «ملاحظة (اختياري)» ثم تأكيد. أرسل الملاحظة في `PATCH /api/leaves/{id}` كحقل `note`. **في الخادم:** أضف `note` اختيارياً في `LeaveController::decide`، واحفظه في سجل الحركات (`Audit::log`، حقل `reason`). لا تنشئ عموداً جديداً.
3. **صرف استثنائي:** غير موجود في النظام، **لا تبنِه.**

### القسم 5 — الاتجاهات ومؤشر صحة التشغيل

**الخادم (`gm.trends`)** — هذا الأسبوع (آخر 7 أيام) مقابل الأسبوع الذي قبله:
- `attendance_on_time`: موجود في `week`، أعد استعماله.
- `task_close_minutes`: متوسط (`completed_at - started_at`) للمهام المكتملة.
- `generation_stability`: (عدد التقارير المُرسلة ÷ عدد الأيام × الفروع) × 100، ونسبة الأيام بلا انحرافات.

**مؤشر صحة التشغيل (`gm.health`)** — رقم من 0 إلى 100، ومعه `level ∈ stable|watch|act` و`reasons[]`:
```
health = 100
  - 15 لكل فرع وقوده حرج            (أقصى خصم 30)
  - 10 لكل فرع حمله فوق الآمن        (أقصى 20)
  - 2 لكل مهمة متأخرة                (أقصى 20)
  - (100 - نسبة الحضور اليوم) × 0.3  (أقصى 15)
  - 5 لكل فرع بلا تقرير توليد بعد 12 ظهراً (أقصى 15)
level: ≥ 80 stable · 60–79 watch · < 60 act
```
- كل خصم يضيف سبباً نصياً بالعربية إلى `reasons`، مثل «فرع البريج: الوقود يكفي 1.4 يوم».
- ضع الأوزان في `config/operations.php`.

**الواجهة:**
- `HealthScore` **في رأس اللوحة بجانب الساعة**: دائرة كبيرة هادئة (`NxDonut` بجزء واحد) فيها الرقم، ولونها حسب المستوى (أخضر / كهرماني / وردي)، وتحتها كلمة واحدة: «مستقر» أو «يحتاج متابعة» أو «يتطلب تدخلاً». الضغط عليها يفتح قائمة صغيرة بالأسباب (`reasons`).
- `Trends`: بطاقة بثلاثة أسطر مقارنة (مثل `Fig` في `WeekBrief`): الالتزام بالحضور، ومتوسط زمن إغلاق المهمة (الأقل أفضل)، واستقرار التوليد. سهم أخضر للتحسن وأحمر للتراجع.

---

## 3) ترتيب اللوحة للمدير العام

داخل `CommandCenter.tsx`: إذا كان `role === 'management' || role === 'super_admin'` و`center.data?.gm` موجوداً، يكون الترتيب:

1. الرأس: التحية + `HealthScore` + الساعة.
2. أزرار الأدوات والفلاتر (كما هي).
3. النبض العلوي (كما هو).
4. **`GenerationPulse`** (جديد، بعرض كامل).
5. شبكة من عمودين:
   - **اليمين:** `TasksBrief` + `Exceptions` + قائمة الحضور الحية (الموجودة).
   - **اليسار:** `Decisions` + `Trends` + `WeekBrief` + `TwoWeeks`.
6. **لا تعرض للمدير العام:** `HrFollow`، و`FieldNow`، و`BranchMap` (لأن `GenerationPulse` يغني عنها).

لشؤون الموظفين يبقى الترتيب **كما هو تماماً**.

---

## 4) الاختبارات المطلوبة (`backend/tests/Feature/CommandTest.php`)

1. `gm` تساوي `null` لدور `hr`، وموجودة لـ `management`.
2. فرع بتقرير توليد فيه `closingBalance=100` واستهلاك متوسط 100 ← `days_left=1` و`critical=true`.
3. مولد `capacity_kva=100` وقراءة `loads=[130]` ← `pct = 90` و`over_safe=true`.
4. حساب `health`: فرع وقوده حرج يخصم 15، ويظهر سببه في `reasons`.
5. خروج مبكر: يوم فيه `check_out` قبل نهاية الدوام بـ 30 دقيقة يظهر، وقبلها بـ 10 دقائق لا يظهر.

**استعمل** `$this->makeBranch()` و`$this->makeUser()` و`$this->actAs()` من `tests/TestCase.php`. أنشئ `generation_reports` بـ `DB::table(...)->insert` مع `figures` بصيغة JSON مثل القسم 1.

---

## 5) تحقق قبل أن تقول «انتهيت»

- [ ] `php artisan test`: كل الاختبارات ناجحة (118 الحالية + الجديدة).
- [ ] `npx tsc -b`: بلا أخطاء.
- [ ] ادخل بـ `mgmt.demo` (الرمز `123456`) وصوّر اللوحة على عرض 1440 و 390، في الوضعين النهاري والليلي.
- [ ] ادخل بـ `hr.demo`: اللوحة **كما كانت** دون أي قسم جديد.
- [ ] كل الأوقات بنظام 12 ساعة (`clock12`)، وكل الأرقام لاتينية، وكل النصوص بالعربية الفصحى.
- [ ] لا يوجد رقم سحري داخل الكود: كل العتبات في `config/operations.php`.
- [ ] الضغط على أي اسم يفتح الملف السريع، وعلى أي فرع يفتح صفحته.
- [ ] commit محلي فقط. **لا push.**
