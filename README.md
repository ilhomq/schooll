# Цифровое школьное дело Таджикистана — Full-Stack (Node.js + PostgreSQL)

```
dsf-fullstack/
├─ db/schema.sql        схема PostgreSQL: users, schools, documents (+ guardianships, verification_log)
├─ src/server.js        Express API: регистрация/вход (JWT в httpOnly-cookie), документы, публичная проверка
├─ public/index.html    приложение: вход/регистрация, список документов, форма «Добавить документ», QR
├─ public/verify.html   публичная страница проверки (сюда ведёт QR): /verify.html?id=<document.id>
├─ public/demo.html     прежняя демо-версия для презентаций (данные статические)
├─ public/vendor/qrcode.js  QR-библиотека (MIT), отдаётся с вашего сайта
├─ Dockerfile · firebase.json · env.yaml.example · DEPLOY-FIREBASE.md   — деплой на Firebase Hosting + Cloud Run
├─ .env.example · package.json
```
QR-код каждого документа = `https://<ваш-домен>/verify.html?id=<document.id>` (id берётся из базы, а не из демо-данных).
Тот же сервер отдаёт и API, и сайт — отдельный хостинг фронтенда не нужен.

> **Firebase Hosting?** Он отдаёт только статику — для API нужен Cloud Run. Пошаговая инструкция: **DEPLOY-FIREBASE.md**.

## 1. Локальный запуск (5 минут)
```bash
sudo -u postgres psql -c "CREATE USER dsf WITH PASSWORD 'dsf_dev';" -c "CREATE DATABASE dsf OWNER dsf;"
psql "postgres://dsf:dsf_dev@localhost:5432/dsf" -f db/schema.sql
cp .env.example .env     # впишите DATABASE_URL и два секрета: openssl rand -hex 32  (JWT_SECRET и QR_SECRET — разные)
npm install && NODE_ENV=development npm start      # http://localhost:3000
```

## 2. Боевой сервер (Ubuntu 22.04/24.04, свой сервер и домен)
1. **DNS:** A-запись домена (например `myschool.tj`) → IP сервера.
2. **Пакеты:** `sudo apt update && sudo apt install -y postgresql nginx certbot python3-certbot-nginx ufw` и Node.js 20 (`curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - && sudo apt install -y nodejs`).
3. **База:**
   ```bash
   sudo -u postgres psql -c "CREATE USER dsf WITH PASSWORD 'НАДЁЖНЫЙ_ПАРОЛЬ';" -c "CREATE DATABASE dsf OWNER dsf;"
   psql "postgres://dsf:НАДЁЖНЫЙ_ПАРОЛЬ@localhost:5432/dsf" -f db/schema.sql
   ```
4. **Код:** скопируйте папку в `/opt/dsf`, затем `cd /opt/dsf && npm ci --omit=dev` (или `npm install --omit=dev`), `cp .env.example .env` и заполните:
   `DATABASE_URL`, `JWT_SECRET`, `QR_SECRET`, `NODE_ENV=production`, `PORT=3000`. `chmod 600 .env`.
5. **Запуск как служба** `/etc/systemd/system/dsf.service`:
   ```ini
   [Unit]
   Description=Digital School TJ
   After=network.target postgresql.service
   [Service]
   WorkingDirectory=/opt/dsf
   ExecStart=/usr/bin/node src/server.js
   Restart=always
   User=www-data
   [Install]
   WantedBy=multi-user.target
   ```
   `sudo chown -R www-data /opt/dsf && sudo systemctl enable --now dsf && curl localhost:3000/api/health`
6. **Nginx** `/etc/nginx/sites-available/dsf` (затем `ln -s` в `sites-enabled`, `nginx -t && systemctl reload nginx`):
   ```nginx
   server { listen 80; server_name myschool.tj www.myschool.tj;
     location / { proxy_pass http://127.0.0.1:3000; proxy_set_header Host $host;
       proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for; proxy_set_header X-Forwarded-Proto $scheme; } }
   ```
7. **HTTPS:** `sudo certbot --nginx -d myschool.tj -d www.myschool.tj` (QR должен вести на https-адрес).
8. **Файрвол:** `sudo ufw allow OpenSSH && sudo ufw allow 'Nginx Full' && sudo ufw enable` (порт 5432 наружу не открывать).
9. **Проверка:** откройте `https://myschool.tj`, зарегистрируйтесь, добавьте документ, отсканируйте QR телефоном.

## 3. Вариант с Supabase (вместо своего PostgreSQL)
1. Создайте проект → **SQL Editor** → вставьте и выполните `db/schema.sql`.
2. **Project Settings → Database → Connection string (URI)** → в `.env`: `DATABASE_URL=<строка>` и `PGSSL=true`.
3. Node-сервер запускается так же, как в разделе 2 (на VPS, Render, Railway и т. п.). Таблицы в схеме защищены RLS, поэтому встроенный REST Supabase их не отдаёт — доступ только через ваш API.
   Ключи `anon`/`service_role` в браузер не выдавайте — они здесь не нужны.

## 4. Роли и администратор
Публичная регистрация создаёт только `student` и `parent`. Администратора и роль `university` выдаёт владелец:
```sql
UPDATE users SET role='admin' WHERE email='you@myschool.tj';   -- затем выйти и войти снова
INSERT INTO guardianships(parent_id,student_id) SELECT p.id,s.id FROM users p,users s WHERE p.email='mama@…' AND s.email='son@…';
```
Документы, добавленные учеником или родителем, получают статус `pending`; **подтверждает только admin** (кнопка в карточке документа). QR ведёт на страницу, где `pending` показывается как «ожидает верификации».

## 5. API
| Метод и путь | Доступ | Назначение |
|---|---|---|
| `POST /api/auth/register` | все | регистрация `{full_name,email,phone?,password≥8,role,school_id?}` |
| `POST /api/auth/login` · `POST /api/auth/logout` · `GET /api/auth/me` | все / сессия | вход, выход, текущий пользователь |
| `GET /api/schools` | все | список учебных заведений |
| `GET /api/documents` | student, parent, admin | документы пользователя (parent — и привязанных детей; admin — все, `?status=pending`) |
| `POST /api/documents` | student, parent, admin | создать `{type,title?,school_id?,issued_at?,file_url? (https),data_json}`; номер `TJ-CERT-2026-000123` и `qr_hash` выдаёт сервер |
| `PATCH /api/documents/:id/status` | admin | `verified` / `rejected` / `revoked` |
| `GET /api/verify/:docId` | **публично** | `docId` = UUID из QR (или номер документа): статус, тип, номер, школа, дата, имя владельца в маске |

Ответ проверки: `valid` (true только для `verified` и целой записи), `status`: `verified | pending | rejected | revoked | tampered | not_found`.
Оценки на публичной странице скрыты; чтобы показывать их, поставьте `VERIFY_EXPOSE_DATA=true` (сначала согласуйте это с юристом).

## 6. Безопасность
**Уже сделано:** bcrypt (cost 12), JWT в httpOnly+SameSite cookie, лимиты запросов (вход, публичная проверка), валидация (zod), параметризованные SQL-запросы, Helmet + CSP, маскирование имени, экранирование данных в интерфейсе, HMAC-защита записи (`qr_hash`: подмена номера в базе → статус `tampered`), журнал проверок `verification_log`, QR-библиотека отдаётся с вашего сервера (без CDN).
**Перед запуском:**
- `JWT_SECRET` и `QR_SECRET` — случайные, ≥ 32 символов. **Не меняйте `QR_SECRET` после выдачи документов** — все старые QR станут `tampered` (или пересчитайте `qr_hash`).
- Только HTTPS, `NODE_ENV=production`, доступ к БД только с localhost/по VPN.
- Регулярные бэкапы: `pg_dump "$DATABASE_URL" | gzip > dsf-$(date +%F).sql.gz` (cron, хранить копию вне сервера).
- Обновления: `npm audit`, `apt upgrade`. Мониторинг: `journalctl -u dsf -f`, `/api/health`.

## 7. Что в комплект не входит (следующие шаги)
Загрузка самих файлов-сканов (сейчас — только https-ссылка), подтверждение email и сброс пароля, интерфейс привязки родителя к ребёнку (пока SQL), панель создания учебных заведений, подключение к реальным реестрам Минобрнауки и национальной ID-карте, юридическая проработка (персональные данные несовершеннолетних, согласия, хранение данных в стране).
