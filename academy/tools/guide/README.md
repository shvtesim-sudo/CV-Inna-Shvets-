# Инструкции по сайту (слайды с голосом)

Три инструкции, у каждой — слайды `sNN.jpg`, озвучка `sNN.mp3` и видео целиком:

- для фармацевтов и провизоров — `academy/guide/` (тексты `slides.json`, видео `vivaacademy-instrukciya.mp4`);
- для заведующих — `academy/guide/head/` (тексты `slides-head.json`, видео `vivaacademy-zaveduyushchim.mp4`);
- для руководства — `academy/guide/admin/` (тексты `slides-admin.json`, видео `vivaacademy-rukovoditelyu.mp4`).

В JSON: `t` — заголовок, `x` — подпись на сайте (она же в `GUIDE_STAFF` / `GUIDE_HEAD` / `GUIDE_ADMIN` в `js/app.js`),
`s` — текст для озвучки: без цифр и латиницы («эм эн эн», «пэ дэ эф», «эксель»), ударения расставляются автоматически, ошибки правятся в `stress-fixes.json`.

Скриншоты — с локальной копии сайта на тестовых данных (вымышленные сотрудники), 1440×900; на слайдах обведено то, о чём идёт речь.

Озвучка — живой голос. Первые слайды инструкции для фармацевтов (1, 3, 4) — запись чтения диктора
(шумоподавление и выравнивание громкости в ffmpeg), остальное синтезировано её голосом по образцу из этой записи:
Chatterbox Multilingual (Resemble AI, MIT), ударения — RUAccent (MIT) с поправками из `stress-fixes.json`.
Образец и исходная запись в репозиторий не кладутся.

    pip install chatterbox-tts ruaccent
    python tools/guide/voice_clone.py staff|head|admin образец.wav папка_wav [номера слайдов]   # ~7 с счёта на 1 с речи на CPU
    python3 tools/guide/build.py staff|head|admin папка_wav                                     # mp3 + видео

Если в папке нет `<колода>-sNN.wav`, `build.py` озвучит слайд запасным синтезатором Vosk TTS
(`vosk-model-tts-ru-0.10-multi`, Apache 2.0, диктор 48) — тогда вторым аргументом передаётся путь к модели.

Видео: каждый кадр (`sNN.jpg` + полоса с заголовком) длится столько, сколько его `sNN.mp3`, затем ролики склеиваются `ffmpeg -f concat`.
