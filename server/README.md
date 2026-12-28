# CalcNote Standalone VPS Backend (`server/`)

خادم مستقل مبني على **Node.js 22 + TypeScript + Fastify + WebSocket + PostgreSQL 16 (`pg`) + تخزين ملفات محلي خاص**، مضبوط للعمل على خادم **Debian 12** بمواصفات محدودة (**3 vCPU / 960 MB RAM / 1 GB Swap / 20 GB Disk**) دون أي اعتماد على Firestore أو Vercel.

> هذه الحزمة تحتوي على ملفات الخادم الضرورية فقط دون `node_modules` أو `dist` أو أي أسرار أو ملفات `.env` حقيقية، ولم يتم تعديل ملفات التطبيق أو `android/` أو Firebase أو Vercel.

---

## متطلبات التشغيل على VPS Debian 12

- **Docker Engine** و **Docker Compose v2** (`docker compose`).
- **Nginx** (أو Caddy) مع **Certbot** لشهادة TLS (`https://` و`wss://` — إلزامي لتطبيق Android).
- **نطاق (Domain)** موجّه عبر سجل DNS `A` إلى عنوان IP الخاص بالخادم.
- **Swap بسعة 1 GB مفعّل** (مهم لاستقرار الذاكرة مع 960 MB RAM).

---

## خطوات التشغيل السريعة على Debian 12

### 1. تثبيت المتطلبات وفحص الـ Swap
```bash
sudo apt update && sudo apt install -y ca-certificates curl unzip nginx certbot python3-certbot-nginx ufw
# تثبيت Docker الرسمي (إذا لم يكن مثبتاً)
curl -fsSL https://get.docker.com | sudo sh

# التحقق من وجود Swap (يجب أن يظهر ~1G)
free -h
```

### 2. فك ضغط الحزمة في مجلد محمي
```bash
sudo mkdir -p /opt/calc-vault-server
sudo unzip server-deployment.zip -d /opt/calc-vault-server
cd /opt/calc-vault-server
```

### 3. إعداد ملف `.env` (دون وضع أسرار في Git)
```bash
cp .env.example .env
chmod 600 .env

# توليد قيم عشوائية آمنة:
echo "POSTGRES_PASSWORD (hex, آمن داخل URL): $(openssl rand -hex 24)"
echo "PUSH_SESSION_SECRET: $(openssl rand -base64 48)"

nano .env
```
املأ على الأقل القيم التالية داخل `.env`:
- `POSTGRES_PASSWORD=` (استخدم ناتج `openssl rand -hex 24` لتجنب الرموز التي تكسر URL)
- `PUSH_SESSION_SECRET=` (ناتج `openssl rand -base64 48`، لا يقل عن 32 حرفاً)
- `CORS_ALLOWED_ORIGINS=https://localhost,https://YOUR_WEB_DOMAIN` (أضف نطاق الويب الإنتاجي دون `*`)
- اختيارياً: `FCM_PROJECT_ID` و`FCM_CLIENT_EMAIL` و`FCM_PRIVATE_KEY` لإشعارات Wake-up (Data-only فقط دون Firestore).

*(ملاحظة: عند التشغيل عبر `docker-compose.yml`، يتم تجاوز `DATABASE_URL` تلقائياً ليشير إلى الحاوية الداخلية `@postgres:5432`.)*

### 4. تشغيل PostgreSQL وAPI وتطبيق الترحيلات (Migrations)
```bash
docker compose up -d --build
docker compose exec api node dist/migrateCli.js
```
> استخدم `node dist/migrateCli.js` مباشرة داخل الحاوية لتوفير الذاكرة وتجنب كتابة كاش `npm` مع تفعيل `read_only: true`.
> قاعدة البيانات تبدأ **فارغة تماماً** (بدون أي مستخدمين أو بيانات تجريبية).

### 5. التحقق من الصحة
```bash
docker compose ps
curl -sS http://127.0.0.1:8080/api/health
curl -sS http://127.0.0.1:8080/api/time
```
*(اختياري — تشغيل اختبارات التكامل ضد PostgreSQL الحقيقي قبل النشر من بيئة تطوير تحتوي devDependencies: اضبط `TEST_DATABASE_URL` ثم شغّل `npm test`.)*

### 6. إعداد Nginx وTLS وجدار الحماية
```bash
sudo cp nginx.conf.example /etc/nginx/sites-available/calc-vault
sudo nano /etc/nginx/sites-available/calc-vault   # استبدل api.example.com بنطاقك
sudo ln -sf /etc/nginx/sites-available/calc-vault /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d api.example.com

# فتح المنافذ الضرورية فقط (منفذ 8080 و5432 يبقيان داخليين فقط)
sudo ufw allow OpenSSH
sudo ufw allow 'Nginx Full'
sudo ufw enable
```

---

## ميزانية الذاكرة المضبوطة (3 vCPU / 960 MB RAM / 1 GB Swap)

| الخدمة | حد RAM | حد Swap | المعالج | إعدادات رئيسية |
|---|---:|---:|---:|---|
| PostgreSQL 16 | `320m` | `512m` | `1.5 vCPU` | `shm_size=128m`, `shared_buffers=96MB`, `work_mem=4MB`, `maintenance_work_mem=32MB`, `max_connections=30` |
| Node.js API (Fastify + WS) | `288m` | `448m` | `1.5 vCPU` | `--max-old-space-size=224`, `PG_POOL_MAX=8`, `read_only: true`, `init: true`, `tmpfs /tmp:32m` |
| Debian 12 + Docker + Nginx | ~350 MB متبقية | — | — | سجل حاويات محدد (`10m × 3`) |

---

## الصيانة والنسخ الاحتياطي

```bash
# عرض السجلات (منزوعة البيانات الحساسة)
docker compose logs -f --tail=100 api

# نسخ احتياطي لقاعدة البيانات
docker compose exec -T postgres pg_dump -U calc_vault calc_vault | gzip > backup_$(date +%F).sql.gz

# تحديث الخادم لاحقاً دون فقدان البيانات
docker compose up -d --build
docker compose exec api node dist/migrateCli.js
```

---

## ملخص المسارات الرئيسية
- `GET /api/health` — فحص صحة الخادم وقاعدة البيانات.
- `GET /api/time` — وقت الخادم المعتمد (`Date` header).
- `POST /api/push/challenge` & `POST /api/auth/challenge` — تحدي ECDH P-256 أحادي الاستخدام.
- `POST /api/push/session` & `POST /api/auth/session` — إصدار JWT HS256 قصير العمر.
- `POST /api/phones` / `POST /api/phones/lookup` / `GET|PATCH /api/phones/me` — الحسابات.
- `GET|PUT /api/phones/me/sessions` & `POST .../revoke` — إدارة الجلسات وإلغائها.
- `GET|PUT /api/phones/me/contacts-meta` & `status-meta` — مزامنة جهات الاتصال المشفّرة وحالات المشاهدة.
- `GET|POST /api/conversations`, `PATCH /api/conversations/:convId`, `GET|POST|PATCH /api/conversations/:convId/messages`
- `GET|POST|PATCH /api/conversations/:convId/calls`, `GET|POST /api/conversations/:convId/calls/:callId/candidates`
- `GET|POST /api/groups`, `GET /api/groups/invite/:code`, `POST /api/groups/join`, `GET|PATCH|DELETE /api/groups/:groupId`
- `POST /api/groups/:groupId/members`, `DELETE /api/groups/:groupId/members/:memberHash`, `POST /api/groups/:groupId/leave`, `POST /api/groups/:groupId/admins`
- `GET|POST|DELETE /api/groups/:groupId/messages`, `PATCH /api/groups/:groupId/messages/:messageId`
- `GET|POST /api/groups/:groupId/join-requests`, `POST /api/groups/:groupId/join-requests/:requestId/{approve,reject}`, `GET /api/groups/:groupId/audit-log`
- `GET|POST|DELETE /api/statuses`, `PUT|GET /api/statuses/:statusId/views`, `PUT /api/statuses/:statusId/reactions/me`
- `GET|POST /api/channels`, `GET|PATCH|DELETE /api/channels/:channelId`, `POST|DELETE /api/channels/:channelId/follow`
- `GET|POST /api/channels/:channelId/posts`, `PATCH|DELETE /api/channels/:channelId/posts/:postId`
- `POST /api/media`, `GET|DELETE /api/media/:mediaId` — رفع/تنزيل بث مباشر من القرص الخاص.
- `POST /api/push/register`, `POST /api/push/unregister`, `POST /api/push/dispatch` — إشعارات Wake-up مقنّعة اختيارية.
- `GET /ws?token=<JWT>` — قناة WebSocket للمزامنة الفورية ومؤشرات الكتابة/التسجيل للمجموعات.
