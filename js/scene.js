/* =========================================================
   scene.js — 책 100권이 떠 있는 3D 공간 (three.js / WebGL)
   - 마우스를 누른 채 끌면 시선이 움직이고, 휠·핀치로 앞뒤로 유영한다.
   - 책에 마우스를 올리면 나를 향해 똑바로 서고, 클릭하면 정보를 연다.
   - 키워드는 공간에 떠오르고, 이어진 책들과 얇은 선으로 연결된다.
   ========================================================= */
import * as THREE from 'three';
import { coverOf, averageColor, drawCoverCanvas } from './cover.js?v=8';

const BOOK = { w: 96, h: 138, d: 16 };
const BG = 0x0f1116;
/** 책을 흩뿌리는 3D 격자: 칸 간격을 넓게 잡고, 칸마다 위치를 조금씩 흔든다 */
const GRID = {
  cell: 460, // 칸 간격
  cols: 7, // 좌우 칸 수
  rows: 5, // 위아래 칸 수
  zStart: 1900, // 가장 앞 층 (시작 위치 뒤쪽까지 책이 있다)
  layers: 8, // 앞뒤 층 수 → 7×5×8 = 280칸, 책 220권이면 대부분의 칸이 찬다
  jitter: 0.32, // 칸 안에서 흔드는 정도 (칸 간격 대비)
};
/** 카메라가 갈 수 있는 범위 */
// 카메라는 책이 있는 공간 안에서만 움직여, 어느 쪽을 봐도 책이 보이게 한다
const LIMIT = { x: 1250, y: 800, zNear: 1750, zFar: -1300 };
/** 위아래로 고개를 돌릴 수 있는 최대 각도(라디안) — 너무 올려다보면 책이 없는 천장이 보인다 */
const MAX_PITCH = 0.8;
const START = new THREE.Vector3(0, 0, 1150);

const rand = (min, max) => min + Math.random() * (max - min);
const damp = (dt, speed) => 1 - Math.exp(-dt * speed);

export function createScene({ root, labelsLayer, tooltip, getSpawnPoint, onSelect }) {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- 렌더러·카메라·안개 ---------- */
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.className = 'scene__canvas';
  root.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BG);
  scene.fog = new THREE.Fog(BG, 600, 3300); // 멀수록 안개 속으로 사라진다

  const camera = new THREE.PerspectiveCamera(55, 1, 1, 7000);
  camera.position.copy(START);

  scene.add(new THREE.AmbientLight(0xffffff, 1.5));
  const sun = new THREE.DirectionalLight(0xfff1dc, 1.6);
  sun.position.set(400, 700, 900);
  scene.add(sun);

  /* ---------- 공간에 떠 있는 먼지 (유영하는 느낌) ---------- */
  const dust = (() => {
    const count = 900;
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      pos[i * 3] = rand(-LIMIT.x, LIMIT.x);
      pos[i * 3 + 1] = rand(-LIMIT.y, LIMIT.y);
      pos[i * 3 + 2] = rand(LIMIT.zFar, LIMIT.zNear);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({ color: 0xd6c39a, size: 2.2, transparent: true, opacity: 0.35, depthWrite: false });
    const points = new THREE.Points(geo, mat);
    scene.add(points);
    return points;
  })();

  /* ---------- 공용 텍스처 ---------- */
  const loader = new THREE.TextureLoader();
  const maxAniso = renderer.capabilities.getMaxAnisotropy();

  function stripeTexture(vertical) {
    const c = document.createElement('canvas');
    c.width = 64; c.height = 64;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ece4d2';
    ctx.fillRect(0, 0, 64, 64);
    ctx.fillStyle = '#cfc6b3';
    for (let i = 0; i < 64; i += 4) {
      if (vertical) ctx.fillRect(i, 0, 1, 64); else ctx.fillRect(0, i, 64, 1);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }
  const pagesSideTex = stripeTexture(true);
  const pagesTopTex = stripeTexture(false);

  const haloTex = (() => {
    const c = document.createElement('canvas');
    c.width = 128; c.height = 128;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 64);
    g.addColorStop(0, 'rgba(214,195,154,0.9)');
    g.addColorStop(0.45, 'rgba(214,195,154,0.35)');
    g.addColorStop(1, 'rgba(214,195,154,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  })();

  const bookGeo = new THREE.BoxGeometry(BOOK.w, BOOK.h, BOOK.d);

  /* ---------- 공간 격자: 책을 흩뿌린 칸의 경계를 얇은 실선으로 ---------- */
  const grid = (() => {
    const half = GRID.cell / 2;
    const xs = Array.from({ length: GRID.cols + 1 }, (_, i) => (i - GRID.cols / 2) * GRID.cell);
    const ys = Array.from({ length: GRID.rows + 1 }, (_, i) => (i - GRID.rows / 2) * GRID.cell);
    const zs = Array.from({ length: GRID.layers + 1 }, (_, i) => GRID.zStart + half - i * GRID.cell);
    const [x0, x1] = [xs[0], xs[xs.length - 1]];
    const [y0, y1] = [ys[0], ys[ys.length - 1]];
    const [z0, z1] = [zs[0], zs[zs.length - 1]];
    const pts = [];
    for (const y of ys) for (const z of zs) pts.push(x0, y, z, x1, y, z); // 좌우 선
    for (const x of xs) for (const z of zs) pts.push(x, y0, z, x, y1, z); // 위아래 선
    for (const x of xs) for (const y of ys) pts.push(x, y, z0, x, y, z1); // 앞뒤 선
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const mat = new THREE.LineBasicMaterial({ color: 0xb9b3a6, transparent: true, opacity: 0.22, depthWrite: false });
    const lines = new THREE.LineSegments(geo, mat);
    scene.add(lines);
    return lines;
  })();

  /* ---------- 상태 ---------- */
  const books = [];
  const keywords = [];
  let width = 1;
  let height = 1;
  let paused = false;
  let time = 0;
  let last = performance.now();

  // 시선(yaw: 좌우, pitch: 위아래)과 이동 속도
  const look = { yaw: 0, pitch: 0, tYaw: 0, tPitch: 0 };
  let velocity = 0;
  let fly = null; // 특정 책으로 날아가는 중일 때
  const keysDown = new Set();

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2(10, 10);
  let pointerInside = false;
  let hovered = null;
  let focused = null;

  /* ---------- 책 만들기 ---------- */
  function createBook(data) {
    const { color } = coverOf(data);
    const front = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true });
    const side = new THREE.MeshLambertMaterial({ color, transparent: true });
    const pagesSide = new THREE.MeshLambertMaterial({ map: pagesSideTex, transparent: true });
    const pagesTop = new THREE.MeshLambertMaterial({ map: pagesTopTex, transparent: true });
    // BoxGeometry 면 순서: +x(오른쪽 책장), -x(책등), +y(위), -y(아래), +z(앞표지), -z(뒤표지)
    const materials = [pagesSide, side, pagesTop, pagesTop, front, side];
    const mesh = new THREE.Mesh(bookGeo, materials);

    const useCanvas = () => {
      const tex = new THREE.CanvasTexture(drawCoverCanvas(data));
      tex.colorSpace = THREE.SRGBColorSpace;
      front.map = tex;
      front.needsUpdate = true;
    };
    if (data.cover) {
      loader.load(data.cover, (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = maxAniso;
        front.map = tex;
        front.needsUpdate = true;
        const avg = averageColor(tex.image);
        if (avg) side.color.set(avg).multiplyScalar(0.8);
      }, undefined, useCanvas);
    } else {
      useCanvas();
    }

    const halo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: haloTex, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    halo.scale.set(BOOK.w * 2.6, BOOK.h * 2.2, 1);
    halo.position.z = -BOOK.d;
    halo.visible = false;
    mesh.add(halo);

    return { mesh, materials, halo };
  }

  /**
   * 넓은 3D 격자의 칸 중 일부를 골라 책을 하나씩 놓는다.
   * 칸이 고르게 퍼져 있어 한쪽에 몰리거나 비는 곳이 없고, 칸 안에서 위치를 흔들어 격자처럼 보이지 않는다.
   */
  function scatterPositions(count) {
    const cells = [];
    for (let iz = 0; iz < GRID.layers; iz += 1) {
      for (let iy = 0; iy < GRID.rows; iy += 1) {
        for (let ix = 0; ix < GRID.cols; ix += 1) {
          const center = new THREE.Vector3(
            (ix - (GRID.cols - 1) / 2) * GRID.cell,
            (iy - (GRID.rows - 1) / 2) * GRID.cell,
            GRID.zStart - iz * GRID.cell,
          );
          if (center.distanceTo(START) < GRID.cell * 0.9) continue; // 시작 자리 바로 앞은 비워 둔다
          cells.push(center);
        }
      }
    }
    // 칸 순서를 섞고 앞에서부터 필요한 만큼 쓴다
    for (let i = cells.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [cells[i], cells[j]] = [cells[j], cells[i]];
    }
    const j = GRID.cell * GRID.jitter;
    return cells.slice(0, count).map((c) => c.add(new THREE.Vector3(rand(-j, j), rand(-j, j), rand(-j, j))));
  }

  function setBooks(list) {
    const positions = scatterPositions(list.length);
    list.forEach((data, index) => {
      const { mesh, materials, halo } = createBook(data);
      const base = positions[index] ?? positions[index % positions.length].clone();
      const book = {
        data, mesh, materials, halo, base,
        rot: new THREE.Euler(rand(-0.3, 0.3), rand(-0.55, 0.55), rand(-0.35, 0.35)), // 앞표지가 보이는 범위 안에서만 기울인다
        drift: new THREE.Vector3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize().multiplyScalar(rand(2, 5)),
        phase: rand(0, Math.PI * 2),
        hover: 0,
        count: 0,
        glow: false,
        dim: false,
      };
      mesh.position.copy(base);
      mesh.userData.book = book;
      scene.add(mesh);
      books.push(book);
    });
  }

  /* ---------- 카메라 조작 ---------- */
  const canvas = renderer.domElement;
  const pointers = new Map();
  let drag = null; // { x, y, moved }
  let pinchDist = 0;

  function setPointer(e) {
    const rect = canvas.getBoundingClientRect();
    pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  }

  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      drag = { x: e.clientX, y: e.clientY, moved: 0 };
      canvas.classList.add('scene__canvas--grabbing');
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
      drag = null;
    }
    fly = null;
  });

  canvas.addEventListener('pointermove', (e) => {
    pointerInside = true;
    setPointer(e);
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size === 2) {
      // 두 손가락 핀치: 벌리면 앞으로, 오므리면 뒤로
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      velocity += (dist - pinchDist) * 12;
      pinchDist = dist;
      return;
    }
    if (drag) {
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      drag.moved += Math.abs(dx) + Math.abs(dy);
      drag.x = e.clientX;
      drag.y = e.clientY;
      // 공간을 손으로 잡아끄는 느낌: 끄는 방향으로 책들이 따라온다 (시선은 반대로 돈다)
      look.tYaw += dx * 0.0032;
      look.tPitch = THREE.MathUtils.clamp(look.tPitch + dy * 0.0032, -MAX_PITCH, MAX_PITCH);
    }
  });

  function endPointer(e) {
    pointers.delete(e.pointerId);
    if (drag && drag.moved < 6 && hovered) onSelect(hovered.data); // 끌지 않고 누른 것 = 클릭
    if (pointers.size === 0) {
      drag = null;
      canvas.classList.remove('scene__canvas--grabbing');
    }
  }
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('pointerleave', () => { pointerInside = false; });

  // 휠·트랙패드: 확대(위로 스크롤, 핀치 아웃)는 앞으로, 축소는 뒤로
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : 1;
    const strength = e.ctrlKey ? 14 : 4.5; // ctrlKey = 트랙패드 핀치
    velocity -= e.deltaY * unit * strength;
    velocity = THREE.MathUtils.clamp(velocity, -2600, 2600);
    fly = null;
  }, { passive: false });

  // 키보드: W/S·↑/↓ 앞뒤, A/D·←/→ 둘러보기
  window.addEventListener('keydown', (e) => {
    if (e.target.closest?.('input, textarea')) return;
    const key = e.key.toLowerCase();
    if (['w', 's', 'a', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key)) {
      if (e.target.closest?.('.book-list')) return; // 책 목록에서는 방향키로 목록을 이동
      keysDown.add(key);
      fly = null;
    }
  });
  window.addEventListener('keyup', (e) => keysDown.delete(e.key.toLowerCase()));
  window.addEventListener('blur', () => keysDown.clear());

  /* ---------- 매 프레임 ---------- */
  const forward = new THREE.Vector3();
  const tmpV = new THREE.Vector3();
  const tmpQ = new THREE.Quaternion();
  const faceQ = new THREE.Quaternion();
  const dummy = new THREE.Object3D();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');

  function updateCamera(dt) {
    if (keysDown.has('w') || keysDown.has('arrowup')) velocity += 2200 * dt;
    if (keysDown.has('s') || keysDown.has('arrowdown')) velocity -= 2200 * dt;
    if (keysDown.has('a') || keysDown.has('arrowleft')) look.tYaw += 1.4 * dt;
    if (keysDown.has('d') || keysDown.has('arrowright')) look.tYaw -= 1.4 * dt;

    look.yaw += (look.tYaw - look.yaw) * damp(dt, 7);
    look.pitch += (look.tPitch - look.pitch) * damp(dt, 7);
    camera.quaternion.setFromEuler(euler.set(look.pitch, look.yaw, 0));
    camera.getWorldDirection(forward);

    if (fly) {
      fly.t = Math.min(1, fly.t + dt / fly.duration);
      const k = 1 - (1 - fly.t) ** 3;
      camera.position.lerpVectors(fly.from, fly.to, k);
      if (fly.t >= 1) fly = null;
    } else {
      camera.position.addScaledVector(forward, velocity * dt);
    }
    velocity *= Math.exp(-dt * 2.4); // 관성: 천천히 멈춘다

    // 공간 밖으로 나가지 않도록 부드럽게 밀어 넣는다
    const p = camera.position;
    p.x = THREE.MathUtils.clamp(p.x, -LIMIT.x, LIMIT.x);
    p.y = THREE.MathUtils.clamp(p.y, -LIMIT.y, LIMIT.y);
    p.z = THREE.MathUtils.clamp(p.z, LIMIT.zFar, LIMIT.zNear);
  }

  function updateHover() {
    let next = null;
    if (focused) {
      next = focused;
    } else if (pointerInside && !(drag && drag.moved > 6) && pointers.size < 2) {
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(books.map((b) => b.mesh), false);
      const hit = hits.find((h) => !h.object.userData.book.dim) ?? hits[0];
      next = hit ? hit.object.userData.book : null;
    }
    if (next !== hovered) {
      hovered = next;
      canvas.classList.toggle('scene__canvas--pointer', Boolean(hovered) && !focused);
    }
  }

  function updateBooks(dt) {
    const camUp = tmpV.set(0, 1, 0).applyQuaternion(camera.quaternion).clone();
    for (const b of books) {
      const target = b === hovered ? 1 : 0;
      b.hover += (target - b.hover) * damp(dt, 8);

      // 둥실둥실: 아주 천천히 흔들리며 떠다닌다
      const t = time;
      const m = b.mesh;
      m.position.set(
        b.base.x + Math.sin(t * 0.13 + b.phase) * b.drift.x * 6,
        b.base.y + Math.sin(t * 0.4 + b.phase) * 8 + Math.sin(t * 0.11 + b.phase) * b.drift.y * 6,
        b.base.z + Math.cos(t * 0.12 + b.phase) * b.drift.z * 6,
      );
      // 앞표지는 언제나 나(카메라)를 향하고, 그 위에 살짝 기울어진 각도만 더한다.
      // → 어느 위치에서 봐도 책 뒷면은 보이지 않는다.
      dummy.position.copy(m.position);
      dummy.up.copy(camUp);
      dummy.lookAt(camera.position);
      faceQ.copy(dummy.quaternion);

      const k = 1 - b.hover; // 마우스를 올리면 기울기가 사라지고 똑바로 선다
      euler.set(
        (b.rot.x + Math.sin(t * 0.25 + b.phase) * 0.05) * k,
        (b.rot.y + Math.cos(t * 0.2 + b.phase) * 0.08) * k,
        (b.rot.z + Math.sin(t * 0.17 + b.phase) * 0.05) * k,
        'XYZ',
      );
      tmpQ.setFromEuler(euler);
      tmpQ.premultiply(faceQ);

      if (b.hover > 0.001) {
        m.position.lerp(tmpV.copy(camera.position), 0.12 * b.hover);
      }
      m.quaternion.copy(tmpQ);
      m.scale.setScalar(1 + 0.3 * b.hover);

      if (b.glow) {
        b.halo.material.opacity = 0.55 + Math.sin(performance.now() / 600 + b.phase) * 0.25;
      }
    }
  }

  /** 3D 좌표 → 화면 좌표 */
  function toScreen(vec) {
    tmpV.copy(vec).project(camera);
    const visible = tmpV.z < 1 && tmpV.z > -1 && Math.abs(tmpV.x) < 1.2 && Math.abs(tmpV.y) < 1.2;
    return { x: (tmpV.x + 1) / 2 * width, y: (1 - tmpV.y) / 2 * height, visible };
  }

  function updateKeywords(dt) {
    for (const kw of keywords) {
      kw.age += dt;
      const k = Math.min(1, kw.age / 1.4);
      const ease = 1 - (1 - k) ** 3;
      kw.pos.lerpVectors(kw.from, kw.to, ease);
      kw.pos.y += Math.sin(time * 0.5 + kw.phase) * 6;

      const s = toScreen(kw.pos);
      const dist = camera.position.distanceTo(kw.pos);
      kw.el.style.opacity = s.visible ? String(THREE.MathUtils.clamp(1.4 - dist / 2600, 0.25, 1)) : '0';
      kw.el.style.transform = `translate3d(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px, 0) translate(-50%, -50%)`;

      for (const link of kw.links) {
        const p = Math.min(1, Math.max(0, (kw.age - link.delay) / 1.1));
        const arr = link.line.geometry.attributes.position.array;
        const bp = link.book.mesh.position;
        arr[0] = kw.pos.x; arr[1] = kw.pos.y; arr[2] = kw.pos.z;
        arr[3] = kw.pos.x + (bp.x - kw.pos.x) * p;
        arr[4] = kw.pos.y + (bp.y - kw.pos.y) * p;
        arr[5] = kw.pos.z + (bp.z - kw.pos.z) * p;
        link.line.geometry.attributes.position.needsUpdate = true;
      }
    }
  }

  function updateTooltip() {
    if (!hovered || (drag && drag.moved > 6)) {
      tooltip.classList.remove('tooltip--visible');
      return;
    }
    tmpV.copy(hovered.mesh.position);
    tmpV.y -= BOOK.h * 0.75;
    const s = toScreen(tmpV);
    tooltip.textContent = `${hovered.data.title} · ${hovered.data.author}`;
    tooltip.style.transform = `translate3d(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px, 0) translate(-50%, 0)`;
    tooltip.classList.toggle('tooltip--visible', s.visible);
  }

  function frame(now) {
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    if (!paused && !reduceMotion) time += dt;

    updateCamera(dt);
    updateHover();
    updateBooks(dt);
    updateKeywords(dt);
    updateTooltip();
    dust.rotation.y = time * 0.004;
    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }

  function resize() {
    const rect = root.getBoundingClientRect();
    width = Math.max(1, rect.width);
    height = Math.max(1, rect.height);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(root);
  resize();
  requestAnimationFrame(frame);

  /* ---------- 키워드 ---------- */
  function setMaterialState(b) {
    for (const mat of b.materials) {
      mat.opacity = b.dim ? 0.12 : 1;
      mat.depthWrite = !b.dim;
      const fog = b.count === 0; // 키워드와 이어진 책은 안개를 벗어나 또렷하게
      if (mat.fog !== fog) { mat.fog = fog; mat.needsUpdate = true; }
    }
    b.halo.visible = b.glow;
    if (!b.glow) b.halo.material.opacity = 0;
  }

  function refreshStates() {
    for (const b of books) b.count = 0;
    for (const kw of keywords) for (const link of kw.links) link.book.count += 1;
    const max = Math.max(0, ...books.map((b) => b.count));
    const glowOn = keywords.length >= 2 && max >= 2;
    for (const b of books) {
      b.dim = keywords.length > 0 && b.count === 0;
      b.glow = glowOn && b.count === max;
      setMaterialState(b);
    }
    for (const kw of keywords) {
      for (const link of kw.links) link.line.material.opacity = glowOn && link.book.count === max ? 0.85 : 0.4;
    }
    return { max, glowCount: glowOn ? books.filter((b) => b.glow).length : 0 };
  }

  function addKeyword({ term, color, bookIds }) {
    const el = document.createElement('div');
    el.className = 'keyword keyword--enter';
    el.style.setProperty('--kw', color);
    const label = document.createElement('span');
    label.textContent = `#${term}`;
    const count = document.createElement('span');
    count.className = 'keyword__count';
    count.textContent = String(bookIds.length);
    el.append(label, count);
    labelsLayer.append(el);

    // 검색창 위치에서 출발해, 지금 보고 있는 방향의 공간으로 떠오른다
    camera.getWorldDirection(forward);
    const right = tmpV.set(1, 0, 0).applyQuaternion(camera.quaternion).clone();
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    const spawn = getSpawnPoint();
    const ndc = new THREE.Vector3((spawn.x / width) * 2 - 1, -(spawn.y / height) * 2 + 1, 0.5).unproject(camera);
    const from = camera.position.clone().add(ndc.sub(camera.position).normalize().multiplyScalar(420));

    // 화면 위쪽 넓은 범위에서, 이미 떠 있는 키워드와 화면상 가장 멀리 떨어진 자리를 고른다
    const others = keywords.map((k) => toScreen(k.pos));
    let to = null;
    let bestGap = -1;
    for (let i = 0; i < 16; i += 1) {
      const dist = rand(560, 820);
      const halfH = dist * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      const halfW = halfH * camera.aspect;
      const candidate = camera.position.clone()
        .addScaledVector(forward, dist)
        .addScaledVector(right, rand(-0.7, 0.7) * halfW)
        .addScaledVector(up, rand(0.05, 0.6) * halfH);
      const s = toScreen(candidate);
      const gap = others.reduce((m, o) => Math.min(m, Math.hypot(o.x - s.x, o.y - s.y)), Infinity);
      if (gap > bestGap) { bestGap = gap; to = candidate; }
    }

    const color3 = new THREE.Color(color);
    const links = [];
    for (const id of bookIds) {
      const book = books.find((b) => b.data.id === id);
      if (!book) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
      const line = new THREE.Line(geo, new THREE.LineBasicMaterial({
        color: color3, transparent: true, opacity: 0.4, fog: false, depthWrite: false,
      }));
      line.frustumCulled = false;
      scene.add(line);
      links.push({ book, line, delay: 0.3 + Math.random() * 0.5 });
    }

    keywords.push({ term, el, from, to, pos: from.clone(), phase: rand(0, 6), age: 0, links });
    return refreshStates();
  }

  function removeKeyword(term) {
    const index = keywords.findIndex((k) => k.term === term);
    if (index === -1) return refreshStates();
    const [kw] = keywords.splice(index, 1);
    for (const link of kw.links) {
      scene.remove(link.line);
      link.line.geometry.dispose();
      link.line.material.dispose();
    }
    kw.el.classList.add('keyword--leave');
    setTimeout(() => kw.el.remove(), 400);
    return refreshStates();
  }

  /* ---------- 그 밖의 조작 ---------- */
  function setPaused(value) { paused = value; }

  /** 격자 보이기/숨기기 */
  function setGridVisible(value) { grid.visible = value; }

  /** 처음 자리로 돌아간다 */
  function resetView() {
    velocity = 0;
    look.tYaw = 0;
    look.tPitch = 0;
    fly = { from: camera.position.clone(), to: START.clone(), t: 0, duration: 1.4 };
  }

  /** 키보드로 책을 고르면 그 책 앞으로 날아가 똑바로 세운다 */
  function focusBook(id) {
    const book = books.find((b) => b.data.id === id);
    focused = book ?? null;
    if (!book) return;
    const target = book.mesh.position.clone();
    const dir = target.clone().sub(camera.position).normalize();
    velocity = 0;
    fly = { from: camera.position.clone(), to: target.clone().addScaledVector(dir, -380), t: 0, duration: 1.1 };
    look.tYaw = Math.atan2(-dir.x, -dir.z);
    look.tPitch = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1)), -MAX_PITCH, MAX_PITCH);
    // 시선 각도가 크게 튀지 않도록 가장 가까운 방향으로 돈다
    while (look.tYaw - look.yaw > Math.PI) look.tYaw -= Math.PI * 2;
    while (look.tYaw - look.yaw < -Math.PI) look.tYaw += Math.PI * 2;
  }

  function blurBook() { focused = null; }

  return { setBooks, addKeyword, removeKeyword, setPaused, setGridVisible, resetView, focusBook, blurBook };
}
