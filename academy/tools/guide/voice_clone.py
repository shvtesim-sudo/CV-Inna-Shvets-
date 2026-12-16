"""Озвучка инструкций живым голосом: клонирование по короткому образцу записи.

    python tools/guide/voice_clone.py staff|head|admin образец.wav папка_для_wav [номера слайдов]

Модель — Chatterbox Multilingual (Resemble AI, лицензия MIT), русский язык, нулевое обучение:
достаточно 8–12 секунд чистой речи диктора. Текст берётся из поля "s" слайдов. Ударения ставит RUAccent
(MIT), ошибки словаря правятся в stress-fixes.json (слово как его выдал RUAccent → верное, «+» перед ударной
гласной). Длинный текст озвучивается по предложениям и склеивается с короткими паузами. Готовые wav потом превращаются
в mp3 и видео командой build.py <колода> - (см. README.md).
Нужны: pip install chatterbox-tts ruaccent (torch CPU подходит, ~7 секунд счёта на секунду речи).
Образец голоса в репозиторий не кладётся.
"""
import json, os, re, sys
import torch, torchaudio as ta

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FILES = {'staff': 'slides.json', 'head': 'slides-head.json', 'admin': 'slides-admin.json'}

FIX = json.load(open(os.path.join(ROOT, 'tools/guide/stress-fixes.json'), encoding='utf-8'))
ACC = None

def stress(t):
    global ACC
    if ACC is None:
        from ruaccent import RUAccent
        ACC = RUAccent()
        ACC.load(omograph_model_size='turbo3.1', use_dictionary=True, tiny_mode=False)
    t = ACC.process_all(t)
    for a, b in FIX.items():
        t = re.sub(r'(?<![\w+])' + re.escape(a) + r'(?![\w+])', b, t)
    return re.sub(r'\+([аеёиоуыэюяАЕЁИОУЫЭЮЯ])', '\\1\u0301', t)  # модель ждёт знак ударения после гласной

def sentences(t):
    t = t.replace('«', '').replace('»', '').replace('"', '').replace('́', '').replace('…', '.')
    t = re.sub(r'\s*[—–]\s*', ', ', t)
    t = re.sub(r'\s+', ' ', t).strip()
    return [s.strip() for s in re.split(r'(?<=[.!?])\s+', t) if s.strip()]

deck, ref, out = sys.argv[1], sys.argv[2], sys.argv[3]
only = {int(x) for x in sys.argv[4:]}
slides = json.load(open(os.path.join(ROOT, 'tools/guide', FILES[deck]), encoding='utf-8'))
os.makedirs(out, exist_ok=True)
torch.set_num_threads(os.cpu_count() or 4)
torch.manual_seed(7)
from chatterbox.mtl_tts import ChatterboxMultilingualTTS
model = ChatterboxMultilingualTTS.from_pretrained(device='cpu')
model.prepare_conditionals(ref, exaggeration=0.5)  # образец голоса разбирается один раз
for i, s in enumerate(slides, 1):
    if only and i not in only:
        continue
    pieces = []
    for sent in sentences(s['s']):
        w = model.generate(stress(sent), language_id='ru', exaggeration=0.5, cfg_weight=0.5)
        pieces += [w, torch.zeros(1, int(model.sr * 0.32))]
    ta.save(os.path.join(out, f'{deck}-s{i:02d}.wav'), torch.cat(pieces[:-1], dim=1), model.sr)
    print(deck, i, flush=True)
