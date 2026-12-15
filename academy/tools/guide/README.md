# Инструкции по сайту (слайды с голосом)

Три инструкции, у каждой — слайды `sNN.jpg`, озвучка `sNN.mp3` и видео целиком:

- для фармацевтов и провизоров — `academy/guide/` (тексты `slides.json`, видео `vivaacademy-instrukciya.mp4`);
- для заведующих — `academy/guide/head/` (тексты `slides-head.json`, видео `vivaacademy-zaveduyushchim.mp4`);
- для руководства — `academy/guide/admin/` (тексты `slides-admin.json`, видео `vivaacademy-rukovoditelyu.mp4`).

В JSON: `t` — заголовок, `x` — подпись на сайте (она же в `GUIDE_STAFF` / `GUIDE_HEAD` / `GUIDE_ADMIN` в `js/app.js`),
`s` — текст для озвучки: без цифр и латиницы («эм эн эн», «пэ дэ эф», «эксель»), ударение можно поставить знаком U+0301 после гласной.

Скриншоты — с локальной копии сайта на тестовых данных (вымышленные сотрудники), 1440×900; на слайдах обведено то, о чём идёт речь.

Озвучка — Vosk TTS, модель `vosk-model-tts-ru-0.10-multi` (Apache 2.0, https://alphacephei.com/vosk/models), диктор 48:
из женских голосов модели он распознаётся точнее всех и звучит естественнее синтезатора Piper, которым была сделана прошлая версия.

    pip install vosk-tts
    python3 tools/guide/build.py staff|head|admin путь/к/vosk-model-tts-ru-0.10-multi [номера слайдов]

Видео: каждый кадр (`sNN.jpg` + полоса с заголовком) длится столько, сколько его `sNN.mp3`, затем ролики склеиваются `ffmpeg -f concat`.
