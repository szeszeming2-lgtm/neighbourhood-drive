import sys, os, time, json
sys.path.insert(0, os.path.dirname(__file__))
from cdp import Browser, click_text, load_sample
b = Browser('http://localhost:8890/?op=http://localhost:8891/')
try:
    print(load_sample(b))
    print(b.js("""(() => {
      const g = window.__nd.game, W = g.world, v = g.veh, o = v.origin();
      const ne = W.net.nearestEdge(o.x, o.z, 50);
      const e = ne.e;
      const out = {};
      const rows = [];
      // sample a line across the road through the car
      const f = W.net.frameAt(e, ne.s);
      for (let k = -9; k <= 9; k += 0.5) {
        const x = f.x - f.tz * k, z = f.z + f.tx * k;
        const s = W.surfaceAt(x, z, 1e6, {});
        rows.push(k + ':' + s.kind + ':' + (s.h - W.heightAt(x, z)).toFixed(2));
      }
      return JSON.stringify({car: [o.x.toFixed(2), o.z.toFixed(2)], d: ne.d.toFixed(2), s: ne.s.toFixed(1), name: e.name, kind: e.kind, hw: e.hw, width: e.width, measured: e.measured, sw: e.sw, park: e.park, verge: e.verge, swW: e.swW, len: e.len.toFixed(1), tags: e.way.tags, rows});
    })()"""))
finally:
    b.close()
