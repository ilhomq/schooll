-- Цифровое школьное дело Таджикистана · PostgreSQL 13+ (gen_random_uuid() встроен в ядро)
CREATE TYPE user_role  AS ENUM ('student','parent','university','admin');
CREATE TYPE doc_type   AS ENUM ('certificate','transcript','enrollment','reference','medical','award','diploma');
CREATE TYPE doc_status AS ENUM ('pending','verified','rejected','revoked');

CREATE TABLE schools (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  city TEXT NOT NULL,
  region TEXT NOT NULL CHECK (region IN ('Душанбе','Согдийская область','Хатлонская область','ГБАО','РРП')),
  kind TEXT NOT NULL DEFAULT 'school' CHECK (kind IN ('school','college','university')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  role user_role NOT NULL DEFAULT 'student',
  password_hash TEXT NOT NULL,
  school_id INT REFERENCES schools(id) ON DELETE SET NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX users_email_uq ON users (lower(email));
CREATE TABLE guardianships (            -- родитель ↔ ученик
  parent_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (parent_id, student_id)
);
CREATE SEQUENCE doc_number_seq START 1;
CREATE TABLE documents (
  id UUID PRIMARY KEY,                  -- этот id зашит в QR: /verify.html?id=<id>
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  school_id INT REFERENCES schools(id) ON DELETE SET NULL,
  type doc_type NOT NULL,
  title TEXT,
  document_number TEXT NOT NULL UNIQUE, -- напр. TJ-CERT-2026-000123
  file_url TEXT,
  data_json JSONB NOT NULL DEFAULT '{}'::jsonb,   -- оценки и прочие данные
  qr_hash TEXT NOT NULL,                -- HMAC-SHA256(id|number): защита от подмены записи
  status doc_status NOT NULL DEFAULT 'pending',
  issued_at DATE,
  verified_at TIMESTAMPTZ,
  verified_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX documents_user_idx ON documents (user_id, created_at DESC);
CREATE INDEX documents_status_idx ON documents (status);
CREATE TABLE verification_log (         -- журнал проверок по QR (аналитика и антифрод)
  id BIGSERIAL PRIMARY KEY,
  document_id UUID REFERENCES documents(id) ON DELETE SET NULL,
  query TEXT NOT NULL, found BOOLEAN NOT NULL, ip_hash TEXT, ua TEXT,
  at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Supabase: закрываем автоматический REST-доступ к таблицам (сервер ходит под ролью-владельцем, RLS его не затрагивает)
ALTER TABLE schools ENABLE ROW LEVEL SECURITY; ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE guardianships ENABLE ROW LEVEL SECURITY; ALTER TABLE documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE verification_log ENABLE ROW LEVEL SECURITY;

INSERT INTO schools(name,city,region,kind) VALUES
 ('Лицей №1 для одарённых детей','Душанбе','Душанбе','school'),
 ('Таджикский национальный университет (ТНУ)','Душанбе','Душанбе','university'),
 ('Филиал МГУ в Душанбе','Душанбе','Душанбе','university'),
 ('Гимназия №1','Худжанд','Согдийская область','school'),
 ('Школа №5','Бохтар','Хатлонская область','school'),
 ('Школа №2','Хорог','ГБАО','school');
