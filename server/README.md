# سرویس مستندات مظفر

راهنمای مرجع و الگوهای تأییدشده روی سرور نگه‌داری می‌شوند و افزونه آن‌ها را از همین سرویس می‌خواند. هیچ نسخه‌ای از راهنما داخل افزونه نیست.

## چه چیزی سرو می‌شود

| مسیر | توضیح |
|---|---|
| `GET /mozaffar/api/health` | سلامت سرویس (بدون احراز هویت) |
| `GET /mozaffar/api/docs` | راهنما + همهٔ الگوها + نسخه |
| `GET /mozaffar/api/patterns` | فقط الگوها |
| `POST /mozaffar/api/patterns` | افزودن یا به‌روزرسانی یک الگو |
| `DELETE /mozaffar/api/patterns/<id>` | حذف یک الگو |

همهٔ مسیرها به‌جز `health` با **HTTP Basic** محافظت می‌شوند.

## ساختار روی سرور

```text
/srv/mozaffar-docs/
├─ bin/server.py        # همین فایل server.py
├─ users.json           # یوزرنیم و هش پسورد
└─ data/
   ├─ playbook.md       # راهنمای مرجع
   └─ patterns.json     # الگوهای تأییدشده
```

## نصب

```bash
# 1) پوشه‌ها و فایل‌ها
sudo mkdir -p /srv/mozaffar-docs/{bin,data}
sudo cp server.py /srv/mozaffar-docs/bin/
sudo cp snapp-pay-commercial-query-playbook.md /srv/mozaffar-docs/data/playbook.md

# 2) یوزرنیم و پسورد (هش PBKDF2، نه متن ساده)
MOZAFFAR_PASS='<password>' python3 make_users.py | sudo tee /srv/mozaffar-docs/users.json
sudo chmod 640 /srv/mozaffar-docs/users.json
sudo chown root:www-data /srv/mozaffar-docs/users.json
sudo chown -R www-data:www-data /srv/mozaffar-docs/bin /srv/mozaffar-docs/data

# 3) سرویس systemd
sudo cp mozaffar-docs.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now mozaffar-docs
curl -s http://127.0.0.1:8099/api/health
```

## nginx

بلوک `nginx-location.conf` را داخل سرور HTTPS سایت اصلی (همان که گواهی دارد) بگذار، سپس:

```bash
sudo nginx -t && sudo systemctl reload nginx
```

این بلوک:

- `/mozaffar/` را به `127.0.0.1:8099` پروکسی می‌کند.
- CORS را فقط برای مبدأهای `chrome-extension://` باز می‌کند.
- هدرهای CORS سرویس را حذف و با نسخهٔ محدود خودش جایگزین می‌کند تا هدر تکراری ساخته نشود.

## به‌روزرسانی راهنما

```bash
sudo cp snapp-pay-commercial-query-playbook.md /srv/mozaffar-docs/data/playbook.md
```

نسخه از تاریخ تغییر فایل خوانده می‌شود؛ افزونه در همگام‌سازی بعدی آن را می‌بیند.

## مدیریت الگوها بدون افزونه

```bash
# فهرست
curl -u admin:<password> https://<host>/mozaffar/api/patterns | python3 -m json.tool

# افزودن
curl -u admin:<password> -X POST https://<host>/mozaffar/api/patterns \
  -H 'Content-Type: application/json' \
  -d '{"title":"فروش روزانه","sql":"SELECT 1","tags":["فروش"]}'

# حذف
curl -u admin:<password> -X DELETE https://<host>/mozaffar/api/patterns/<id>
```

## نکات امنیتی

- پسورد فقط به‌صورت هش PBKDF2-SHA256 با ۲۱۰٬۰۰۰ دور ذخیره می‌شود.
- سرویس روی `127.0.0.1` گوش می‌دهد و از بیرون فقط از طریق nginx با HTTPS در دسترس است.
- CORS فقط مبدأ افزونه را می‌پذیرد؛ صفحهٔ وب دیگر نمی‌تواند پاسخ را بخواند.
- برای عوض کردن پسورد، `make_users.py` را دوباره اجرا و سرویس را restart کن.
