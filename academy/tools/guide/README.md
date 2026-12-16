# Инструкции по сайту (слайды, видео, PDF)

Три инструкции, у каждой — слайды `sNN.jpg`, видео без звука и PDF для печати:

- для фармацевтов и провизоров — `academy/guide/` (тексты `slides.json`, `vivaacademy-instrukciya.mp4` / `.pdf`);
- для заведующих — `academy/guide/head/` (тексты `slides-head.json`, `vivaacademy-zaveduyushchim.mp4` / `.pdf`);
- для руководства — `academy/guide/admin/` (тексты `slides-admin.json`, `vivaacademy-rukovoditelyu.mp4` / `.pdf`).

В JSON: `t` — заголовок, `x` — подпись (она же в `GUIDE_STAFF` / `GUIDE_HEAD` / `GUIDE_ADMIN` в `js/app.js`).
Поле `s` — прежний текст для озвучки, сейчас не используется (инструкции без голоса).

Скриншоты — с локальной копии сайта на тестовых данных (вымышленные сотрудники), 1440×900; на слайдах обведено то, о чём идёт речь.

    python3 tools/guide/build.py staff|head|admin   # видео: слайд + полоса с подписью, 8–18 секунд на шаг по длине подписи
    node tools/guide/pdf.js                         # три PDF: титул с оглавлением + страница на шаг (A4, альбомная)
