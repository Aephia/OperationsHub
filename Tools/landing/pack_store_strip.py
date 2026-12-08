# pack_store_strip.py - the landing page's ship pictures, cut from the official store pictures already in Images/ships.
#   python -I Tools/landing/pack_store_strip.py        (run after pack_store_art.py; no network)
# Owner 2026-12-07: the grey untextured renders in the banner and the fleet strip read as grey boxes.
# Writes Images/landing/strip_<slug>.webp (the scrolling fleet strip, 328x184) and herocard_<slug>.webp (the three
# pictures of the banner, 960x540). A ship with no store picture is reported and skipped; nothing else is touched.
import os, json, sys
from PIL import Image, ImageOps

HUB = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SHIPS = os.path.join(HUB, 'Images', 'ships')
OUT = os.path.join(HUB, 'Images', 'landing')
manifest = json.load(open(os.path.join(SHIPS, 'manifest.json'), encoding='utf-8'))

# slug used by index.html -> ship name in the manifest
STRIP = {
    'Pearce_X4': 'Pearce X4', 'Fimbul_Tankship': 'Fimbul BYOS Tankship', 'Ogrika_Thripid': 'Ogrika Thripid',
    'Calico_Guardian': 'Calico Guardian', 'VZUS_Ambwe': 'VZUS ambwe', 'Opal_Rayfam': 'Opal Rayfam',
    'Busan_ThrillOfLife': 'Busan Thrill of Life', 'Rainbow_Arc': 'Rainbow Arc', 'Pearce_C11': 'Pearce C11',
    'Armstrong_Imp': 'Armstrong IMP', 'Tufa_Feist': 'Tufa Feist', 'Fimbul_Mamba': 'Fimbul Mamba',
    'Calico_Maxhog': 'Calico Maxhog', 'Ogrika_Sunpaa': 'Ogrika Sunpaa', 'Pearce_F4': 'Pearce F4', 'VZUS_Ballad': 'VZUS ballad',
}
HERO = ['Pearce_X4', 'Ogrika_Thripid', 'Calico_Guardian']

def cut(slug, size, name, q):
    e = manifest.get(STRIP[slug]) or {}
    src = e.get('store')
    if not src or not os.path.exists(os.path.join(SHIPS, src)):
        print('NO STORE PICTURE:', slug, STRIP[slug]); return False
    im = ImageOps.fit(Image.open(os.path.join(SHIPS, src)).convert('RGB'), size, Image.LANCZOS, centering=(0.5, 0.5))
    path = os.path.join(OUT, name)
    im.save(path + '.tmp', 'WEBP', quality=q, method=6)
    os.replace(path + '.tmp', path)
    return True

ok = sum(cut(s, (328, 184), 'strip_%s.webp' % s, 78) for s in STRIP)
okh = sum(cut(s, (960, 540), 'herocard_%s.webp' % s, 82) for s in HERO)
print('strip pictures', ok, 'of', len(STRIP), '| banner pictures', okh, 'of', len(HERO))
sys.exit(0 if ok == len(STRIP) and okh == len(HERO) else 1)
