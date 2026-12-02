"""Low quality + audio sanity."""
import sys, os, time, json
sys.path.insert(0, os.path.dirname(__file__))
from cdp import Browser, click_text, load_sample
OUT = os.environ.get('ND_OUT', '/tmp/nd')
b = Browser('http://localhost:8890/?op=http://localhost:8891/', port=9482)
G = "window.__nd.game"
try:
    b.js("localStorage.setItem('nd.settings.v1', JSON.stringify({quality: 'low'})); location.reload()"); time.sleep(2)
    print(load_sample(b))
    click_text(b, 'Start driving'); time.sleep(1)
    b.js(f"{G}.input.keys.add('KeyW'); {G}.input.keys.add('KeyH')"); time.sleep(3)
    a = b.js(f"(() => {{ const a = {G}.audio; return {{state: a.ctx && a.ctx.state, engineFreq: a.o1 && +a.o1.frequency.value.toFixed(1), engGain: a.engGain && +a.engGain.gain.value.toFixed(3), horn: a.hornG && +a.hornG.gain.value.toFixed(3), shadows: {G}.renderer.shadowMap.enabled, pr: {G}.pr, fps: Math.round({G}.fps)}}; }})()")
    print('audio/low', a)
    b.js(f"{G}.input.keys.delete('KeyH')"); time.sleep(1)
    b.shot(f'{OUT}/low_drive.png')
    b.js(f"{G}.setQuality('ultra')"); time.sleep(3)
    print('after ultra', b.js(f"({{shadows: {G}.renderer.shadowMap.enabled, bloom: !!{G}.composer, fps: Math.round({G}.fps)}})"))
    b.shot(f'{OUT}/ultra_drive.png')
    print([l for l in b.logs if l.startswith('EXC') or l.startswith('error')][:4])
finally:
    b.close()
