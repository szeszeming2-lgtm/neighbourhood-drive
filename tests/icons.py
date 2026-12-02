"""Render icon.svg to PNG app icons with headless Chrome."""
import sys, os, base64
sys.path.insert(0, os.path.dirname(__file__))
from cdp import Browser
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
b = Browser('http://localhost:8890/manifest.webmanifest?x', port=9481, w=600, h=600)
try:
    for size in (180, 192, 512):
        url = b.js(f"""(async () => {{ const img = new Image(); img.src = '/icon.svg'; await img.decode(); const c = document.createElementNS('http://www.w3.org/1999/xhtml', 'canvas'); c.width = c.height = {size}; c.getContext('2d').drawImage(img, 0, 0, {size}, {size}); return c.toDataURL('image/png'); }})()""")
        open(os.path.join(root, f'icon-{size}.png'), 'wb').write(base64.b64decode(url.split(',', 1)[1]))
        print('wrote', size)
finally:
    b.close()
