# راهنمای جامع ساخت کوئری‌های واحد Commercial اسنپ‌پی

> **نسخه:** ۱.۰ — ۱۵ آذر ۱۴۰۵ (۶ دسامبر ۲۰۲۶)
> **مخاطب:** Code Agent ها و توسعه‌دهندگانی که یک افزونهٔ کروم برای تولید و اجرای کوئری‌های واحد Commercial می‌سازند.
> **موتور:** ClickHouse
> **واحد خروجی مالی:** تومان

این فایل، عصارهٔ ساختار داده، قواعد کسب‌وکار، الگوهای تأییدشده و تله‌های واقعیِ اجرای کوئری روی دیتابیس Commercial است. هر بخشی که با «⚠️ اعتبارسنجی لازم» علامت خورده، در محیط دیتابیس تأیید نشده و نباید در افزونه به‌صورت قطعی هاردکد شود.

---

## ۰. نحوهٔ استفادهٔ Code Agent از این فایل

قبل از تولید هر کوئری، این ترتیب را رعایت کن:

1. **هدف گزارش** را مشخص کن: فروش، مرچنت، کاربر، آیتم، لاگ، تارگت.
2. **سطح تجمیع** را انتخاب کن: سفارش، روز، ساعت، ماه، ورتیکال، کتگوری، مرچنت، اکانت منیجر.
3. **ستون‌های خروجی** را دقیقاً به همان ترتیب و همان نامی که کاربر خواسته بساز.
4. **واحد پول** را تومان بگذار (`amount / 10`).
5. **بازهٔ تاریخ** را نیمه‌باز بساز (`>= start AND < end`).
6. **فیلترها** را فقط وقتی اضافه کن که کاربر خواسته؛ فیلترهای «استاندارد» را به‌صورت خودکار اضافه نکن.
7. **تکرار‌زدایی دیکشنری** (`commercial_data`) را انجام بده.
8. **پیش از تحویل**، چک‌لیست بخش ۸ را اجرا کن.

> قاعدهٔ سبک: داخل بلوک SQL **هیچ خط خالی نگذار**. کاربر این را صریحاً خواسته است.

---

## ۱. محیط اجرا و محدودیت‌ها

| مورد | مقدار |
|---|---|
| موتور | ClickHouse |
| محل اجرا | ادیتور SQL تحت وب (کوئری در مرورگر نوشته و اجرا می‌شود) |
| نوع خروجی | جدول نتایج + امکان دانلود CSV |
| خطای شایع هنگام کوئری سنگین | `transport error: 500` / `Code: 497` |

### درس عملی: خطای ۵۰۰ به معنی خطای سینتکس نیست

اگر کوئری از نظر نحوی درست است ولی `transport error 500` می‌دهد، احتمالاً **بیش از حد سنگین** است. راه‌حل تأییدشده:

- ابتدا در یک CTE تجمیع کن، بعد به جدول دیکشنری یا تقویم join بزن.
- join تقویم فارسی (`DimDate_Persian`) روی بازهٔ پهن، کوئری را سنگین می‌کند؛ سفارش‌ها را قبل از join تجمیع کن.
- `created_date` را برای برش پارتیشن کنار `registered_date` بگذار تا اسکن کوچک‌تر شود.

### درس عملی: خطاهای واقعی که در این پروژه دیده شد

| کد | پیام | علت | راه‌حل |
|---|---|---|---|
| `215` | `Column 'minio_db.commercial_data.venture_id' is not under aggregate function and not in GROUP BY keys` | هم‌نامی نام ستون با alias داخل همان `SELECT` در CTE | زیرکوئری داخلی با نام متفاوت (`cast_vid`) و تغییر نام در لایهٔ بیرونی |
| `36` | `Not a number in curly braces at position 1: while executing function format on arguments '{:.2f}%'` | تابع `format` در این نسخه نحو پایتونی `{:.2f}` را پشتیبانی نمی‌کند | `printf('%.2f%%', x)` |
| `497/500` | `transport error` | کوئری سنگین | تجمیع زودهنگام + محدود کردن پارتیشن |

---

## ۲. مدل داده

### ۲.۱ `fms_credit.tbl_order` — نام مستعار `O`

جدول اصلی سفارش.

| ستون | نوع/کاربرد | نکته |
|---|---|---|
| `id` | شناسهٔ سفارش | برای شمارش سفارش از `uniqExact(O.id)` استفاده کن |
| `venture_id` | شناسهٔ مرچنت/ونچر | کلید join به `commercial_data` |
| `wallet_id` | شناسهٔ کاربر | برای شمارش کاربر یکتا |
| `transaction_id` | شناسهٔ تراکنش | گزارش مرچنت |
| `status` | وضعیت سفارش | موفق = `SETTLE` |
| `merchant_type` | نوع مرچنت | `ONLINE`, `IN_STORE`, `IN_STORE_QR`, `SOCIAL` |
| `payment_method_type` | روش پرداخت | `INSTALLMENT`, `POSTPAID`, `PAY_NOW`, `FINANCING`, `WALLET`, `PAY_PRO` |
| `registered_at` | زمان ثبت سفارش (DateTime) | مبنای ساعت‌بندی |
| `registered_date` | تاریخ ثبت سفارش (Date) | مبنای گزارش روزانه |
| `created_at` / `created_date` | زمان/تاریخ ایجاد رکورد | برای برش پارتیشن، نه KPI |
| `amount` | مبلغ سفارش | **ریال** |
| `discount_amount` | کل تخفیف | بدون ووچر هم می‌تواند مقدار داشته باشد |
| `voucher_discount_amount` | تخفیف ووچر | مبنای تعریف ووچر |
| `voucher_identifier` | شناسهٔ ووچر | سطح سفارش |
| `voucher_group_identifier` | گروه ووچر | سطح سفارش |
| `voucher_merchant_contribution_percentage` | درصد سهم مرچنت از ووچر | سطح سفارش؛ جمع‌کردنش معنای «درصد» نمی‌دهد |
| `deleted_at` | حذف نرم | ⚠️ اعتبارسنجی لازم — سیاست گزارش مشخص نیست |

### ۲.۲ `minio_db.commercial_data` — نام مستعار `CD`

دیکشنری نگاشت ونچر به ویژگی‌های کسب‌وکار.

| ستون | کاربرد |
|---|---|
| `venture_id` | کلید join |
| `merchant_name` | نام مرچنت |
| `vertical` | ورتیکال |
| `category` | کتگوری |
| `account_manager` | مدیر حساب |
| `source` | منبع |

**قاعدهٔ حیاتی:** ممکن است برای یک `venture_id` چند ردیف وجود داشته باشد. join ساده، مبالغ و تعداد سفارش را چندبرابر می‌کند. همیشه اول یک نسخهٔ یکتا بساز:

```sql
cd AS (
    SELECT
        vid,
        any(merchant_name) AS merchant_name,
        any(vertical) AS vertical,
        any(category) AS category,
        any(account_manager) AS account_manager
    FROM (
        SELECT
            toUInt64(venture_id) AS vid,
            merchant_name,
            vertical,
            category,
            account_manager
        FROM minio_db.commercial_data
    )
    GROUP BY vid
)
```

> چرا زیرکوئری؟ چون نوشتن `toUInt64(venture_id) AS venture_id` و `GROUP BY toUInt64(venture_id)` در همان سطح، خطای `215 NOT_AN_AGGREGATE` می‌دهد.

**قاعدهٔ جایگزین برای نسخهٔ معتبر ردیف:** اگر ستون زمان‌دار واقعی در `commercial_data` موجود بود، «جدیدترین ردیف» را انتخاب کن (`argMax`). تا آن زمان، `any()` انتخاب پیش‌فرض است و باید در گزارش QA علامت بخورد.

### ۲.۳ `fms_credit.tbl_venture` — نام مستعار `V`

| ستون | کاربرد |
|---|---|
| `id` | شناسهٔ ونچر |
| `name` | نام ونچر |
| `status` | وضعیت |
| `callback_url` | آدرس بازگشت |
| `created_date` | تاریخ ایجاد |
| `pay_now_access` | دسترسی PayNow |
| `cashback_percentage` | درصد کش‌بک |

### ۲.۴ سایر جداول

| جدول | نام مستعار | کاربرد | کلید اتصال |
|---|---|---|---|
| `fms_credit.tbl_cart` | `C` | سبد | `C.order_id = O.id` |
| `fms_credit.tbl_cart_item` | `CI` | آیتم سبد | `CI.cart_id = C.id` |
| `ds_services.cart_item_with_prediction` | `CIWP` | پیش‌بینی دسته | `CIWP.cart_id = C.id` |
| `public.DimDate_Persian` | `DDP` | تقویم فارسی | `DDP.DateSk = toYYYYMMDD(O.created_at)` |
| `fms_credit_warehoues.tbl_registration` | — | داشبورد ثبت‌نام | — |
| `fms_credit_warehoues.tbl_registration_settlement_policy` | `TRSP` | سیاست تسویه | `TRSP.settlement_policy_id = TSP.id` |
| `fms_credit_warehoues.tbl_settlement_policy` | `TSP` | سیاست تسویه | — |
| `app_log.events` | `E` | رخداد اپ | `E.venture_name = CD.merchant_name` (شکننده) |
| `app_log.raw_events` | — | رخداد خام | — |

ستون‌های لاگ: `event_name`, `wallet_id`, `venture_id`, `venture_name`, `created_at`, `created_date`, `app`, `payload`.
استخراج JSON: `JSONExtractString(toString(payload), 'Product_Name')`.

> برای اتصال لاگ به Commercial، `venture_id` را ترجیح بده. اتصال با نام مرچنت به‌خاطر تفاوت حروف، فاصله، تکرار نام و تغییر نام شکننده است.

### ۲.۵ الگوی اتصال استاندارد

```sql
FROM fms_credit.tbl_order AS O
INNER JOIN minio_db.commercial_data AS CD
    ON toUInt64(CD.venture_id) = toUInt64(O.venture_id)
```

نسخهٔ ایمن در برابر ردیف‌های بدون تطبیق (وقتی کاربر می‌خواهد همهٔ سفارش‌ها بمانند):

```sql
FROM fms_credit.tbl_order AS O
LEFT JOIN cd C ON C.vid = toUInt64(O.venture_id)
```

که در آن `cd` همان CTE تک‌ردیفی بخش ۲.۲ است و `coalesce(C.vertical, '')` مقادیر خالی را نگه می‌دارد.

---

## ۳. قواعد کسب‌وکار قطعی

### ۳.۱ وضعیت سفارش

- سفارش موفق **فقط** `status = 'SETTLE'`.
- `REVERT` و `CANCEL` سفارش موفق نیستند.

### ۳.۲ واحد پول

- واحد خام `amount` **ریال** است.
- خروجی مالی **تومان**: `amount / 10`.
- اعداد تارگتی که کاربر وارد می‌کند **تومان** است؛ آن‌ها را تقسیم بر ۱۰ نکن.
- `Voucher Cost` = `voucher_discount_amount / 10`.

### ۳.۳ ووچر و ارگانیک

| مفهوم | تعریف |
|---|---|
| سفارش با ووچر | `coalesce(voucher_discount_amount, 0) > 0` |
| سفارش ارگانیک | `coalesce(voucher_discount_amount, 0) = 0` |
| هزینهٔ ووچر | `sum(voucher_discount_amount)` |

- وجود `discount_amount` **بدون** ووچر، سفارش را غیرارگانیک نمی‌کند.
- «کاربر ارگانیک» با «سفارش ارگانیک» یکی نیست: کاربر ارگانیک کسی است که **اولین سفارش موفقش** ووچر نداشته؛ بعداً می‌تواند سفارش ووچردار ثبت کند.
- `voucher_merchant_contribution_percentage` یک درصد در سطح سفارش است. جمع آن معنا ندارد؛ اگر گزارش درصدی لازم است از `avgIf(..., voucher_discount_amount > 0)` استفاده کن.

### ۳.۴ ورتیکال‌ها

فهرست نهایی هفت ورتیکال:

```text
FMCG, H&B, Home, Gold, Digital, Fashion, Services
```

- `Snapp-Venture` یک ورتیکال جداگانه است که در گزارش‌های «Commercial خالص» حذف می‌شود.
- شکل حروف در دیتابیس یکدست نیست (`DIGITAL`, `digital`, `H&B`, ...). همیشه با `upper()` نرمال کن.
- کتگوری‌های خارج از مدل: `in_store`, `social`, `ventures`.

**فیلترهای اختیاری «Commercial خالص»** (فقط وقتی کاربر خواسته):

```sql
AND upper(CD.vertical) != 'SNAPP-VENTURE'
AND CD.category NOT IN ('in_store', 'social', 'ventures')
```

### ۳.۵ نگاشت Payment Method

| مقدار دیتابیس | گروه گزارش |
|---|---|
| `INSTALLMENT` | Installment — خرید چهار قسطه |
| `POSTPAID` | Post Paid — پرداخت آخر ماه |
| `FINANCING` | Financial — وام |
| `PAY_NOW` | PayNow — کش‌بک |
| `WALLET` | گروه مستقل |
| `PAY_PRO` | گروه مستقل |
| خالی/ناشناخته | نگه‌داری در گزارش کنترل کیفیت |

> ⚠️ **تلهٔ NULL:** `payment_method_type != 'POSTPAID'` ردیف‌های NULL را هم حذف می‌کند. اگر کاربر فقط می‌خواهد POSTPAID برود:
> ```sql
> AND (O.payment_method_type IS NULL OR O.payment_method_type != 'POSTPAID')
> ```

### ۳.۶ Merchant Type

مقادیر واقعی: `ONLINE`, `IN_STORE`, `IN_STORE_QR`, `SOCIAL`.

- `ONLINE` پرکاربردترین فیلتر است.
- برخی گزارش‌ها هر سه تایپ دیجیتال را می‌خواهند: `IN ('ONLINE','IN_STORE_QR','SOCIAL')`.
- `IN_STORE` جدا از `IN_STORE_QR` است.

### ۳.۷ شاخص‌ها

| شاخص | فرمول |
|---|---|
| Orders | `uniqExact(O.id)` |
| Users | `uniqExact(O.wallet_id)` |
| Gross GMV (تومان) | `sum(O.amount) / 10` |
| AOV (تومان) | `sum(O.amount) / 10 / nullIf(uniqExact(O.id), 0)` |
| Voucher Orders | `uniqExactIf(O.id, coalesce(O.voucher_discount_amount, 0) > 0)` |
| Organic Orders | `uniqExactIf(O.id, coalesce(O.voucher_discount_amount, 0) = 0)` |
| Voucher GMV (تومان) | `sumIf(O.amount, coalesce(O.voucher_discount_amount, 0) > 0) / 10` |
| Voucher Cost (تومان) | `sumIf(O.voucher_discount_amount, O.voucher_discount_amount > 0) / 10` |

---

## ۴. معناشناسی زمان

### ۴.۱ سه ستون تاریخ و تفاوتشان

| ستون | معنا | کاربرد |
|---|---|---|
| `registered_date` | تاریخ ثبت سفارش | مبنای KPI روزانه/ماهانه |
| `registered_at` | زمان ثبت سفارش | مبنای ساعت‌بندی و پنجره‌های ساعتی |
| `created_date` | تاریخ ایجاد رکورد | برش پارتیشن (کارایی) |

**قاعده:** تاریخ مبنا را در هر کوئری صریح اعلام کن. `created_date` جایگزین `registered_date` در KPI نیست، مگر کاربر صریحاً بخواهد.

### ۴.۲ بازهٔ نیمه‌باز

همیشه:

```sql
AND O.registered_date >= toDate('2026-11-01')
AND O.registered_date <  toDate('2026-12-01')
```

هیچ‌وقت `BETWEEN` برای تاریخ/زمان. `BETWEEN` باعث دوباره‌شماری مرزها می‌شود.

### ۴.۳ تلهٔ منطقهٔ زمانی در نمایش (مهم)

اگر ستون خروجی از نوع `DateTime` باشد، کلاینت آن را از UTC به تهران (+۳:۳۰) تبدیل می‌کند و ساعت‌ها به شکل `03:30` ظاهر می‌شوند؛ در حالی که داده درست است.

**راه‌حل قطعی:** تاریخ/ساعت را به‌صورت **متن** برگردان:

```sql
concat(
    toString(D.d),
    ' ',
    if(H.hour < 10, '0', ''),
    toString(H.hour),
    ':00:00'
) AS `Date`
```

> این کار خروجی را از هر تبدیل نمایشی مصون می‌کند و ساعت‌ها رند می‌مانند.

### ۴.۴ اختلاف ۱۲۶۰۰ ثانیه (۳:۳۰)

- `12600` ثانیه = ۳ ساعت و ۳۰ دقیقه اختلاف تهران با UTC.
- اگر ستون زمان به UTC ذخیره شده و می‌خواهی سطل‌بندی به وقت تهران باشد:
  ```sql
  toHour(O.registered_at + toIntervalSecond(12600))
  ```
- اگر داده از قبل به وقت تهران ذخیره شده، **هیچ شیفتی نزن**.
- ⚠️ اعتبارسنجی لازم: کدام حالت درست است، باید یک بار با مقایسهٔ توزیع ساعتی و ساعت واقعی روز تأیید شود. در گزارش‌های این پروژه، منطق مرجع کاربر `toHour(O.registered_at)` **بدون شیفت** بود و همان مبنا قرار گرفت.

### ۴.۵ ساعت‌بندی

```sql
toHour(O.registered_at) AS hour
```

شبکهٔ کامل ۲۴ ساعته (تا ساعت‌های بدون فروش هم بیایند):

```sql
hours AS (SELECT number AS hour FROM numbers(24)),
...
FROM base B
CROSS JOIN hours H
LEFT JOIN hourly HO
    ON HO.venture_id = B.venture_id
   AND HO.hour = H.hour
```

### ۴.۶ سهم تجمعی ساعتی (الگوی Run-Rate)

```sql
sum(x) OVER (ORDER BY hour ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
    / nullIf(total_x, 0) * 100
```

ساعت ۲۳ همیشه ۱۰۰٪ می‌شود.

### ۴.۷ سهم روزانه از ماه (Pivot)

مخرج، جمع همان ورتیکال در کل ماه است تا مجموع ستون ۱۰۰٪ شود:

```sql
sumIf(orders, vertical = 'DIGITAL') AS digital,
...
sum(digital) AS t_digital
...
coalesce(P.digital, 0) / nullIf(T.t_digital, 0) * 100
```

### ۴.۸ پنجره‌های نسبی

| نیاز | عبارت |
|---|---|
| N ساعت پیش تا M ساعت پیش | `registered_at >= now() - toIntervalHour(N) AND registered_at < now() - toIntervalHour(M)` |
| امروز از ۰۰:۰۰ تا ساعت X | `registered_at >= toDateTime(toDate(now())) AND registered_at < toDateTime(toDate(now())) + toIntervalHour(X)` |
| دیروز کامل | `registered_at >= toDateTime(toDate(now()) - 1) AND registered_at < toDateTime(toDate(now()))` |
| N روز اخیر + امروز | `registered_date >= toDate(now()) - N AND registered_date <= toDate(now())` |
| N روز اخیر تا دیروز | `registered_date >= toDate(now()) - N AND registered_date < toDate(now())` |

> در پنجره‌های نسبی، `created_date` را هم پویا کن: `created_date >= toDate(now()) - 2`.

### ۴.۹ چند بازهٔ جدا

```sql
AND (
    (O.registered_date >= toDate('2025-10-27') AND O.registered_date < toDate('2025-12-28'))
    OR (O.registered_date >= toDate('2026-03-20') AND O.registered_date < toDate('2026-12-05'))
)
```

و برای برش پارتیشن، بازهٔ پوشا: `created_date >= '2025-10-27' AND created_date < '2026-12-05'`.

### ۴.۱۰ فهرست ماه‌های مشخص

```sql
AND toStartOfMonth(toDate(O.registered_date)) IN (
    toDate('2025-11-01'), toDate('2025-12-01'),
    toDate('2026-11-01'), toDate('2026-12-01')
)
```

> هرگز `toMonth(date)` تنها نگذار؛ ماه‌های سال‌های مختلف روی هم می‌افتند. همیشه `toStartOfMonth` یا `(toYear, toMonth)`.

---

## ۵. کتابخانهٔ الگوهای کوئری

هر الگو، اسکلت تأییدشده است. برای استفاده، فیلترها و ستون‌ها را طبق درخواست تغییر بده.

### P01 — فروش روزانه به تفکیک مرچنت

```sql
WITH
cd AS (
    SELECT vid, any(merchant_name) AS merchant_name, any(vertical) AS vertical, any(category) AS category
    FROM (SELECT toUInt64(venture_id) AS vid, merchant_name, vertical, category FROM minio_db.commercial_data)
    GROUP BY vid
)
SELECT
    toDate(O.registered_date) AS `Date`,
    CD.merchant_name AS `Merchant Name`,
    CD.vertical AS `Vertical`,
    CD.category AS `Category`,
    O.merchant_type AS `Merchant Type`,
    uniqExact(O.id) AS `Order`,
    round(sum(O.amount) / 10, 2) AS `GMV_Toman`
FROM fms_credit.tbl_order O
LEFT JOIN cd CD ON CD.vid = toUInt64(O.venture_id)
WHERE O.status = 'SETTLE'
AND O.merchant_type = 'ONLINE'
AND O.created_date >= '2026-11-01'
AND O.registered_date >= toDate('2026-11-01')
AND O.registered_date < toDate('2026-12-01')
GROUP BY `Date`, CD.merchant_name, CD.vertical, CD.category, O.merchant_type
ORDER BY `Date`, `GMV_Toman` DESC;
```

### P02 — فروش ماهانه به تفکیک ورتیکال

```sql
WITH
cd AS (
    SELECT vid, any(vertical) AS vertical
    FROM (SELECT toUInt64(venture_id) AS vid, vertical FROM minio_db.commercial_data)
    GROUP BY vid
)
SELECT
    toStartOfMonth(toDate(O.registered_date)) AS `Month`,
    upper(coalesce(C.vertical, '')) AS `Vertical`,
    uniqExact(O.id) AS `Order`,
    round(sum(O.amount) / 10, 2) AS `GMV_Toman`
FROM fms_credit.tbl_order O
LEFT JOIN cd C ON C.vid = toUInt64(O.venture_id)
WHERE O.status = 'SETTLE'
AND O.merchant_type = 'ONLINE'
AND O.registered_date >= toDate('2026-01-01')
AND O.registered_date <  toDate('2027-01-01')
GROUP BY `Month`, `Vertical`
ORDER BY `Month`, `GMV_Toman` DESC;
```

### P03 — تفکیک Payment Method با AOV

```sql
SELECT
    toDate(O.registered_date) AS `Date`,
    upper(CD.vertical) AS `Vertical`,
    CD.category AS `Category`,
    O.payment_method_type AS `Payment_Method`,
    uniqExact(O.id) AS `Orders`,
    round(sum(O.amount) / 10, 2) AS `GMV_Toman`,
    round(sum(O.amount) / 10 / nullIf(uniqExact(O.id), 0), 2) AS `AOV_Toman`
FROM fms_credit.tbl_order O
JOIN minio_db.commercial_data CD ON toUInt64(CD.venture_id) = toUInt64(O.venture_id)
WHERE O.status = 'SETTLE'
AND O.merchant_type = 'ONLINE'
AND O.registered_date >= toDate('2026-12-01')
AND O.registered_date <  toDate('2026-12-06')
GROUP BY `Date`, `Vertical`, `Category`, `Payment_Method`
ORDER BY `Date`, `Vertical`, `Category`, `Payment_Method`;
```

### P04 — ستون‌های ووچر و ارگانیک

```sql
SELECT
    toDate(O.registered_date) AS `date`,
    coalesce(C.vertical, '') AS `vertical`,
    O.merchant_type AS `merchant type`,
    O.payment_method_type AS `Payment Methode type`,
    uniqExact(O.id) AS `Order`,
    round(sum(O.amount) / 10, 2) AS `GMV`,
    round(sum(coalesce(O.voucher_discount_amount, 0)) / 10, 2) AS `Voucher_Amount_toman`,
    uniqExactIf(O.id, coalesce(O.voucher_discount_amount, 0) = 0) AS `organic orders ( orders without voucher)`
FROM fms_credit.tbl_order O
LEFT JOIN cd C ON C.vid = toUInt64(O.venture_id)
WHERE O.status = 'SETTLE'
GROUP BY `date`, `vertical`, `merchant type`, `Payment Methode type`;
```

### P05 — شبکهٔ ساعتی کامل برای هر مرچنت

```sql
WITH
params AS (SELECT toDate('2026-11-23') AS d),
scope AS (SELECT arrayJoin([674, 685, 896, 644, 1008]) AS venture_id),
base AS (
    SELECT
        toUInt64(O.venture_id) AS venture_id,
        upper(CD.vertical) AS vertical,
        any(CD.merchant_name) AS merchant_name,
        any(CD.category) AS category
    FROM fms_credit.tbl_order O
    JOIN minio_db.commercial_data CD ON toUInt64(CD.venture_id) = toUInt64(O.venture_id)
    WHERE O.status = 'SETTLE'
    AND O.merchant_type = 'ONLINE'
    AND toUInt64(O.venture_id) IN (SELECT venture_id FROM scope)
    AND toDate(O.registered_date) = (SELECT d FROM params)
    GROUP BY venture_id, upper(CD.vertical)
),
hours AS (SELECT number AS hour FROM numbers(24)),
hourly AS (
    SELECT
        toUInt64(O.venture_id) AS venture_id,
        toHour(O.registered_at) AS hour,
        uniqExact(O.id) AS orders,
        sum(O.amount) AS gmv_raw
    FROM fms_credit.tbl_order O
    WHERE O.status = 'SETTLE'
    AND O.merchant_type = 'ONLINE'
    AND toUInt64(O.venture_id) IN (SELECT venture_id FROM scope)
    AND toDate(O.registered_date) = (SELECT d FROM params)
    GROUP BY venture_id, hour
)
SELECT
    B.venture_id AS `Venture ID`,
    B.merchant_name AS `Merchant Name`,
    B.vertical AS `Vertical`,
    B.category AS `Category`,
    concat(toString((SELECT d FROM params)), ' ', if(H.hour < 10, '0', ''), toString(H.hour), ':00:00') AS `Date`,
    coalesce(HO.orders, 0) AS `Order`,
    round(coalesce(HO.gmv_raw, 0) / 10, 2) AS `GMV`
FROM base B
CROSS JOIN hours H
LEFT JOIN hourly HO ON HO.venture_id = B.venture_id AND HO.hour = H.hour
ORDER BY B.vertical, B.venture_id, H.hour;
```

### P06 — تجمیع ساعتی در سطح اکانت منیجر

```sql
WITH
cd AS (
    SELECT vid, any(vertical) AS vertical, any(category) AS category, any(account_manager) AS account_manager
    FROM (SELECT toUInt64(venture_id) AS vid, vertical, category, account_manager FROM minio_db.commercial_data)
    GROUP BY vid
),
days AS (SELECT arrayJoin([toDate('2026-11-26'), toDate('2026-11-27'), toDate('2026-11-28')]) AS d),
hours AS (SELECT number AS hour FROM numbers(24)),
slots AS (SELECT D.d AS d, H.hour AS hour FROM days D CROSS JOIN hours H),
base AS (
    SELECT DISTINCT
        coalesce(C.vertical, '') AS vertical,
        coalesce(C.category, '') AS category,
        O.merchant_type AS merchant_type,
        coalesce(C.account_manager, '') AS account_manager
    FROM fms_credit.tbl_order O
    LEFT JOIN cd C ON C.vid = toUInt64(O.venture_id)
    WHERE O.status = 'SETTLE'
    AND O.created_date >= '2026-11-24'
    AND O.registered_date >= toDate('2026-11-26')
    AND O.registered_date <  toDate('2026-11-29')
),
hourly AS (
    SELECT
        coalesce(C.vertical, '') AS vertical,
        coalesce(C.category, '') AS category,
        O.merchant_type AS merchant_type,
        coalesce(C.account_manager, '') AS account_manager,
        toDate(O.registered_date) AS d,
        toHour(O.registered_at) AS hour,
        uniqExact(O.id) AS orders,
        sum(O.amount) AS gmv_raw,
        uniqExactIf(O.id, coalesce(O.voucher_discount_amount, 0) > 0) AS voucher_orders,
        sumIf(O.amount, coalesce(O.voucher_discount_amount, 0) > 0) AS voucher_gmv_raw,
        sumIf(coalesce(O.voucher_discount_amount, 0), coalesce(O.voucher_discount_amount, 0) > 0) AS voucher_discount_raw
    FROM fms_credit.tbl_order O
    LEFT JOIN cd C ON C.vid = toUInt64(O.venture_id)
    WHERE O.status = 'SETTLE'
    AND O.created_date >= '2026-11-24'
    AND O.registered_date >= toDate('2026-11-26')
    AND O.registered_date <  toDate('2026-11-29')
    GROUP BY vertical, category, merchant_type, account_manager, d, hour
)
SELECT
    B.vertical AS `Vertical`,
    B.category AS `Category`,
    B.merchant_type AS `Merchant Type`,
    B.account_manager AS `Account Manager`,
    concat(toString(S.d), ' ', if(S.hour < 10, '0', ''), toString(S.hour), ':00:00') AS `Date`,
    if(S.hour < 16, '12-16', '16-24') AS `Hour Slot`,
    coalesce(H.orders, 0) AS `Order`,
    round(coalesce(H.gmv_raw, 0) / 10, 2) AS `GMV_Toman`,
    coalesce(H.voucher_orders, 0) AS `Voucher Order`,
    round(coalesce(H.voucher_gmv_raw, 0) / 10, 2) AS `Voucher GMV_Toman`,
    round(coalesce(H.voucher_discount_raw, 0) / 10, 2) AS `Voucher Discount_Toman`
FROM base B
CROSS JOIN slots S
LEFT JOIN hourly H
    ON H.vertical = B.vertical AND H.category = B.category
   AND H.merchant_type = B.merchant_type AND H.account_manager = B.account_manager
   AND H.d = S.d AND H.hour = S.hour
ORDER BY B.vertical, B.category, B.merchant_type, B.account_manager, S.d, S.hour;
```

### P07 — سهم تجمعی ساعتی روز مرجع

```sql
WITH
params AS (SELECT toDate('2025-11-28') AS d),
hours AS (SELECT number AS hour FROM numbers(24)),
hourly AS (
    SELECT toHour(O.registered_at) AS hour, uniqExact(O.id) AS orders, sum(O.amount) AS gmv_raw
    FROM fms_credit.tbl_order O
    WHERE O.status = 'SETTLE'
    AND O.merchant_type = 'ONLINE'
    AND (O.payment_method_type IS NULL OR O.payment_method_type != 'POSTPAID')
    AND O.registered_at >= toDateTime((SELECT d FROM params))
    AND O.registered_at <  toDateTime((SELECT d FROM params)) + toIntervalDay(1)
    GROUP BY hour
),
grid AS (
    SELECT H.hour AS hour, coalesce(HO.orders, 0) AS orders, coalesce(HO.gmv_raw, 0) AS gmv_raw
    FROM hours H LEFT JOIN hourly HO ON HO.hour = H.hour
),
totals AS (SELECT sum(orders) AS t_orders, sum(gmv_raw) AS t_gmv FROM grid)
SELECT
    G.hour AS `Hour`,
    printf('%.0f%%', sum(G.orders) OVER (ORDER BY G.hour ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) / nullIf(T.t_orders, 0) * 100) AS `Target Order`,
    printf('%.0f%%', sum(G.gmv_raw) OVER (ORDER BY G.hour ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) / nullIf(T.t_gmv, 0) * 100) AS `Target GMV`
FROM grid G CROSS JOIN totals T
ORDER BY G.hour;
```

### P08 — سهم روزانهٔ هر ورتیکال از ماه (Pivot)

```sql
WITH
params AS (SELECT toDate('2025-12-01') AS start_d, toDate('2026-01-01') AS end_d),
cd AS (
    SELECT vid, any(vertical) AS vertical
    FROM (SELECT toUInt64(venture_id) AS vid, vertical FROM minio_db.commercial_data)
    GROUP BY vid
),
days AS (SELECT (SELECT start_d FROM params) + number AS d FROM numbers(31)),
daily AS (
    SELECT toDate(O.registered_date) AS d, upper(coalesce(C.vertical, '')) AS vertical, uniqExact(O.id) AS orders
    FROM fms_credit.tbl_order O
    LEFT JOIN cd C ON C.vid = toUInt64(O.venture_id)
    WHERE O.status = 'SETTLE'
    AND O.merchant_type = 'ONLINE'
    AND O.registered_date >= (SELECT start_d FROM params)
    AND O.registered_date <  (SELECT end_d FROM params)
    GROUP BY d, vertical
),
pivoted AS (
    SELECT d,
        sumIf(orders, vertical = 'DIGITAL') AS digital,
        sumIf(orders, vertical = 'FASHION') AS fashion,
        sumIf(orders, vertical = 'FMCG') AS fmcg,
        sumIf(orders, vertical = 'GOLD') AS gold,
        sumIf(orders, vertical = 'H&B') AS hb,
        sumIf(orders, vertical = 'HOME') AS home,
        sumIf(orders, vertical = 'SERVICES') AS services,
        sumIf(orders, vertical = 'SNAPP-VENTURE') AS snapp
    FROM daily GROUP BY d
),
tot AS (
    SELECT sum(digital) AS t_digital, sum(fashion) AS t_fashion, sum(fmcg) AS t_fmcg, sum(gold) AS t_gold,
           sum(hb) AS t_hb, sum(home) AS t_home, sum(services) AS t_services, sum(snapp) AS t_snapp
    FROM pivoted
)
SELECT
    toString(D.d) AS `تاریخ`,
    printf('%.2f%%', coalesce(P.digital, 0) / nullIf(T.t_digital, 0) * 100) AS `DIGITAL`,
    printf('%.2f%%', coalesce(P.fashion, 0) / nullIf(T.t_fashion, 0) * 100) AS `FASHION`,
    printf('%.2f%%', coalesce(P.fmcg, 0) / nullIf(T.t_fmcg, 0) * 100) AS `FMCG`,
    printf('%.2f%%', coalesce(P.gold, 0) / nullIf(T.t_gold, 0) * 100) AS `GOLD`,
    printf('%.2f%%', coalesce(P.hb, 0) / nullIf(T.t_hb, 0) * 100) AS `H&B`,
    printf('%.2f%%', coalesce(P.home, 0) / nullIf(T.t_home, 0) * 100) AS `Home`,
    printf('%.2f%%', coalesce(P.services, 0) / nullIf(T.t_services, 0) * 100) AS `Services`,
    printf('%.2f%%', coalesce(P.snapp, 0) / nullIf(T.t_snapp, 0) * 100) AS `Snapp-Venture`
FROM days D LEFT JOIN pivoted P ON P.d = D.d CROSS JOIN tot T
ORDER BY D.d;
```

### P09 — شمارش مرچنت اکتیو در ساعت و روز

```sql
active_hour AS (
    SELECT
        coalesce(C.vertical, '') AS vertical,
        coalesce(C.category, '') AS category,
        O.merchant_type AS merchant_type,
        coalesce(C.account_manager, '') AS account_manager,
        toDate(O.registered_date) AS d,
        toHour(O.registered_at) AS hour,
        uniqExact(toUInt64(O.venture_id)) AS active_merchants
    FROM fms_credit.tbl_order O
    LEFT JOIN cd C ON C.vid = toUInt64(O.venture_id)
    WHERE O.status = 'SETTLE'
    GROUP BY vertical, category, merchant_type, account_manager, d, hour
),
active_day AS (
    SELECT
        coalesce(C.vertical, '') AS vertical,
        coalesce(C.category, '') AS category,
        O.merchant_type AS merchant_type,
        coalesce(C.account_manager, '') AS account_manager,
        toDate(O.registered_date) AS d,
        uniqExact(toUInt64(O.venture_id)) AS active_merchants
    FROM fms_credit.tbl_order O
    LEFT JOIN cd C ON C.vid = toUInt64(O.venture_id)
    WHERE O.status = 'SETTLE'
    GROUP BY vertical, category, merchant_type, account_manager, d
)
```

> اگر منظور «کل مرچنت‌های اکتیو شرکت در آن ساعت» است، `GROUP BY` را به `d, hour` (و برای روز به `d`) محدود کن.

### P10 — فهرست آیدی هاردکد

```sql
scope AS (
    SELECT arrayJoin([
        2017, 1321, 13038, 2794, 16010
    ]) AS venture_id
),
...
AND toUInt64(O.venture_id) IN (SELECT venture_id FROM scope)
```

> قبل از تولید، فهرست را تکرارزدایی کن؛ آیدی تکراری در `arrayJoin` ردیف تکراری می‌سازد.

### P11 — فهرست نام مرچنت

```sql
AND lower(trim(CD.merchant_name)) IN (
    'jazireh-mokamel', 'hi-ziba', 'daro-baz', 'zhino-derm'
)
```

> `IN` تطبیق دقیق است. اگر نام در دیتابیس شکل دیگری دارد، از `LIKE '%name%'` استفاده کن یا اول با یک کوئری جست‌وجو، نام‌های واقعی را استخراج کن.

### P12 — شبکهٔ روزانه با صفر برای روزهای بدون فروش

```sql
days AS (SELECT toDate(now()) - 5 + number AS d FROM numbers(6)),
agg AS (
    SELECT toDate(O.registered_date) AS d, uniqExact(O.id) AS orders, sum(O.amount) AS gmv_raw
    FROM fms_credit.tbl_order O
    WHERE O.status = 'SETTLE'
    AND O.registered_date >= toDate(now()) - 5
    AND O.registered_date <= toDate(now())
    GROUP BY d
)
SELECT D.d AS `Date`, coalesce(A.orders, 0) AS `Order`, round(coalesce(A.gmv_raw, 0) / 10, 2) AS `GMV_Toman`
FROM days D LEFT JOIN agg A ON A.d = D.d
ORDER BY D.d;
```

### P13 — تشخیص ونچرهای بدون تطبیق در دیکشنری

```sql
WITH
cd AS (SELECT toUInt64(venture_id) AS vid FROM minio_db.commercial_data GROUP BY vid)
SELECT
    toUInt64(O.venture_id) AS `Venture ID`,
    uniqExact(O.id) AS `Order`,
    round(sum(O.amount) / 10, 2) AS `GMV`,
    min(toDate(O.registered_date)) AS `First Date`,
    max(toDate(O.registered_date)) AS `Last Date`
FROM fms_credit.tbl_order O
WHERE O.status = 'SETTLE'
AND toUInt64(O.venture_id) NOT IN (SELECT vid FROM cd)
GROUP BY `Venture ID`
ORDER BY `GMV` DESC;
```

و در خروجی اصلی، پرچم تطبیق:

```sql
cd AS (
    SELECT vid, any(vertical) AS vertical, toUInt8(1) AS is_matched
    FROM (SELECT toUInt64(venture_id) AS vid, vertical FROM minio_db.commercial_data)
    GROUP BY vid
),
...
if(coalesce(C.is_matched, 0) = 1, 'MATCHED', 'NOT MATCHED') AS `In Commercial Data`
```

### P14 — تارگت و Run-Rate

```sql
WITH params AS (
    SELECT
        toDate('{{target_month}}') AS target_month,
        toStartOfMonth(addMonths(toDate('{{target_month}}'), -1)) AS last_month,
        toStartOfMonth(addMonths(toDate('{{target_month}}'), -12)) AS last_year_target
),
monthly AS (
    SELECT
        toStartOfMonth(O.registered_date) AS month,
        upper(CD.vertical) AS vertical,
        uniqExact(O.id) AS orders,
        sum(O.amount) / 10 AS gmv_toman
    FROM fms_credit.tbl_order O
    INNER JOIN minio_db.commercial_data CD ON toUInt64(CD.venture_id) = toUInt64(O.venture_id)
    WHERE O.status = 'SETTLE'
    AND O.merchant_type = 'ONLINE'
    AND O.payment_method_type = 'INSTALLMENT'
    GROUP BY month, vertical
)
SELECT
    M.vertical AS `Vertical`,
    sumIf(M.orders, M.month = P.last_month) AS `Orders Last Month`,
    sumIf(M.orders, M.month = P.last_year_target) AS `Orders Last Year`,
    round(sumIf(M.gmv_toman, M.month = P.last_month) / nullIf(sumIf(M.orders, M.month = P.last_month), 0), 0) AS `AOV Last Month`
FROM monthly M CROSS JOIN params P
GROUP BY M.vertical
ORDER BY `Orders Last Month` DESC;
```

### P15 — درصد تحقق تارگت با تقسیم ساعتی

```sql
WITH
params AS (
    SELECT
        toDate('2026-11-23') AS report_date,
        toDate('2025-11-28') AS ref_date,
        toIntervalSecond(12600) AS shift,
        toHour(now()) AS cutoff_hour
),
targets AS (
    SELECT 'DIGITAL' AS vertical, 8548 AS t_orders, 80696604951 AS t_gmv_toman
    UNION ALL SELECT 'FASHION', 27891.05614, 124837387544
),
report_agg AS (
    SELECT upper(CD.vertical) AS vertical, uniqExact(O.id) AS day_orders, sum(O.amount) / 10 AS day_gmv_toman
    FROM fms_credit.tbl_order O
    INNER JOIN minio_db.commercial_data CD ON toUInt64(CD.venture_id) = toUInt64(O.venture_id)
    WHERE O.status = 'SETTLE'
    AND O.merchant_type = 'ONLINE'
    AND O.payment_method_type = 'INSTALLMENT'
    AND toDate(O.registered_at - (SELECT shift FROM params)) = (SELECT report_date FROM params)
    GROUP BY vertical
),
ref_agg AS (
    SELECT
        upper(CD.vertical) AS vertical,
        countIf(toHour(O.registered_at - (SELECT shift FROM params)) <= (SELECT cutoff_hour FROM params)) AS ref_orders_until_hour,
        uniqExact(O.id) AS ref_orders_full_day,
        sumIf(O.amount, toHour(O.registered_at - (SELECT shift FROM params)) <= (SELECT cutoff_hour FROM params)) AS ref_gmv_until_hour,
        sum(O.amount) AS ref_gmv_full_day
    FROM fms_credit.tbl_order O
    INNER JOIN minio_db.commercial_data CD ON toUInt64(CD.venture_id) = toUInt64(O.venture_id)
    WHERE O.status = 'SETTLE'
    AND O.merchant_type = 'ONLINE'
    AND O.payment_method_type = 'INSTALLMENT'
    AND toDate(O.registered_at - (SELECT shift FROM params)) = (SELECT ref_date FROM params)
    GROUP BY vertical
)
SELECT
    R.vertical AS `Vertical`,
    R.day_orders AS `Orders Today`,
    round(R.day_gmv_toman, 2) AS `GMV Today (Toman)`,
    round(coalesce(F.ref_orders_until_hour, 0) / nullIf(F.ref_orders_full_day, 0) * 100, 2) AS `Order PCT%`,
    round(coalesce(F.ref_gmv_until_hour, 0) / nullIf(F.ref_gmv_full_day, 0) * 100, 2) AS `GMV PCT%`,
    round(coalesce(F.ref_orders_until_hour, 0) / nullIf(F.ref_orders_full_day, 0) * T.t_orders, 2) AS `Target Order till now`,
    round(coalesce(F.ref_gmv_until_hour, 0) / nullIf(F.ref_gmv_full_day, 0) * T.t_gmv_toman, 2) AS `Target GMV till now`
FROM report_agg R
LEFT JOIN ref_agg F ON F.vertical = R.vertical
LEFT JOIN targets T ON T.vertical = R.vertical
ORDER BY `Vertical`;
```

> در این الگو، تارگت‌ها **تومان** هستند و تقسیم بر ۱۰ نمی‌شوند.

### P16 — کنترل‌های کیفیت پیش از گزارش

```sql
SELECT status, count() FROM fms_credit.tbl_order GROUP BY status ORDER BY count() DESC;
SELECT merchant_type, count() FROM fms_credit.tbl_order GROUP BY merchant_type ORDER BY count() DESC;
SELECT payment_method_type, count() FROM fms_credit.tbl_order GROUP BY payment_method_type ORDER BY count() DESC;
SELECT
    toUInt64(venture_id) AS venture_id,
    count() AS dictionary_rows
FROM minio_db.commercial_data
GROUP BY venture_id
HAVING dictionary_rows > 1;
```

---

## ۶. تله‌های ClickHouse و راه‌حل

| # | تله | نشانه | راه‌حل |
|---|---|---|---|
| ۱ | هم‌نامی ستون و alias در CTE | `Code: 215 NOT_AN_AGGREGATE` | زیرکوئری با نام متفاوت (`cast_vid`) |
| ۲ | `format('{:.2f}%')` | `Code: 36 BAD_ARGUMENTS` | `printf('%.2f%%', x)` |
| ۳ | نمایش DateTime با شیفت +۳:۳۰ | ساعت‌ها `03:30` می‌شوند | `concat`/`toString` برای خروجی متنی |
| ۴ | `count()` در join | تعداد ردیف، نه سفارش | `uniqExact(O.id)` |
| ۵ | تکرار در `commercial_data` | مبالغ چندبرابر | CTE تک‌ردیفی با `any()` |
| ۶ | `!= 'POSTPAID'` | ردیف‌های NULL هم حذف می‌شوند | `(IS NULL OR != 'POSTPAID')` |
| ۷ | تقسیم بر صفر | `inf` یا خطا | `nullIf(x, 0)` + `coalesce` |
| ۸ | `toMonth` تنها | ماه‌های چند سال روی هم | `toStartOfMonth` |
| ۹ | `BETWEEN` تاریخی | دوباره‌شماری مرز | بازهٔ نیمه‌باز |
| ۱۰ | کوئری سنگین | `transport error 500` | تجمیع زودهنگام + `created_date` |
| ۱۱ | آیدی تکراری در `arrayJoin` | ردیف تکراری | تکرارزدایی فهرست |
| ۱۲ | شکل حروف ورتیکال | گروه‌های جدا برای `DIGITAL`/`digital` | `upper()` |
| ۱۳ | تفاوت نام مرچنت | `IN` چیزی برنمی‌گرداند | `lower(trim(...))` یا `LIKE` |
| ۱۴ | جمع درصد | عدد بی‌معنا | `avgIf` یا وزن‌دهی |
| ۱۵ | خط خالی داخل SQL | سبک نامطلوب کاربر | فشرده بنویس |

---

## ۷. قرارداد خروجی

1. **نام ستون‌ها** دقیقاً همان چیزی باشد که کاربر نوشته (حتی با غلط املایی مثل `Payment Methode`).
2. **ترتیب ستون‌ها** حفظ شود؛ ستون اضافه بدون اجازه نگذار.
3. **واحد پول** در نام ستون بیاید: `GMV_Toman` نه `GMV`.
4. **تاریخ** اگر ساعت‌بندی مهم است، متنی برگردد.
5. **درصدها** با دو رقم اعشار و علامت `%`.
6. **مرتب‌سازی** پیش‌فرض: تاریخ صعودی، بعد مبلغ نزولی.
7. **بدون خط خالی** داخل بلوک SQL.
8. اگر فیلتری اضافه یا حذف شد، **در یک جمله** پایین کوئری توضیح بده.

---

## ۸. چک‌لیست پیش از تحویل

- [ ] `status = 'SETTLE'` هست (مگر خلافش خواسته شده).
- [ ] `merchant_type` مطابق درخواست است.
- [ ] بازهٔ تاریخ نیمه‌باز است.
- [ ] `created_date` برای برش پارتیشن ست شده.
- [ ] مبالغ تقسیم بر ۱۰ شده‌اند.
- [ ] `commercial_data` تک‌ردیفی شده.
- [ ] شمارش سفارش با `uniqExact(O.id)` است.
- [ ] تقسیم‌ها `nullIf` دارند.
- [ ] درصدها با `printf` ساخته شده‌اند، نه `format`.
- [ ] ستون‌های خروجی دقیقاً مطابق درخواست و به همان ترتیب‌اند.
- [ ] خط خالی داخل SQL نیست.
- [ ] فیلترهای «استاندارد» بی‌اجازه اضافه نشده‌اند.

---

## ۹. ابهامات باز (نباید هاردکد شوند)

| ابهام | وضعیت | اقدام پیشنهادی در افزونه |
|---|---|---|
| ستون تاریخ مبنا | بین `registered_date`، `registered_at`، `created_date` | از کاربر بپرس یا پیش‌فرض `registered_date` با یادداشت |
| سیاست `deleted_at` | مشخص نیست | به‌عنوان گزینهٔ قابل تنظیم |
| ردیف معتبر در `commercial_data` | ستون زمان‌دار تأیید نشده | `any()` + هشدار QA |
| شیفت ۱۲۶۰۰ ثانیه | بسته به ذخیره‌سازی UTC/تهران | گزینهٔ «ساعت تهران / ساعت خام» |
| نگاشت نهایی Payment Method | مقادیر تأیید نشده | از دیتابیس بخوان، هاردکد نکن |
| دامنهٔ ورتیکال‌ها | هفت ورتیکال + Snapp-Venture | فهرست قابل ویرایش |

---

## ۱۰. معماری پیشنهادی افزونهٔ کروم

### ۱۰.۱ اجزا

```text
extension/
├─ manifest.json            # Manifest V3
├─ src/
│  ├─ background.js         # service worker: مدیریت تنظیمات، پیام‌ها
│  ├─ content/
│  │  ├─ injector.js        # تزریق پنل کنار ادیتور SQL
│  │  └─ panel.css
│  ├─ panel/
│  │  ├─ Panel.tsx          # UI: انتخاب الگو، پارامترها، پیش‌نمایش
│  │  └─ components/
│  ├─ core/
│  │  ├─ templates.ts       # رجیستری الگوها (بخش ۵)
│  │  ├─ params.ts          # استخراج و اعتبارسنجی پارامترها
│  │  ├─ builder.ts         # تولید SQL از الگو + پارامتر
│  │  ├─ validator.ts       # چک‌لیست بخش ۸ به‌صورت قاعده
│  │  └─ formatter.ts       # قالب‌بندی خروجی و درصدها
│  └─ storage/
│     └─ snippets.ts        # کوئری‌های ذخیره‌شدهٔ کاربر
└─ tests/
   └─ builder.spec.ts       # تست‌های پذیرش بخش ۱۰.۴
```

### ۱۰.۲ قرارداد ماشین‌خوان الگوها

```json
{
  "id": "P01",
  "name": "فروش روزانه به تفکیک مرچنت",
  "intent": ["daily_sales", "merchant_breakdown"],
  "required_params": ["start_date", "end_date"],
  "optional_params": {
    "merchant_type": "ONLINE",
    "payment_method": null,
    "exclude_postpaid": false,
    "exclude_snapp_venture": false,
    "venture_ids": []
  },
  "output_columns": ["Date", "Merchant Name", "Vertical", "Category", "Merchant Type", "Order", "GMV_Toman"],
  "guarantees": ["half_open_range", "toman", "uniq_order", "deduped_dictionary"],
  "sql": "..."
}
```

**قواعد ساخت (`builder.ts`):**

1. `required_params` خالی نباشد.
2. بازهٔ تاریخ همیشه نیمه‌باز تولید شود.
3. `created_date` خودکار از `start_date` تا `end_date + 1` ست شود.
4. اگر `venture_ids` پر بود، `scope` با `arrayJoin` و **بدون تکرار** ساخته شود.
5. اگر `exclude_postpaid` بود، شرط NULL-safe تزریق شود.
6. اگر `exclude_snapp_venture` بود، `upper(vertical) != 'SNAPP-VENTURE'` تزریق شود.
7. هیچ خط خالی در خروجی نباشد.

### ۱۰.۳ دستورالعمل پیشنهادی برای Code Agent

```text
تو دستیار تولید کوئری برای واحد Commercial اسنپ‌پی هستی.
موتور: ClickHouse. خروجی مالی: تومان (amount/10).

قواعد سخت:
1. سفارش موفق فقط status = 'SETTLE'.
2. بازهٔ تاریخ همیشه نیمه‌باز.
3. شمارش سفارش با uniqExact(O.id)، کاربر با uniqExact(O.wallet_id).
4. commercial_data ممکن است تکراری باشد؛ قبل از join تک‌ردیفی کن.
5. ووچر: coalesce(voucher_discount_amount, 0) > 0.
6. ارگانیک: coalesce(voucher_discount_amount, 0) = 0.
7. تاریخ ساعت‌دار را متنی برگردان تا شیفت نمایشی رخ ندهد.
8. درصد را با printf('%.2f%%', x) بساز، نه format.
9. فیلتر اضافه نکن مگر کاربر خواسته باشد.
10. خط خالی داخل SQL نگذار.

پیش از پاسخ، چک‌لیست بخش ۸ را روی کوئری اجرا کن.
```

### ۱۰.۴ تست‌های پذیرش

| # | ورودی | انتظار |
|---|---|---|
| ۱ | «فروش روزانه مرچنت X از ۱ تا ۵ دسامبر، ONLINE» | ستون‌ها: Date, Merchant Name, Order, GMV_Toman؛ `SETTLE`؛ بازهٔ نیمه‌باز؛ `/10` |
| ۲ | «سهم ساعتی ۲۸ نوامبر ۲۰۲۵» | ۲۴ ردیف؛ ساعت ۲۳ = ۱۰۰٪؛ `printf` |
| ۳ | «فروش بدون POSTPAID» | شرط NULL-safe؛ ردیف‌های NULL حذف نشوند |
| ۴ | «همهٔ مرچنت‌ها حتی بدون ووچر» | `uniqExactIf`/`sumIf`؛ بدون `WHERE voucher` |
| ۵ | «مرچنت‌های بدون تطبیق در دیکشنری» | `LEFT JOIN` + پرچم `NOT MATCHED` |
| ۶ | «تارگت تومانی» | تارگت تقسیم بر ۱۰ **نشود** |
| ۷ | «خروجی ساعتی رند» | ستون تاریخ از نوع String؛ الگوی `HH:00:00` |

---

## ۱۱. فهرست Do / Don't

**Do**

- `uniqExact(O.id)` برای سفارش، `uniqExact(O.wallet_id)` برای کاربر.
- `nullIf` در همهٔ مخرج‌ها.
- `coalesce` برای مقادیر خالی در خروجی.
- `upper()` برای ورتیکال.
- `toStartOfMonth` برای ماه.
- `printf` برای درصد.
- `numbers(n)` + `LEFT JOIN` برای شبکهٔ کامل.
- `created_date` برای برش پارتیشن.
- توضیح یک‌خطی هر تغییر فیلتر.

**Don't**

- `count()` به‌جای `uniqExact` در join.
- `BETWEEN` برای تاریخ.
- `toMonth` تنها.
- `format('{:.2f}')`.
- `!= 'POSTPAID'` بدون محافظ NULL.
- join مستقیم به `commercial_data` بدون تک‌ردیفی.
- ستون `DateTime` برای خروجی ساعت‌بندی.
- فیلتر خودکار Snapp-Venture یا کتگوری‌های خارج از مدل.
- خط خالی داخل SQL.
- ستون اضافه یا ترتیب متفاوت از درخواست.

---

## ۱۲. واژه‌نامه

| واژه | معنا |
|---|---|
| Venture | مرچنت/فروشگاه در سیستم |
| Vertical | دستهٔ اصلی کسب‌وکار |
| Category | زیردسته |
| Merchant Type | کانال فروش: ONLINE / IN_STORE / IN_STORE_QR / SOCIAL |
| GMV | مجموع مبلغ سفارش‌های موفق |
| NMV | مجموع مبلغ آیتم‌ها |
| AOV | میانگین مبلغ هر سفارش |
| Organic | بدون ووچر |
| SETTLE | وضعیت سفارش موفق |
| Run Rate | پیش‌بینی فروش بر اساس سهم تجمعی ساعت/روز |
| Account Manager | مدیر حساب مرچنت |

---

## پیوست A — نقشهٔ سریع جدول و ستون

```text
fms_credit.tbl_order (O)
  id, venture_id, wallet_id, status, merchant_type, payment_method_type,
  registered_at, registered_date, created_at, created_date,
  amount, discount_amount, voucher_discount_amount,
  voucher_identifier, voucher_group_identifier,
  voucher_merchant_contribution_percentage, deleted_at

minio_db.commercial_data (CD)
  venture_id, merchant_name, vertical, category, account_manager, source

fms_credit.tbl_venture (V)
  id, name, status, callback_url, created_date, pay_now_access, cashback_percentage

fms_credit.tbl_cart (C)        order_id
fms_credit.tbl_cart_item (CI)  cart_id, count, amount
public.DimDate_Persian (DDP)   DateSk, YearMonth, PersianCalendar
app_log.events (E)             event_name, wallet_id, venture_id, venture_name, created_at, payload
```

## پیوست B — نگاشت نیاز به منبع

| نیاز | منبع |
|---|---|
| Orders | `tbl_order.id` + `uniqExact` |
| Users | `tbl_order.wallet_id` + `uniqExact` |
| Gross GMV | `tbl_order.amount / 10` |
| AOV | `GMV / Orders` |
| Voucher orders | `voucher_discount_amount > 0` |
| Organic orders | `voucher_discount_amount` صفر یا خالی |
| Voucher cost | `voucher_discount_amount / 10` |
| Vertical | `commercial_data.vertical` |
| Category | `commercial_data.category` |
| Account Manager | `commercial_data.account_manager` |
| Merchant cohort | اولین سفارش موفق هر `venture_id` |
| User cohort | اولین سفارش موفق هر `wallet_id` |
| Monthly activity | `toStartOfMonth` روی ستون تاریخ مبنا |
