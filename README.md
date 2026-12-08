# zlit.io

Лендінг міжнародного каталогу стартапів Zlit. Хостинг: GitHub Pages з гілки `main`, домен у `CNAME`.

## Як редагувати

- Усі тексти сторінки в об'єкті `T` в `index.html` (українська `uk` і англійська `en`), політика й умови в `LEGAL`.
- Після будь-якої зміни текстів запустіть збірку, щоб оновився HTML для пошукових систем:

```sh
npm install      # один раз
npm run build    # оновлює index.html, en/, privacy/, terms/, 404.html, sitemap.xml
```

- Файли `en/index.html`, `privacy/`, `terms/`, `en/privacy/`, `en/terms/`, `404.html` і `sitemap.xml` генеруються. Вручну їх не редагуйте.
- Переглядати локально через сервер, а не `file://`: `python3 -m http.server`, потім http://localhost:8000.
