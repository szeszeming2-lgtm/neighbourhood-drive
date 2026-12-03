"""Street-level chase-camera screenshots for before/after graphics comparisons."""
import sys, os, time
sys.path.insert(0, os.path.dirname(__file__))
from cdp import Browser, click_text, load_sample
OUT = os.environ.get('ND_OUT', '/tmp/nd'); os.makedirs(OUT, exist_ok=True)
tag = sys.argv[1] if len(sys.argv) > 1 else 'now'
sample = sys.argv[2] if len(sys.argv) > 2 else 'Suburban California'
b = Browser('http://localhost:8890/?op=http://localhost:8891/', port=int(os.environ.get('ND_PORT', 9483)), w=1440, h=900)
G = "window.__nd.game"
try:
    b.wait("[...document.querySelectorAll('button')].some(x => x.textContent.includes('High'))", 30)
    click_text(b, 'High')
    print(load_sample(b, sample))
    click_text(b, 'Start driving'); time.sleep(1)
    b.js(f"{G}.env.cycle = false; {G}.setTime(15.5)")
    b.js(f"{G}.input.keys.add('KeyW')"); time.sleep(2.5); b.js(f"{G}.input.keys.delete('KeyW')")
    b.js(f"{G}.input.keys.add('KeyS')"); time.sleep(1.6); b.js(f"{G}.input.keys.delete('KeyS')")
    time.sleep(3)
    b.js("document.querySelector('.keyhint') && (document.querySelector('.keyhint').style.display = 'none')")
    b.shot(f'{OUT}/street_{tag}_chase.png')
    b.js(f"{G}.setCamera('far')"); time.sleep(2.5)
    b.shot(f'{OUT}/street_{tag}_far.png')
    print('fps', b.js(f"Math.round({G}.fps)"))
finally:
    b.close()
