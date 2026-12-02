// Tiny geometry accumulator.
import * as THREE from 'three';

export class GeoBuf {
  constructor({ uv = true, color = false, extra = null } = {}) {
    this.p = [];
    this.n = [];
    this.uv = uv ? [] : null;
    this.c = color ? [] : null;
    this.extra = extra ? Object.fromEntries(Object.entries(extra).map(([k, size]) => [k, { size, a: [] }])) : null;
    this.i = [];
    this.count = 0;
  }
  v(x, y, z, nx = 0, ny = 1, nz = 0, u = 0, w = 0, col = null, ex = null) {
    this.p.push(x, y, z);
    this.n.push(nx, ny, nz);
    if (this.uv) this.uv.push(u, w);
    if (this.c) this.c.push(col ? col[0] : 1, col ? col[1] : 1, col ? col[2] : 1);
    if (this.extra) for (const k in this.extra) this.extra[k].a.push(...(ex && ex[k] ? ex[k] : new Array(this.extra[k].size).fill(0)));
    return this.count++;
  }
  tri(a, b, c) {
    this.i.push(a, b, c);
  }
  // triangle wound so its face normal points up (+y)
  triUp(a, b, c) {
    const P = this.p;
    const ax = P[a * 3], az = P[a * 3 + 2], bx = P[b * 3], bz = P[b * 3 + 2], cx = P[c * 3], cz = P[c * 3 + 2];
    // y component of (b-a) x (c-a) = (bz-az)(cx-ax) - (bx-ax)(cz-az)
    const cy = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    if (cy >= 0) this.i.push(a, b, c);
    else this.i.push(a, c, b);
  }
  quadUp(a, b, c, d) {
    // a-b-c-d around the quad
    this.triUp(a, b, c);
    this.triUp(a, c, d);
  }
  get empty() {
    return this.i.length === 0;
  }
  build(computeNormals = false) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    if (this.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.c) g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    if (this.extra) for (const k in this.extra) g.setAttribute(k, new THREE.Float32BufferAttribute(this.extra[k].a, this.extra[k].size));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.i, 1) : new THREE.Uint16BufferAttribute(this.i, 1));
    if (computeNormals) g.computeVertexNormals();
    g.userData.tile = true;
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}
