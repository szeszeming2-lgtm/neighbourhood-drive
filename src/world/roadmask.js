// Top-down map of where the carriageways are (and how high), used in photorealistic mode to clear
// Google's lumps of real parked cars and people off the road. Each texel holds: R = road here,
// G/B = road height packed into 16 bits (relative to `base`, ±64 m, ~2 mm steps).
import * as THREE from 'three';

const T = 500; // world tile size (m)

export class RoadMask {
  constructor(renderer, size = 1024, W = 600) {
    this.renderer = renderer;
    this.W = W;
    this.size = size;
    this.rt = new THREE.WebGLRenderTarget(size, size, {
      minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false, depthBuffer: true, stencilBuffer: false,
    });
    this.rt.texture.colorSpace = THREE.NoColorSpace;
    this.scene = new THREE.Scene();
    this.cam = new THREE.OrthographicCamera(-W / 2, W / 2, W / 2, -W / 2, 1, 20000);
    this.cam.up.set(0, 0, -1); // image right = +x (east), image up = -z (north)
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uBase: { value: 0 } },
      vertexShader: /* glsl */ `
        varying float vY;
        void main() {
          vec4 w = modelMatrix * vec4(position, 1.0);
          vY = w.y;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uBase;
        varying float vY;
        void main() {
          float h = clamp((vY - uBase + 64.0) / 128.0, 0.0, 1.0) * 65535.0;
          float hi = floor(h / 256.0);
          float lo = floor(h - hi * 256.0);
          gl_FragColor = vec4(1.0, hi / 255.0, lo / 255.0, 1.0);
        }`,
      side: THREE.DoubleSide,
    });
    this.cx = 0;
    this.cz = 0;
    this.base = 0;
    this.ready = false;
    this._c = new THREE.Color();
    // top surface of the photo mesh (same packing): lets the shader find Google's own road level
    this.srt = new THREE.WebGLRenderTarget(size, size, {
      minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false, depthBuffer: true, stencilBuffer: false,
    });
    this.srt.texture.colorSpace = THREE.NoColorSpace;
    this.sScene = new THREE.Scene();
    this.sScene.overrideMaterial = this.mat;
    this.surfReady = false;
    // footprints of the mapped buildings (hybrid mode swaps Google's walls for ours inside them)
    this.brt = new THREE.WebGLRenderTarget(size, size, {
      minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false, depthBuffer: true, stencilBuffer: false,
    });
    this.brt.texture.colorSpace = THREE.NoColorSpace;
    this.bScene = new THREE.Scene();
    this.bReady = false;
  }
  renderBuildings(world) {
    if (!this.ready) return;
    const S = this.bScene, half = this.W / 2 + 20, cx = this.cx, cz = this.cz;
    S.clear();
    for (const t of world.tiles.values()) {
      if (!t.built || !t.group) continue;
      if (t.minX > cx + half || t.minX + T < cx - half || t.minZ > cz + half || t.minZ + T < cz - half) continue;
      t.group.traverse((o) => {
        if (!o.isMesh || o.userData.dataCat === 'gen' || !/^(walls|roofs|flatroofs)$/.test(o.name)) return;
        const p = new THREE.Mesh(o.geometry, this.mat);
        p.matrixAutoUpdate = false;
        p.matrix.copy(o.matrixWorld);
        p.matrixWorld.copy(o.matrixWorld);
        p.frustumCulled = false;
        S.add(p);
      });
    }
    this._draw(this.brt, S);
    S.clear();
    this.bReady = true;
  }
  _draw(target, scene) {
    const r = this.renderer;
    const prevRT = r.getRenderTarget();
    const prevCol = r.getClearColor(this._c).clone();
    const prevA = r.getClearAlpha();
    const prevShadow = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;
    r.setRenderTarget(target);
    r.setClearColor(0x000000, 0);
    r.clear(true, true, false);
    r.render(scene, this.cam);
    r.setRenderTarget(prevRT);
    r.setClearColor(prevCol, prevA);
    r.shadowMap.autoUpdate = prevShadow;
  }
  // Top-down height of the photo mesh around the current mask centre.
  renderSurface(photoGroup) {
    if (!this.ready) return;
    const parent = photoGroup.parent;
    this.sScene.add(photoGroup);
    this._draw(this.srt, this.sScene);
    if (parent) parent.add(photoGroup);
    this.surfReady = true;
  }
  // Redraw the mask centred on (cx, cz) from the road meshes of the loaded tiles.
  render(world, cx, cz, base) {
    const S = this.scene;
    S.clear();
    const half = this.W / 2 + 20;
    for (const t of world.tiles.values()) {
      if (!t.built || !t.roads) continue;
      if (t.minX > cx + half || t.minX + T < cx - half || t.minZ > cz + half || t.minZ + T < cz - half) continue;
      t.roads.traverse((o) => {
        if (!o.isMesh || (o.name !== 'roads' && o.name !== 'dirtroads')) return;
        const p = new THREE.Mesh(o.geometry, this.mat);
        p.matrixAutoUpdate = false;
        p.matrix.copy(o.matrixWorld);
        p.matrixWorld.copy(o.matrixWorld);
        p.frustumCulled = false;
        S.add(p);
      });
    }
    this.cam.position.set(cx, base + 5000, cz);
    this.cam.lookAt(cx, base, cz);
    this.cam.updateMatrixWorld();
    this.mat.uniforms.uBase.value = base;
    this._draw(this.rt, S);
    S.clear();
    this.surfReady = false;
    this.cx = cx;
    this.cz = cz;
    this.base = base;
    this.ready = true;
  }
  // Road height at (x, z) from the mask (for tests), or null off-road. surface=true reads the photo-mesh top.
  read(x, z, surface = false) {
    const px = Math.floor((0.5 + (x - this.cx) / this.W) * this.size);
    const py = Math.floor((0.5 - (z - this.cz) / this.W) * this.size);
    if (px < 0 || py < 0 || px >= this.size || py >= this.size) return null;
    const a = new Uint8Array(4);
    this.renderer.readRenderTargetPixels(surface ? this.srt : this.rt, px, py, 1, 1, a);
    if (a[0] < 128) return null;
    return ((a[1] * 256 + a[2]) / 65535) * 128 - 64 + this.base;
  }
  dispose() {
    this.rt.dispose();
    this.srt.dispose();
    this.brt.dispose();
    this.mat.dispose();
  }
}
