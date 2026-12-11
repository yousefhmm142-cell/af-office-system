/**
 * Arabic is the language of the system; English is offered beside it.
 * A text is written in Arabic in the code and passed through t(): in English it is looked up here,
 * and anything not translated yet stays Arabic. Switching reloads the page, so every text follows at once.
 */
export type Lang = 'ar' | 'en'
const KEY = 'af-lang'

function read(): Lang {
  try { localStorage.removeItem(KEY) } catch { /* nothing stored */ }
  return 'ar' // English is switched off by the owner's decision
}

export const lang: Lang = read()

/** Applied before the first draw: the page's language and direction. */
export function applyLang() {
  document.documentElement.lang = lang
  document.documentElement.dir = lang === 'en' ? 'ltr' : 'rtl'
}

export function setLang(next: Lang) {
  if (next === lang) return
  try { localStorage.setItem(KEY, next) } catch { /* applies for this visit only */ }
  window.location.reload()
}

export function t(arabic: string): string {
  return lang === 'en' ? EN[arabic] ?? arabic : arabic
}

/** A sentence with a number or a name inside it: t('قبل {n} د', { n: 5 }). */
export function tf(arabic: string, values: Record<string, string | number>): string {
  return t(arabic).replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ''))
}

const EN: Record<string, string> = {
  // Menu and pages
  'الرئيسية': 'Home', 'طلباتي': 'My requests', 'مستنداتي': 'My documents', 'صندوق الاعتماد': 'Approvals', 'الهيكل التنظيمي': 'Organization chart', 'مهامي': 'My tasks', 'حضوري': 'My attendance', 'التوليد والتوزيع': 'Generation & distribution',
  'المراسلات': 'Messages', 'رواتبي': 'My pay', 'ملفي': 'My profile', 'المهام': 'Tasks', 'المهام الميدانية': 'Field tasks',
  'الرواتب': 'Payroll', 'حضور الفروع': 'Branch attendance', 'الحضور': 'Attendance', 'الحضور والانصراف': 'Attendance',
  'التوليد': 'Generation', 'التوزيع': 'Distribution', 'الأختام': 'Seals', 'كشف أعمال الأختام': 'Seal work sheet',
  'التقارير': 'Reports', 'الفروع': 'Branches', 'الموظفين': 'Employees', 'فريق الفرع': 'Branch team', 'الصلاحيات': 'Permissions',
  'الإعدادات': 'Settings', 'سجل الحركات': 'Activity log', 'حسابي': 'My account', 'دليل الاستخدام': 'User guide',
  'صرف الأختام': 'Issue seals', 'آخر ما صُرف': 'Recently issued', 'غير المسجّلة': 'Unrecorded', 'تسجيل الأختام والبحث': 'Record & search seals',
  'التشغيل': 'Operations', 'المتابعة': 'Follow-up', 'لي': 'Mine', 'صفحاتي': 'My pages', 'الإدارة': 'Management', 'النظام': 'System',
  'المزيد': 'More', 'الأقسام': 'Sections', 'القائمة': 'Menu', 'صفحة': 'Page', 'الصفحات المفتوحة': 'Open pages',
  // Shell
  'نظام إدارة': 'Office system', 'المكاتب': 'Offices', 'شركة أبناء فارس أبو زايد': 'Abnaa Fares Abu Zayed Co.',
  'أبناء فارس أبو زايد': 'Abnaa Fares Abu Zayed', 'الإدارة العامة': 'Head office', 'تخطَّ إلى المحتوى': 'Skip to content',
  'توسيع القائمة': 'Expand menu', 'تصغير القائمة': 'Collapse menu', 'بحث (Ctrl+K)': 'Search (Ctrl+K)',
  'ابحث: مهمة، مشترك، ختم، صفحة…': 'Search: task, subscriber, seal, page…', 'ابحث: صفحة، موظف…': 'Search: page, employee…',
  'جارٍ التحميل': 'Loading', 'إغلاق': 'Close', 'اللغة': 'Language', 'English': 'English', 'العربية': 'العربية',
  'الوضع الليلي': 'Dark mode', 'الوضع النهاري': 'Light mode', 'مسار الصفحة': 'Breadcrumb',
  'بدون إنترنت': 'Offline', 'تحديث الآن': 'Update now', 'يتوفر تحديث جديد للنظام.': 'A new version is available.',
  ' · زر الحضور يعمل ويحفظ التسجيل على جوالك. بقية الصفحات تحتاج إلى الإنترنت.': ' · The attendance button still works and saves on your phone. Other pages need the internet.',
  'هل أنت متأكد؟': 'Are you sure?', 'تأكيد': 'Confirm', 'إلغاء': 'Cancel', 'تسجيل الخروج؟': 'Sign out?',
  // Search
  'بحث شامل': 'Search', 'بحث': 'Search', 'صفحات': 'Pages', 'مهام': 'Tasks', 'مشتركون': 'Subscribers', 'أختام': 'Seals',
  'موظفون': 'Employees', 'فروع': 'Branches', 'مراسلات': 'Messages', 'جارٍ البحث…': 'Searching…',
  'للتنقل': 'to move', 'للفتح': 'to open', 'للإغلاق': 'to close',
  'صفحة، رقم مهمة، اسم مشترك، رقم ختم…': 'Page, task number, subscriber, seal number…', 'اسم الصفحة أو اسم موظف…': 'Page or employee name…',
  'أو اكتب اسم صفحة، أو رقم مهمة (35)، أو اسم مشترك، أو رقم ختم، أو اسم موظف أو فرع.': 'Or type a page, a task number (35), a subscriber, a seal number, an employee or a branch.',
  'أو اكتب اسم صفحة، أو اسم موظف أو فرع.': 'Or type a page, an employee or a branch.', 'لا توجد نتائج لـ«{q}».': 'No results for “{q}”.',
  // Notifications and assistant
  'الإشعارات': 'Notifications', 'تعليم الكل كمقروء': 'Mark all as read', 'لا توجد إشعارات جديدة.': 'No new notifications.',
  'كل شيء مقروء.': 'All caught up.', 'تحتاج انتباهك': 'Needs your attention', 'آخر الحركات': 'Recent activity', 'كل الحركات': 'All activity',
  'المساعد الذكي': 'Assistant', 'المساعد الذكي (Ctrl+J)': 'Assistant (Ctrl+J)', 'محادثة جديدة': 'New chat', 'إرسال': 'Send',
  'الآن': 'now', 'أمس': 'yesterday', 'جارٍ التحميل…': 'Loading…',
  // Sign-in
  'تسجيل الدخول': 'Sign in', 'دخول': 'Sign in', 'اسم المستخدم': 'Username', 'الرمز': 'PIN', 'الاسم الكامل': 'Full name',
  'الرمز المكوّن من 6 أرقام': '6-digit PIN', 'رمز الدخول (6 أرقام)': 'Sign-in PIN (6 digits)', 'أعد كتابة الرمز': 'Repeat the PIN',
  'إظهار الرمز': 'Show PIN', 'إخفاء الرمز': 'Hide PIN', 'رمزي القديم ليس 6 أرقام': 'My old PIN is not 6 digits',
  'اسم المستخدم ثم رمزك المكوّن من 6 أرقام': 'Your username, then your 6-digit PIN', 'اكتب اسم المستخدم أولاً.': 'Enter your username first.',
  'تجهيز النظام': 'Set up the system', 'تجهيز ودخول': 'Set up and sign in', 'أول حساب: السوبر أدمن (مسؤول النظام)': 'First account: the system administrator',
  'تم التحقق بنجاح': 'Verified', 'تم التحقق والدخول بأمان': 'Verified and signed in securely', 'مرحباً بك، جارٍ فتح النظام…': 'Welcome, opening the system…',
  'حدث خطأ. حاول مرة أخرى.': 'Something went wrong. Please try again.', 'أقسام النظام': 'System sections',
  'نظام إدارة المكاتب والموظفين': 'Office and staff management', 'شركة أبناء فارس أبو زايد للتجارة والاستيراد': 'Abnaa Fares Abu Zayed Trading & Import Co.',
  'جميع الفروع في نظام واحد': 'All branches in one system', 'بين الموظف والإدارة': 'Between staff and management',
  'دفعات وخصومات وسلف': 'Batches, deductions and advances', 'من النظام أو عبر رمز QR': 'In the system or by QR code',
}
