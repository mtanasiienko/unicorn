-- Лого стартапів Zlit: сховище копій і захист поля startups.logo.
-- Як застосувати: Supabase → SQL Editor → New query → вставте весь файл → Run. Запускати можна повторно.
--
-- Лого знаходить і зберігає Edge Function «logo» (supabase/functions/logo/index.ts), інструкція — supabase/logos.md.
-- Функція працює з секретним ключем, тому сайту не потрібні жодні політики запису в Storage:
-- з браузера в бакет нічого не завантажити, лише читати готові файли за публічним посиланням.

-- 1. Публічний бакет logos: лише PNG до 512 КБ (функція завжди віддає PNG 256×256).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('logos', 'logos', true, 524288, array['image/png'])
on conflict (id) do update
  set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- 2. У заявці лого може бути лише нашою копією з цього бакета (або порожнім), а не посиланням на чужий сайт.
--    not valid: старі рядки не перевіряються, правило діє для нових і змінених.
alter table public.startups drop constraint if exists startups_logo_is_copy;
alter table public.startups add constraint startups_logo_is_copy
  check (logo is null or logo like 'https://mjdamwkevwkqtlfukcev.supabase.co/storage/v1/object/public/logos/%') not valid;
