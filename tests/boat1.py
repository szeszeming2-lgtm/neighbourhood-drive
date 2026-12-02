import sys, os, time, json
sys.path.insert(0, os.path.dirname(__file__))
from cdp import Browser, click_text
OUT = os.environ.get('ND_OUT', '/tmp/nd')
q = sys.argv[1] if len(sys.argv) > 1 else 'Rushcutters Bay Park, Sydney'
b = Browser('http://localhost:8890/?op=http://localhost:8891/', port=9474)
G = "window.__nd.game"
try:
    b.wait("document.querySelector('.search input')", 20)
    b.js(f"(() => {{ const i = document.querySelector('.search input'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, {json.dumps(q)}); i.dispatchEvent(new Event('input', {{ bubbles: true }})); }})()")
    time.sleep(0.5); click_text(b, 'Explore Neighbourhood')
    print(b.wait("document.querySelector('.ready') ? 'ready' : document.querySelector('.ld-card.err') ? 'err' : ''", 150))
    click_text(b, 'Start driving'); time.sleep(3)
    print('switch', b.js(f"{G}.setVehicle('boat')"), b.js(f"{G}.hudState().toast"))
    time.sleep(1)
    print('at', b.js(f"(() => {{ const o = {G}.veh.origin(); return [Math.round(o.x), Math.round(o.z), {G}.world.waterLevelAt(o.x, o.z)]; }})()"))
    b.js(f"{G}.input.keys.add('KeyW')"); time.sleep(4)
    print('moving', b.js(f"({{spd: {G}.veh.speed * 3.6, street: {G}.hudState().street}})"))
    b.js(f"{G}.input.keys.add('KeyA')"); time.sleep(2); b.js(f"{G}.input.keys.delete('KeyA')")
    b.shot(f'{OUT}/v_boat.png')
    b.js(f"{G}.input.keys.delete('KeyW')")
    b.js(f"{G}.setVehicle('heli')"); time.sleep(0.5)
    b.js(f"{G}.input.keys.add('Space')"); time.sleep(5); b.js(f"{G}.input.keys.delete('Space'); {G}.input.keys.add('KeyW')"); time.sleep(4)
    b.shot(f'{OUT}/v_heli2.png')
    print([l for l in b.logs if l.startswith('EXC') or l.startswith('error')][:4])
finally:
    b.close()
