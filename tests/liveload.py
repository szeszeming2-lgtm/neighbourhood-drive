"""Time a real load against the live public map servers (no proxy)."""
import sys, os, time
sys.path.insert(0, os.path.dirname(__file__))
from cdp import Browser, click_text, load_sample
sample = sys.argv[1] if len(sys.argv) > 1 else 'Sydney inner suburb'
b = Browser('http://localhost:8890/')
try:
    t0 = time.time()
    b.wait("[...document.querySelectorAll('button')].some(x => x.textContent.includes('Suburban'))", 30)
    click_text(b, sample)
    last = ''
    while time.time() - t0 < 200:
        st = b.js("document.querySelector('.ready') ? 'READY' : document.querySelector('.ld-card.err') ? 'ERR ' + document.querySelector('.ld-card.err').innerText.slice(0,200) : (document.querySelector('.ld-detail')?.textContent || '')")
        if st != last: print(f'{time.time()-t0:5.1f}s {st}'); last = st
        if st.startswith('READY') or st.startswith('ERR'): break
        time.sleep(0.5)
finally:
    b.close()
