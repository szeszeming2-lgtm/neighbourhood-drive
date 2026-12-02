// Small turntable renderer for the vehicle picker.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { buildVehicle } from '../vehicle/others.js';

export class CarPreview {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.scene = new THREE.Scene();
    const pm = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.camera = new THREE.PerspectiveCamera(30, 2, 0.1, 100);
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(4, 8, 5);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    Object.assign(key.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4 });
    this.scene.add(key, new THREE.HemisphereLight(0xdde8ff, 0x303030, 0.6));
    const floor = new THREE.Mesh(new THREE.CircleGeometry(4.2, 48), new THREE.ShadowMaterial({ opacity: 0.35 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);
    this.angle = 0.6;
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }
  set(key, color, stripes = true) {
    if (this.car) {
      this.scene.remove(this.car.group);
      this.car.paint.dispose();
    }
    this.car = buildVehicle(key, { color, stripes });
    this.car.group.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    if (this.car.lights) this.car.lights.head.emissiveIntensity = 1.5;
    this.scene.add(this.car.group);
    const L = Math.max(this.car.spec.L, 2.6);
    this.camera.position.set(0, L * 0.42 + this.car.spec.H * 0.3, L * 1.55);
    this.camera.lookAt(0, this.car.spec.H * 0.42, 0);
  }
  color(c) {
    if (this.car) this.car.paint.color.set(c);
  }
  loop(t) {
    if (this.dead) return;
    this.raf = requestAnimationFrame(this.loop);
    const c = this.canvas;
    const w = c.clientWidth, h = c.clientHeight;
    if (!w || !h) return;
    if (c.width !== Math.round(w * this.renderer.getPixelRatio())) {
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
    this.angle += 0.006;
    if (this.car) this.car.group.rotation.y = this.angle;
    this.renderer.render(this.scene, this.camera);
  }
  dispose() {
    this.dead = true;
    cancelAnimationFrame(this.raf);
    this.renderer.dispose();
    this.renderer.forceContextLoss?.();
  }
}
