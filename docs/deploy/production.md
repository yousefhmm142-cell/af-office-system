# الانتقال إلى خادم فعلي

`start.bat` مخصص للتجربة على جهاز واحد: فهو يشغّل خادم التطوير `php artisan serve` و`npm run dev`، ولا يصلح لخدمة الفروع التسعة. هذا الدليل يشرح تشغيل النظام على خادم فعلي.
الأمثلة لخادم Linux (Ubuntu) مع Nginx وPHP-FPM وMariaDB. على Windows تبقى الخطوات نفسها، وتتغيّر أسماء البرامج فقط.

> لا تضع أي كلمة سر أو مفتاح في المستودع. ملف `backend/.env` موجود على الخادم وحده.

## 1. المتطلبات
- PHP 8.3 أو أحدث، مع الإضافات: `pdo_mysql`، `mbstring`، `intl`، `bcmath`، `gd`، `zip`، `curl`، `xml`.
- Composer، وNode.js LTS (للبناء فقط)، وMariaDB، وNginx.
- اسم نطاق يشير إلى الخادم (مثلاً `office.example.com`).

## 2. قاعدة البيانات
أنشئ قاعدة ومستخدماً خاصاً بالنظام، بكلمة سر قوية، ولا تستعمل `root`:
```sql
CREATE DATABASE af_office CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'af_office'@'localhost' IDENTIFIED BY '...';
GRANT ALL PRIVILEGES ON af_office.* TO 'af_office'@'localhost';
```

## 3. التنزيل والإعداد
```bash
git clone https://github.com/yousefhmm142-cell/af-office-system.git /var/www/af-office
cd /var/www/af-office/backend
cp .env.example .env
composer install --no-dev --optimize-autoloader
php artisan key:generate
```
عدّل في `backend/.env`:
| المتغير | القيمة |
|---|---|
| `APP_ENV` | `production` |
| `APP_DEBUG` | `false` (إلزامي: القيمة `true` تكشف تفاصيل الخادم للمستخدمين) |
| `APP_URL` | `https://office.example.com` |
| `LOG_LEVEL` | `warning` |
| `DB_DATABASE` / `DB_USERNAME` / `DB_PASSWORD` | ما أنشأته في الخطوة 2 |
| `SESSION_SECURE_COOKIE` | `true` |
| `SANCTUM_STATEFUL_DOMAINS` | `office.example.com` |

ثم:
```bash
php artisan migrate --force
php artisan app:super-admin <اسم-المستخدم> --name="مدير النظام"   # يسأل عن الرمز ولا يُكتب في السطر
php artisan config:cache && php artisan route:cache && php artisan view:cache
chown -R www-data:www-data storage bootstrap/cache
```
**لا تشغّل `app:demo` على الخادم الفعلي.** هذا الأمر يرفض العمل أصلاً حين يكون `APP_ENV=production`.

## 4. بناء الواجهة
```bash
cd /var/www/af-office/frontend
npm ci
npm run build        # الناتج في frontend/dist
```

## 5. Nginx (الواجهة والخادم على نطاق واحد)
```nginx
server {
    listen 443 ssl http2;
    server_name office.example.com;
    ssl_certificate     /etc/letsencrypt/live/office.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/office.example.com/privkey.pem;

    root /var/www/af-office/frontend/dist;
    index index.html;
    client_max_body_size 20m;

    # الخادم: كل ما يبدأ بـ /api
    location /api {
        root /var/www/af-office/backend/public;
        try_files $uri /index.php?$query_string;
    }
    location = /index.php {
        root /var/www/af-office/backend/public;
        fastcgi_pass unix:/run/php/php8.3-fpm.sock;
        include fastcgi_params;
        fastcgi_param SCRIPT_FILENAME $document_root/index.php;
    }

    # ملف الـ Service Worker لا يُحفظ في المتصفح، حتى يصل كل تحديث فوراً
    location = /sw.js { add_header Cache-Control "no-cache"; try_files $uri =404; }
    location /assets/ { add_header Cache-Control "public, max-age=31536000, immutable"; }

    # الواجهة: أي مسار آخر يفتح index.html
    location / { try_files $uri $uri/ /index.html; }
}
server { listen 80; server_name office.example.com; return 301 https://$host$request_uri; }
```

## 6. HTTPS
HTTPS إلزامي: بدونه لا يعمل تثبيت التطبيق (PWA) ولا الكاميرا، وتمرّ الرموز مكشوفة على الشبكة.
```bash
apt install certbot python3-certbot-nginx
certbot --nginx -d office.example.com     # يجدّد الشهادة تلقائياً
```

## 7. المهام المجدولة (cron)
على الجهاز المحلي تقوم بهذا نافذة `schedule:work`. على الخادم يحلّ محلها سطر واحد في cron. أضفه بالأمر `crontab -u www-data -e`:
```
* * * * * cd /var/www/af-office/backend && php artisan schedule:run >> /dev/null 2>&1
```
هذا السطر يشغّل فحص الإشعارات (`app:notify-scan`) كل 15 دقيقة، وبقية المهام المجدولة.

## 8. النسخ الاحتياطي
نسخة يومية تُحفظ آخر 14 منها. ضع كلمة السر في ملف خاص بمستخدم النسخ، لا في سطر الأمر:
```bash
# /root/.my.cnf  (صلاحية 600)
[mysqldump]
user=af_office
password=...
```
```
30 2 * * * mysqldump --single-transaction --routines af_office | gzip > /var/backups/af_office-$(date +\%F).sql.gz && find /var/backups -name 'af_office-*.sql.gz' -mtime +14 -delete
```
- انسخ مجلد `/var/backups` إلى جهاز آخر أو تخزين خارجي مرة في الأسبوع على الأقل.
- انسخ أيضاً `backend/.env` (فيه `APP_KEY`) إلى مكان آمن خارج الخادم: بدونه لا تُقرأ البيانات المشفّرة.
- **جرّب الاسترجاع** على جهاز تجربة مرة في الشهر:
  `gunzip < af_office-YYYY-MM-DD.sql.gz | mysql af_office_test`

## 9. تحديث النظام
```bash
cd /var/www/af-office
mysqldump --single-transaction af_office | gzip > /var/backups/af_office-before-update-$(date +\%F-\%H\%M).sql.gz
cd backend && php artisan down
cd .. && git pull
cd backend && composer install --no-dev --optimize-autoloader
php artisan migrate --force          # إن فشل: لا تكمل، وأرسل الرسالة للمطوّرين
php artisan optimize:clear && php artisan config:cache && php artisan route:cache && php artisan view:cache
cd ../frontend && npm ci && npm run build
cd ../backend && php artisan up
```
- إن فشلت هجرة فأبقِ الموقع مغلقاً (`down`)، واسترجع النسخة التي أخذتها قبل التحديث إن لزم.
- بعد التحديث تصل الواجهة الجديدة للمستخدمين تلقائياً عبر الـ Service Worker. إن بقي عند أحدهم الشكل القديم فليُغلق التطبيق ويفتحه، أو يضغط Ctrl+Shift+R.

## 10. قائمة فحص قبل الافتتاح
- [ ] `APP_ENV=production` و`APP_DEBUG=false`.
- [ ] الموقع يفتح على `https://` والقفل ظاهر في المتصفح.
- [ ] سطر cron موجود، و`php artisan schedule:list` يعرض المهام.
- [ ] نسخة احتياطية الليلة الماضية موجودة، وجُرّب استرجاعها.
- [ ] لا توجد حسابات تجريبية (`*.demo`) في القاعدة.
