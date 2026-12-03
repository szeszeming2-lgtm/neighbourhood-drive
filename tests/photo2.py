"""Photorealistic 3D UI: settings section, key saved only locally, bad key falls back with a message, pause toggle."""
import sys, os, time, json
sys.path.insert(0, os.path.dirname(__file__))
from cdp import Browser, click_text, load_sample
OUT = os.environ.get('ND_OUT', '/tmp/nd'); os.makedirs(OUT, exist_ok=True)
b = Browser('http://localhost:8890/?op=http://localhost:8891/', port=int(os.environ.get('ND_PORT', 9473)), h=900)
G = "window.__nd.game"
fails = []
def check(name, cond, info=''):
    print(('PASS ' if cond else 'FAIL ') + name + (' — ' + str(info) if info else ''))
    if not cond: fails.append(name)
try:
    b.wait("[...document.querySelectorAll('button')].some(x => x.textContent.includes('Cesium ion'))", 30)
    b.js("performance.setResourceTimingBufferSize(20000)")  # default 250 entries fills up with map tiles
    check('settings show photoreal section', b.js("!!document.querySelector('.photoreal')"))
    click_text(b, 'Cesium ion (free)'); time.sleep(0.3)
    check('key box + guide appear', b.js("!!document.querySelector('.key-row input') && !!document.querySelector('.howto')"))
    check('asks for a key', b.js("document.querySelector('.photoreal .note.warn') !== null"))
    click_text(b, 'Google key'); time.sleep(0.3)
    b.js("document.querySelector('.howto').open = true")
    b.js("document.querySelector('.photoreal').scrollIntoView()"); time.sleep(0.3)
    b.shot(f'{OUT}/pr_settings.png')
    # type a fake key through React's input handler
    b.js("""(() => { const el = document.querySelector('.key-row input'); el.focus(); })()""")
    b.call('Input.insertText', text='not-a-real-key-123')
    time.sleep(0.3)
    stored = b.js("localStorage.getItem('nd.prkey.google')")
    check('key kept in this browser only', stored == 'not-a-real-key-123', stored)
    check('key box is a password field', b.js("document.querySelector('.key-row input').type") == 'password')
    check('key not in the address bar', 'not-a-real' not in b.js("location.href"))
    print(load_sample(b, 'Suburban California'))
    st = b.js(f"({{ photo: !!{G}.photo, toast: {G}.hudState().toast, warn: [...document.querySelectorAll('.ready .note.warn')].map(x => x.textContent).join(' | '), fact: [...document.querySelectorAll('.fact')].map(x => x.textContent).join(' | ') }})")
    print(st)
    check('bad key falls back to the normal map', not st['photo'] and st['toast'] and 'refused the key' in st['toast'], st['toast'])
    check('ready screen explains it', 'refused the key' in st['warn'], st['warn'])
    b.shot(f'{OUT}/pr_ready.png')
    b.wait("performance.getEntriesByType('resource').some(r => r.name.includes('googleapis.com/v1'))", 15)
    reqs = b.js("performance.getEntriesByType('resource').map(r => r.name).filter(n => n.includes('googleapis.com/v1')).map(n => n.split('?')[0])")
    print('google requests:', reqs)
    check('key only sent to Google', all(r.startswith('https://tile.googleapis.com/') for r in reqs) and len(reqs) > 0, reqs)
    click_text(b, 'Start driving'); time.sleep(1.5)
    b.shot(f'{OUT}/pr_fallback.png')
    # pause → graphics → toggle on (bad key again → stays off, toast)
    b.js(f"{G}.pause ? {G}.pause() : null")
    click_text(b, 'Pause') if False else b.js("document.querySelector('[aria-label=Pause]').click()"); time.sleep(0.4)
    click_text(b, 'Graphics'); time.sleep(0.3)
    check('pause menu has the toggle', b.js("[...document.querySelectorAll('.toggle b')].some(x => x.textContent.includes('Photorealistic'))"))
    b.js("[...document.querySelectorAll('.toggle')].find(x => x.textContent.includes('Photorealistic')).querySelector('input').click()")
    ok = b.wait(f"!document.querySelector('.toggle b') || ![...document.querySelectorAll('.toggle b')].some(x => x.textContent.includes('loading')) ? 'done' : ''", 30)
    time.sleep(0.5)
    st2 = b.js(f"({{ photo: !!{G}.photo, checked: [...document.querySelectorAll('.toggle')].find(x => x.textContent.includes('Photorealistic')).querySelector('input').checked, toast: {G}.toast && {G}.toast.text }})")
    print(st2)
    check('toggle with bad key stays off with message', not st2['photo'] and not st2['checked'] and st2['toast'] and 'normal map' in st2['toast'], st2)
    b.shot(f'{OUT}/pr_pause.png')
    errs = [l for l in b.logs if l.startswith('EXC')]
    check('no exceptions', not errs, errs[:4])
finally:
    print('FAILS:', fails)
    b.close()
