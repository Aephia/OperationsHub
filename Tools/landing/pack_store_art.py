# pack_store_art.py - official store pictures for the ships that have no 3D hull model, and for the starbases.
# Run AFTER pack_ships.py (which rewrites Images/ships/manifest.json from scratch):
#   python -I Tools/landing/pack_store_art.py
# Source: the Star Atlas galaxy catalogue (https://galaxy.staratlas.com/nfts, the pictures play.staratlas.com/market shows).
# What it adds to the manifest, and nothing else:
#   - "store": "<Ship>_store.webp" on every ship that is in the catalogue (owner 2026-12-07: the grey untextured
#     renders read as grey boxes). Ship Explorer shows it in place of the render; the C4 Live War Room shows it in
#     the box over a fleet whose flagship has no hull to draw in 3D. "hero" and "turn" are left alone.
#   - an entry for "Starbase - Tier N" (it was null: an empty dashed box in Ship Explorer and the C4 Live fleet view),
#     using the catalogue's one "Space Station" picture for every tier.
# A ship the catalogue does not hold is reported and left as it was. A failed download changes nothing for that ship.
import os, re, json, io, sys, urllib.request
from PIL import Image

HUB = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(HUB, 'Images', 'ships')
GALAXY = 'https://galaxy.staratlas.com/nfts'
UA = {'User-Agent': 'ship-art-packer'}

def norm(s):
    return re.sub(r'[^a-z0-9]', '', s.lower())

def fetch(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=90) as r:
        return r.read()

def save(url, path):
    im = Image.open(io.BytesIO(fetch(url))).convert('RGB')
    if im.width > 960:
        im = im.resize((960, round(im.height * 960 / im.width)), Image.LANCZOS)
    if im.width < 200 or im.height < 120:
        raise ValueError('picture too small: %dx%d' % im.size)
    tmp = path + '.tmp'
    im.save(tmp, 'WEBP', quality=80, method=6)
    os.replace(tmp, path)

manifest_path = os.path.join(OUT, 'manifest.json')
manifest = json.load(open(manifest_path, encoding='utf-8'))
models = json.load(open(os.path.join(OUT, 'models', 'manifest.json'), encoding='utf-8'))
cat = json.loads(fetch(GALAXY))
ships, station = {}, None
for x in cat:
    kind = (x.get('attributes') or {}).get('itemType')
    url = x.get('image') or (x.get('media') or {}).get('thumbnailUrl')
    if not url:
        continue
    if kind == 'ship':
        ships[norm(x.get('name', ''))] = (url, x.get('symbol'))
    elif kind == 'structure' and x.get('name') == 'Space Station':
        station = (url, x.get('symbol'))
print('catalogue: %d ships, space station %s' % (len(ships), 'found' if station else 'MISSING'))
if len(ships) < 20:
    sys.exit('catalogue looks wrong, nothing written')

added, kept, missing, failed = [], [], [], []
for name in sorted(manifest):
    e = manifest[name]
    if name.startswith('Starbase - Tier '):
        if not station:
            missing.append(name); continue
        f = 'Starbase_store.webp'
        try:
            if not os.path.exists(os.path.join(OUT, f)):
                save(station[0], os.path.join(OUT, f))
            manifest[name] = {'hull': None, 'hero': f, 'turn': None, 'frames': 0, 'frameSize': 0, 'source': 'store', 'symbol': station[1], 'store': f}
            added.append(name)
        except Exception as ex:
            failed.append('%s: %s' % (name, ex))
        continue
    if e and e.get('source') == 'store':
        e['store'] = e['hero']; kept.append(name); continue
    g = ships.get(norm(name))
    if not g:
        missing.append(name); continue
    f = re.sub(r'[^A-Za-z0-9]+', '_', name).strip('_') + '_store.webp'
    try:
        if not os.path.exists(os.path.join(OUT, f)):
            save(g[0], os.path.join(OUT, f))
        if e:
            e['store'] = f
        else:
            manifest[name] = {'hull': None, 'hero': f, 'turn': None, 'frames': 0, 'frameSize': 0, 'source': 'store', 'symbol': g[1], 'store': f}
        added.append(name)
    except Exception as ex:
        failed.append('%s: %s' % (name, ex))

tmp = manifest_path + '.tmp'
json.dump(manifest, open(tmp, 'w', encoding='utf-8'), indent=1)
os.replace(tmp, manifest_path)
print('store picture added:', added)
print('already a store picture:', kept)
print('not in the catalogue (left as it was):', missing)
print('download failed (left as it was):', failed)
