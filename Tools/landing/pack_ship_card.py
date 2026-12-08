# pack_ship_card.py - the Ship Explorer card on the landing page: an official store picture, cropped like the other cards.
#   python -I Tools/landing/pack_ship_card.py ["Ship name in the catalogue"]
# Source: the Star Atlas galaxy catalogue (https://galaxy.staratlas.com/nfts, the pictures the market shows).
# Owner 2026-12-07: the card showed a grey untextured render, which read as a grey box next to the other cards' artwork.
import os, io, sys, json, urllib.request
from PIL import Image, ImageOps

HUB = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(HUB, 'Images', 'landing', 'card_ship.webp')
NAME = sys.argv[1] if len(sys.argv) > 1 else 'Fimbul BYOS Tankship'
UA = {'User-Agent': 'ship-art-packer'}

def fetch(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=90) as r:
        return r.read()

cat = json.loads(fetch('https://galaxy.staratlas.com/nfts'))
hit = [x for x in cat if (x.get('attributes') or {}).get('itemType') == 'ship' and x.get('name') == NAME and x.get('image')]
if not hit:
    sys.exit('not in the catalogue: ' + NAME)
im = Image.open(io.BytesIO(fetch(hit[0]['image']))).convert('RGB')
print('source', hit[0]['image'], im.size)
if im.width < 960 or im.height < 540:
    sys.exit('picture too small for a card: %dx%d' % im.size)
im = ImageOps.fit(im, (960, 540), Image.LANCZOS, centering=(0.5, 0.45))
im.save(OUT + '.tmp', 'WEBP', quality=80, method=6)
os.replace(OUT + '.tmp', OUT)
print('wrote', OUT, os.path.getsize(OUT), 'bytes')
