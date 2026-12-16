"""Видео инструкций по сайту (без озвучки).

    python3 tools/guide/build.py staff|head|admin

Каждый слайд (sNN.jpg + полоса с шагом, заголовком и подписью) показывается столько, сколько нужно,
чтобы спокойно прочитать подпись: 4 секунды плюс 0,45 секунды на слово, от 8 до 18 секунд.
Нужны: ffmpeg, Pillow, шрифт Inter (/usr/share/fonts/opentype/inter).
"""
import json, os, subprocess, sys, tempfile
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DECKS = {
    'staff': ('slides.json', 'guide/', 'vivaacademy-instrukciya.mp4', ''),
    'head': ('slides-head.json', 'guide/head/', 'vivaacademy-zaveduyushchim.mp4', 'ЗАВЕДУЮЩИМ · '),
    'admin': ('slides-admin.json', 'guide/admin/', 'vivaacademy-rukovoditelyu.mp4', 'РУКОВОДСТВУ · '),
}
deck = sys.argv[1]
js, gdir, video, prefix = DECKS[deck]
slides = json.load(open(os.path.join(ROOT, 'tools/guide', js), encoding='utf-8'))
G = os.path.join(ROOT, gdir)
tmp = tempfile.mkdtemp()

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
total = 0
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
    dur = min(18, max(8, 4 + 0.45 * len(s['x'].split())))
    total += dur
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-loop', '1', '-framerate', '25', '-i', png, '-t', f'{dur:.2f}',
                    '-vf', 'fade=t=in:st=0:d=0.35,format=yuv420p', '-c:v', 'libx264', '-preset', 'medium', '-crf', '28', '-tune', 'stillimage', '-r', '25',
                    '-an', clip], check=True)
    parts.append(f"file '{clip}'")
lst = os.path.join(tmp, 'list.txt')
open(lst, 'w').write('\n'.join(parts) + '\n')
subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', lst, '-c', 'copy', '-movflags', '+faststart', os.path.join(G, video)], check=True)
print(deck, 'ok', len(slides), f'{total / 60:.1f} мин')
