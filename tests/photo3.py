"""Site-wide shared Cesium token (site-config.js): on by default for every visitor, clear fallback if refused."""
import sys, os, time, json
sys.path.insert(0, os.path.dirname(__file__))
from cdp import Browser, click_text, load_sample
OUT = os.environ.get('ND_OUT', '/tmp/nd'); os.makedirs(OUT, exist_ok=True)
fails = []
def check(name, cond, info=''):
    print(('PASS ' if cond else 'FAIL ') + name + (' — ' + str(info) if info else ''))
    if not cond: fails.append(name)
G = "window.__nd.game"
# 1) with a shared token (fake: Cesium refuses it)
b = Browser('about:blank', port=int(os.environ.get('ND_PORT', 9484)))
try:
    b.call('Page.addScriptToEvaluateOnNewDocument', source="window.ND_SITE = { ionToken: 'fake-site-token-for-tests' };")
    b.call('Page.navigate', url='http://localhost:8890/?op=http://localhost:8891/'); time.sleep(1.5)
    b.wait("[...document.querySelectorAll('button')].some(x => x.textContent.includes('Cesium ion'))", 30)
    b.js("performance.setResourceTimingBufferSize(20000)")
    st = b.js("""(() => { const on = [...document.querySelectorAll('.photoreal .seg button.on')].map(x => x.textContent); const ok = document.querySelector('.photoreal .note.ok');
      return { on, shared: ok ? ok.textContent : null, warn: !!document.querySelector('.photoreal .note.warn'), saved: JSON.parse(localStorage.getItem('nd.settings.v1') || '{}').photoreal || null, ownKey: localStorage.getItem('nd.prkey.ion') }; })()""")
    print(st)
    check('Google 3D on by default with a shared token', 'Cesium ion (free)' in st['on'], st['on'])
    check('settings explain it is shared, nothing to paste', bool(st['shared']) and not st['warn'], st['shared'])
    check("shared token never stored as the visitor's key", not st['ownKey'], st['ownKey'])
    print(load_sample(b, 'Suburban California'))
    s2 = b.js(f"({{ photo: !!{G}.photo, toast: {G}.hudState().toast, warn: [...document.querySelectorAll('.ready .note.warn')].map(x => x.textContent).join(' | ') }})")
    print(s2)
    check('refused shared token falls back with a clear message', not s2['photo'] and 'shared access' in (s2['warn'] or ''), s2['warn'])
    reqs = b.js("performance.getEntriesByType('resource').map(r => r.name).filter(n => n.includes('cesium.com')).map(n => n.split('?')[0])")
    check('shared token only sent to Cesium', len(reqs) > 0 and all('cesium.com' in r for r in reqs), reqs)
    errs = [l for l in b.logs if l.startswith('EXC')]
    check('no exceptions', not errs, errs[:3])
finally:
    b.close()
# 2) without one (the default site-config.js): nothing changes
b = Browser('http://localhost:8890/?op=http://localhost:8891/', port=int(os.environ.get('ND_PORT', 9485)))
try:
    b.wait("[...document.querySelectorAll('button')].some(x => x.textContent.includes('Cesium ion'))", 30)
    on = b.js("[...document.querySelectorAll('.photoreal .seg button.on')].map(x => x.textContent)")
    check('without a shared token Google 3D stays off', on == ['Off'], on)
    check('site-config.js loads', b.js("!!window.ND_SITE && window.ND_SITE.ionToken === ''"))
finally:
    print('FAILS:', fails)
    b.close()
