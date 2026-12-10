# Кабінет Zlit Insights: база в Supabase

Етап 1 [плану реалізації](https://claude.ai/artifact/Xzf7g5KXDmQzdDMoSgY8Gy). Сторінок кабінету ще немає, цей крок лише готує базу.

## Що зробити один раз

1. Supabase → **SQL Editor** → New query → вставте весь `supabase/insights.sql` → **Run**.
   Файл можна запускати повторно: він нічого не видаляє і не перезаписує ваші правки бенчмарків.
2. Зробіть себе адміном кабінету. Підставте email, з яким ви входите в Supabase Auth на сайті
   (якщо такого акаунта ще немає, цей крок можна зробити пізніше, на етапі 6, коли зʼявиться вхід):

   ```sql
   insert into public.insights_admins (user_id, email)
   select id, email from auth.users where email = 'ваш@email'
   on conflict do nothing;
   ```

3. Перевірте бенчмарки: **Table Editor → benchmarks**. Це стартові орієнтири (`source = Zlit seed v0, перевірити`).
   Виправте цифри, яким не довіряєте, і змініть `source` на джерело, звідки їх узяли.

## Що створюється

| Таблиця | Для чого |
|---|---|
| `leads` | Ліди, яких ви заводите вручну. Статуси: new → analyzing → review → sent → opened → active |
| `reports` | Звіти аналізу лендінгу, по версії на кожен аудит |
| `assumption_overrides` | Цифри фаундера замість бенчмарків |
| `benchmarks` | Бенчмарки за моделлю (B2C, B2B-SMB, B2B-MM) і категорією |
| `waitlist` | Хто натиснув «Хочу платний план» |
| `insights_events` | Події продуктової аналітики з PRD |
| `insights_admins` | Хто має доступ до адмінки |

Функції: `issue_lead_link` (адмін випускає персональне посилання), `get_report_by_token` (гість читає звіт),
`claim_lead` (фаундер привʼязує кабінет до акаунта), `log_event`.

## Безпека

- Усі таблиці під Row Level Security. Адмін бачить усе, фаундер після входу бачить лише своє.
- Гість за посиланням нічого не читає напряму, лише свій звіт через `get_report_by_token`.
- Токен посилання в базі не зберігається, тільки його SHA-256. Посилання діє 30 днів
  і перестає діяти, щойно фаундер привʼязав акаунт.

## Перевірка без Supabase

`npm test` перевіряє розрахунки (`assets/app/calc.js`), `npm run test:db` запускає `insights.sql`
двічі на локальному Postgres 16 і перевіряє RLS та функції (`tools/db-test/`).
