// 2D map drawing shared by the HUD minimap and the full-screen map.
const ROAD_COL = {
  motorway: '#f2a65a', trunk: '#f2c35a', primary: '#f6d26b', secondary: '#f3e08a', tertiary: '#ffffff', link: '#f3e08a',
  residential: '#e6e9ee', unclassified: '#e6e9ee', living_street: '#d8dde3', service: '#bfc5cc', road: '#d8dde3', busway: '#bfc5cc',
};

// opts: {cx, cz (world centre), scale (px per m), rot (radians), w, h, world, traffic, player, showBuildings, dataView}
export function drawMap(ctx, o) {
  const { w, h, world } = o;
  ctx.save();
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = o.bg || 'rgba(16,22,30,0.82)';
  ctx.fillRect(0, 0, w, h);
  ctx.translate(w / 2, h / 2);
  ctx.rotate(o.rot || 0);
  const S = o.scale, cx = o.cx, cz = o.cz;
  const R = (Math.hypot(w, h) / 2) / S + 20;
  const X = (x) => (x - cx) * S, Z = (z) => (z - cz) * S;
  // water + parks
  if (o.showAreas) {
    for (const a of world.areas.values()) {
      if (a.bb[2] < cx - R || a.bb[0] > cx + R || a.bb[3] < cz - R || a.bb[1] > cz + R) continue;
      const t = a.tags;
      let col = null;
      if (t.leisure === 'park' || t.leisure === 'garden' || t.landuse === 'grass' || t.landuse === 'recreation_ground' || t.leisure === 'pitch') col = 'rgba(70,140,80,0.35)';
      else if (t.natural === 'wood' || t.landuse === 'forest') col = 'rgba(50,110,60,0.45)';
      else if (t.amenity === 'parking') col = 'rgba(120,130,150,0.35)';
      if (!col) continue;
      ctx.fillStyle = col;
      ctx.beginPath();
      for (const ring of a.rings) ring.forEach((p, i) => (i ? ctx.lineTo(X(p[0]), Z(p[1])) : ctx.moveTo(X(p[0]), Z(p[1]))));
      ctx.fill('evenodd');
    }
    ctx.fillStyle = 'rgba(70,130,200,0.55)';
    for (const wt of world.waters.values()) {
      if (wt.bb[2] < cx - R || wt.bb[0] > cx + R || wt.bb[3] < cz - R || wt.bb[1] > cz + R) continue;
      if (wt.line) {
        ctx.strokeStyle = 'rgba(70,130,200,0.7)';
        ctx.lineWidth = Math.max(1, wt.width * S);
        ctx.beginPath();
        wt.pts.forEach((p, i) => (i ? ctx.lineTo(X(p[0]), Z(p[1])) : ctx.moveTo(X(p[0]), Z(p[1]))));
        ctx.stroke();
      } else {
        ctx.beginPath();
        wt.ring.forEach((p, i) => (i ? ctx.lineTo(X(p[0]), Z(p[1])) : ctx.moveTo(X(p[0]), Z(p[1]))));
        ctx.fill();
      }
    }
  }
  // buildings
  if (o.showBuildings) {
    world.bPoly.query(cx - R, cz - R, cx + R, cz + R, (b) => {
      ctx.fillStyle = b.generated ? 'rgba(245,158,11,0.45)' : 'rgba(160,170,185,0.42)';
      ctx.beginPath();
      b.ring.forEach((p, i) => (i ? ctx.lineTo(X(p[0]), Z(p[1])) : ctx.moveTo(X(p[0]), Z(p[1]))));
      ctx.closePath();
      ctx.fill();
    });
  }
  // roads (casing then fill)
  const edges = [];
  for (const e of world.net.edges) {
    const p0 = e.pts[0], p1 = e.pts[e.pts.length - 1];
    if (Math.min(p0[0], p1[0]) > cx + R + e.len || Math.max(p0[0], p1[0]) < cx - R - e.len) continue;
    if (Math.min(p0[1], p1[1]) > cz + R + e.len || Math.max(p0[1], p1[1]) < cz - R - e.len) continue;
    edges.push(e);
  }
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const pass of [0, 1]) {
    for (const e of edges) {
      const wpx = Math.max(pass ? 1.6 : 3, (e.hw * 2 + (pass ? 0 : 2)) * S);
      ctx.lineWidth = wpx;
      ctx.strokeStyle = pass ? ROAD_COL[e.kind] || '#e6e9ee' : 'rgba(0,0,0,0.45)';
      ctx.beginPath();
      e.pts.forEach((p, i) => (i ? ctx.lineTo(X(p[0]), Z(p[1])) : ctx.moveTo(X(p[0]), Z(p[1]))));
      ctx.stroke();
    }
  }
  // traffic
  if (o.traffic) {
    ctx.fillStyle = '#9fb3c8';
    for (const c of o.traffic.cars) {
      ctx.beginPath();
      ctx.arc(X(c.x), Z(c.z), Math.max(2, 1.2 * S), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // signals
  if (o.showSignals) {
    ctx.fillStyle = '#4ade80';
    for (const N of world.net.nodes.values()) {
      if (!N.signal || Math.abs(N.x - cx) > R || Math.abs(N.z - cz) > R) continue;
      ctx.beginPath();
      ctx.arc(X(N.x), Z(N.z), 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // player arrow
  if (o.player) {
    const p = o.player;
    ctx.save();
    ctx.translate(X(p.x), Z(p.z));
    ctx.rotate(-p.yaw + Math.PI);
    const k = o.arrow || 9;
    ctx.fillStyle = '#38bdf8';
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -k);
    ctx.lineTo(k * 0.7, k * 0.8);
    ctx.lineTo(0, k * 0.35);
    ctx.lineTo(-k * 0.7, k * 0.8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
  if (o.marker) {
    ctx.fillStyle = '#f43f5e';
    ctx.beginPath();
    ctx.arc(X(o.marker.x), Z(o.marker.z), 6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  // north marker (on rim)
  if (o.north) {
    const a = (o.rot || 0) - Math.PI / 2;
    const r = Math.min(w, h) / 2 - 11;
    ctx.save();
    ctx.translate(w / 2 + Math.cos(a) * r, h / 2 + Math.sin(a) * r);
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.arc(0, 0, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 10px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', 0, 0.5);
    ctx.restore();
  }
}
