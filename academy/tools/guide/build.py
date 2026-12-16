"""Озвучка и видео инструкций по сайту.

    python3 tools/guide/build.py staff|head|admin путь/к/vosk-model-tts-ru-0.10-multi [номера слайдов]
    python3 tools/guide/build.py staff|head|admin папка_с_wav [номера слайдов]

Второй вариант берёт готовую озвучку <колода>-sNN.wav (живой голос или voice_clone.py).

Без номеров пересобирает всю озвучку колоды; видео собирается всегда целиком.
Голос — Vosk TTS (модель vosk-model-tts-ru-0.10-multi, лицензия Apache 2.0), диктор 48 (tarhova_yulia):
из женских голосов модели он распознаётся точнее всех и звучит с естественной интонацией.
Нужны: pip install vosk-tts, ffmpeg, шрифт Inter (/usr/share/fonts/opentype/inter).
"""
import json, os, re, subprocess, sys, tempfile
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DECKS = {
    'staff': ('slides.json', 'guide/', 'vivaacademy-instrukciya.mp4', ''),
    'head': ('slides-head.json', 'guide/head/', 'vivaacademy-zaveduyushchim.mp4', 'ЗАВЕДУЮЩИМ · '),
    'admin': ('slides-admin.json', 'guide/admin/', 'vivaacademy-rukovoditelyu.mp4', 'РУКОВОДСТВУ · '),
}
SPEAKER = 48

def clean(t):
    # Кавычки и тире модель не знает: тире — пауза-запятая; ударение U+0301 после гласной → «+» перед ней
    t = re.sub(r'([аеёиоуыэюяАЕЁИОУЫЭЮЯ])\u0301', r'+\1', t)
    t = t.replace('«', '').replace('»', '').replace('"', '').replace('—', ',').replace('–', ',').replace('…', '...')
    return re.sub(r'\s+', ' ', re.sub(r'\s*,\s*,?', ', ', t)).strip()
deck, voice = sys.argv[1], sys.argv[2]
only = {int(x) for x in sys.argv[3:]}
js, gdir, video, prefix = DECKS[deck]
slides = json.load(open(os.path.join(ROOT, 'tools/guide', js), encoding='utf-8'))
G = os.path.join(ROOT, gdir)
tmp = tempfile.mkdtemp()
synth = None

for i, s in enumerate(slides, 1):
    if only and i not in only:
        continue
    wav = os.path.join(voice, f'{deck}-s{i:02d}.wav')
    if not os.path.exists(wav):
        if synth is None:
            from vosk_tts import Model, Synth
            synth = Synth(Model(model_path=voice))
        wav = os.path.join(tmp, f'v{i:02d}.wav')
        synth.synth(clean(s['s']), wav, speaker_id=SPEAKER)
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', wav, '-af', 'adelay=300,highpass=f=70,loudnorm=I=-16:TP=-1.5,apad=pad_dur=0.5',
                    '-ac', '1', '-ar', '24000', '-b:a', '64k', os.path.join(G, f's{i:02d}.mp3')], check=True)

F = '/usr/share/fonts/opentype/inter/'
fb, fr, fs = ImageFont.truetype(F + 'Inter-Bold.otf', 32), ImageFont.truetype(F + 'Inter-Regular.otf', 21), ImageFont.truetype(F + 'Inter-SemiBold.otf', 18)
W, H, BAND = 1280, 800, 176

def wrap(t):
    lines = ['']
    for w in t.split():
        c = (lines[-1] + ' ' + w).strip()
        if fr.getlength(c) <= W - 80:
            lines[-1] = c
        else:
            lines.append(w)
    return lines

parts = []
for i, s in enumerate(slides, 1):
    im = Image.open(os.path.join(G, f's{i:02d}.jpg')).convert('RGB').resize((W, H), Image.LANCZOS).convert('RGBA')
    ov = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    d.rectangle([0, H - BAND, W, H], fill=(14, 36, 54, 238))
    d.rectangle([0, H - BAND, int(W * i / len(slides)), H - BAND + 5], fill=(35, 135, 79, 255))
    d.text((40, H - BAND + 20), f'{prefix}ШАГ {i} ИЗ {len(slides)}  ·  ВИВААКАДЕМИЯ', font=fs, fill=(150, 200, 175))
    d.text((40, H - BAND + 44), s['t'], font=fb, fill='white')
    for k, line in enumerate(wrap(s['x'])[:3]):
        d.text((40, H - BAND + 90 + k * 27), line, font=fr, fill=(222, 230, 236))
    im.alpha_composite(ov)
    png, clip = os.path.join(tmp, f'f{i:02d}.png'), os.path.join(tmp, f'c{i:02d}.mp4')
    im.convert('RGB').save(png)
    mp3 = os.path.join(G, f's{i:02d}.mp3')
    dur = float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', mp3], capture_output=True, text=True).stdout) + 0.5
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-loop', '1', '-framerate', '25', '-i', png, '-i', mp3, '-af', 'apad', '-t', f'{dur:.2f}',
                    '-vf', 'fade=t=in:st=0:d=0.35,format=yuv420p', '-c:v', 'libx264', '-preset', 'medium', '-crf', '28', '-tune', 'stillimage', '-r', '25',
                    '-c:a', 'aac', '-b:a', '80k', '-ar', '44100', '-ac', '1', clip], check=True)
    parts.append(f"file '{clip}'")
lst = os.path.join(tmp, 'list.txt')
open(lst, 'w').write('\n'.join(parts) + '\n')
subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', lst, '-c', 'copy', '-movflags', '+faststart', os.path.join(G, video)], check=True)
print(deck, 'ok', len(slides))
