import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createWalkControls } from './walk.js?v=9275258dba';

const viewport = document.querySelector('#viewport');
const canvasLayer = document.querySelector('#canvas-layer');
const message = document.querySelector('#viewer-message');
const revisionLabel = document.querySelector('#revision');
const roomSelect = document.querySelector('#room');
const walkToggle = document.querySelector('#walk-toggle');
const walkPad = document.querySelector('#walk-pad');
const walkHint = document.querySelector('#walk-hint');
const orbitHint = document.querySelector('#orbit-hint');
const layerInputs = [...document.querySelectorAll('[data-layer]')];
const modeButtons = [...document.querySelectorAll('[data-mode]')];
const cutEnabled = document.querySelector('#cut-enabled');
const cutHeight = document.querySelector('#cut-height');
const heightDisplay = document.querySelector('#height-display');
const camera = new THREE.PerspectiveCamera(42, 1, 0.05, 200);
const scene = new THREE.Scene();
scene.background = new THREE.Color('#303c3d');
scene.add(new THREE.HemisphereLight(0xf4f6ff, 0x9e8b74, 2.05));
const sun = new THREE.DirectionalLight(0xfff3da, 2.35);
sun.position.set(-12, 26, 18);
scene.add(sun);
const fill = new THREE.DirectionalLight(0xc3dae9, 0.85);
fill.position.set(16, 7, -14);
scene.add(fill);

const modes = {
  services: {
    label: 'Trade coordination',
    layers: new Set(['structure', 'electrical', 'water', 'drainage', 'fixtures']),
    cut: true,
  },
  interior: {
    label: 'Interior',
    layers: new Set(['structure', 'ceiling', 'furnishings']),
    cut: false,
  },
};
const loader = new GLTFLoader();
const wallPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);
const overviewDirection = new THREE.Vector3(0.71, 1.09, 1.07);
const planDirection = new THREE.Vector3(0, 1, 0.001);
const signedCorners = [-1, 1];
const dateFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
  timeZone: 'Asia/Karachi', timeZoneName: 'short',
});

let renderer;
let controls;
let walk;
let current;
let mode = 'services';
let pose = { view: 'overview' };
let checking = false;
let renderPending = false;
let verticalFov = 42;

function invalidate() {
  if (renderPending || !renderer) return;
  renderPending = true;
  requestAnimationFrame(() => {
    renderPending = false;
    renderer.render(scene, camera);
  });
}

function setMessage(text) {
  message.textContent = text;
  message.hidden = !text;
}

function setRevisionLabel(text, ready) {
  if (revisionLabel.textContent !== text) revisionLabel.textContent = text;
  revisionLabel.classList.toggle('ready', ready);
}

function initRenderer() {
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
  renderer.localClippingEnabled = true;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.domElement.tabIndex = 0;
  renderer.domElement.setAttribute('aria-label', 'Ground-floor 3D viewport');
  canvasLayer.append(renderer.domElement);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.maxPolarAngle = Math.PI * 0.96;
  controls.minDistance = 0.14;
  controls.maxDistance = 130;
  controls.listenToKeyEvents(renderer.domElement);
  controls.addEventListener('change', invalidate);
  walk = createWalkControls({
    camera, surface: renderer.domElement, pad: walkPad,
    model: () => current, redraw: invalidate,
    exit: () => {
      stopWalking();
      walkToggle.focus();
    },
  });
  let start;
  controls.addEventListener('start', () => {
    start = [camera.position.clone(), controls.target.clone()];
  });
  controls.addEventListener('end', () => {
    if (start && (!camera.position.equals(start[0]) || !controls.target.equals(start[1]))) {
      pose = { view: 'manual' };
    }
  });

  new ResizeObserver(() => {
    const { clientWidth: width, clientHeight: height } = canvasLayer;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    if (current && pose.view !== 'manual') applyPose();
    else updateProjection();
    invalidate();
  }).observe(canvasLayer);
}

function prepareModel(root) {
  const entries = [];
  const structureMaterials = new Map();
  const walkBarriers = [];
  const walkFloors = [];
  const bounds = new THREE.Box3();
  root.updateMatrixWorld(true);
  root.traverse((node) => {
    if (!node.isMesh) return;
    let owner = node;
    while (owner && !owner.userData.viewerLayer) owner = owner.parent;
    if (!owner) return;
    const { viewerLayer: layer, viewerInterior: interior } = owner.userData;
    entries.push({ node, layer, interior });
    if (owner.userData.viewerWalk === 'barrier') walkBarriers.push(node);
    if (owner.userData.viewerWalk === 'floor') walkFloors.push(node);
    if (layer === 'structure') {
      if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
      bounds.union(node.geometry.boundingBox.clone().applyMatrix4(node.matrixWorld));
      const clipMaterial = (material) => {
        if (!structureMaterials.has(material)) {
          structureMaterials.set(material, material.clone());
        }
        return structureMaterials.get(material);
      };
      node.material = Array.isArray(node.material)
        ? node.material.map(clipMaterial)
        : clipMaterial(node.material);
    }
  });
  if (bounds.isEmpty() || !entries.length) throw new Error('The model contains no visible architecture');
  return { root, entries, bounds, structureMaterials, walkBarriers, walkFloors };
}

function disposeModel(model) {
  const geometries = new Set();
  const materials = new Set(model.structureMaterials.keys());
  const textures = new Set();
  model.root.traverse((node) => {
    if (!node.isMesh) return;
    geometries.add(node.geometry);
    for (const material of [node.material].flat()) materials.add(material);
  });
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) {
    for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
    material.dispose();
  }
  for (const texture of textures) {
    texture.image?.close?.();
    texture.dispose();
  }
}

function applyLayers() {
  const preset = modes[mode];
  const height = Number(cutHeight.value);
  heightDisplay.value = `${height.toFixed(2)} m`;
  cutHeight.disabled = !preset.cut || !current;
  if (!current) return;
  wallPlane.constant = current.manifest.floorLevel + height;
  for (const { node, layer, interior } of current.entries) {
    node.visible = preset.layers.has(layer)
      || (mode === 'interior' && layer === 'fixtures' && interior && preset.layers.has('furnishings'));
  }
  for (const material of current.structureMaterials.values()) {
    if (Boolean(material.clippingPlanes?.length) !== preset.cut) {
      material.clippingPlanes = preset.cut ? [wallPlane] : null;
      material.needsUpdate = true;
    }
  }
  invalidate();
}

function updateProjection() {
  camera.fov = verticalFov;
  camera.updateProjectionMatrix();
}

function positionCamera(position, target, fov) {
  verticalFov = fov;
  updateProjection();
  controls.target.copy(target);
  camera.position.copy(position);
  controls.update();
  walk.reorient();
  invalidate();
}

function fitBox(bounds, direction, padding = 1.16) {
  const target = bounds.getCenter(new THREE.Vector3());
  const half = bounds.getSize(new THREE.Vector3()).multiplyScalar(0.5);
  const back = direction.clone().normalize();
  const right = new THREE.Vector3(0, 1, 0).cross(back).normalize();
  const up = back.clone().cross(right);
  const vertical = Math.tan(THREE.MathUtils.degToRad(42 / 2));
  const horizontal = vertical * camera.aspect;
  let distance = 0;
  for (const x of signedCorners) {
    for (const y of signedCorners) {
      for (const z of signedCorners) {
        const corner = new THREE.Vector3(half.x * x, half.y * y, half.z * z);
        distance = Math.max(distance, corner.dot(back) + padding * Math.max(
          Math.abs(corner.dot(up)) / vertical,
          Math.abs(corner.dot(right)) / horizontal,
        ));
      }
    }
  }
  positionCamera(target.clone().addScaledVector(back, distance), target, 42);
}

function applyPose() {
  if (!current) return;
  if (pose.view === 'room') {
    const room = current.manifest.rooms.find(({ name }) => name === pose.name);
    if (room) {
      const position = new THREE.Vector3().fromArray(room.position);
      const direction = new THREE.Vector3().fromArray(room.direction);
      if (mode === 'interior') {
        const fov = THREE.MathUtils.radToDeg(2 * Math.atan(
          Math.tan(THREE.MathUtils.degToRad(room.horizontalFov) / 2) / camera.aspect,
        ));
        positionCamera(position, position.clone().addScaledVector(direction, 1.6), Math.min(80, Math.max(41, fov)));
        return;
      }
      const target = position.addScaledVector(direction, 1.6);
      target.y = current.manifest.floorLevel + 0.6;
      const roomBounds = new THREE.Box3().setFromCenterAndSize(target, new THREE.Vector3(5.2, 2.2, 5.2));
      fitBox(roomBounds, overviewDirection);
      return;
    }
    pose = { view: 'overview' };
  }
  if (pose.view === 'manual') return;
  const bounds = current.bounds.clone();
  if (modes[mode].cut) {
    bounds.max.y = Math.min(bounds.max.y, current.manifest.floorLevel + Math.max(3.8, Number(cutHeight.value)));
  }
  fitBox(bounds, pose.view === 'plan' ? planDirection : overviewDirection);
}

function syncControls() {
  const preset = modes[mode];
  for (const button of modeButtons) button.setAttribute('aria-pressed', button.dataset.mode === mode);
  for (const input of layerInputs) {
    input.checked = preset.layers.has(input.dataset.layer);
    input.disabled = !current || !current.manifest.layers[input.dataset.layer];
  }
  cutEnabled.checked = preset.cut;
  cutEnabled.disabled = !current;
  const walking = walk?.active ?? false;
  walkToggle.hidden = mode !== 'interior';
  walkToggle.disabled = !current;
  walkToggle.setAttribute('aria-pressed', walking);
  walkPad.hidden = walkHint.hidden = !walking;
  orbitHint.hidden = walking;
  viewport.classList.toggle('walking', walking);
  document.querySelector('#view-label').textContent = walking ? 'Walking' : preset.label;
  document.querySelector('#trade-note').hidden = mode !== 'services';
  roomSelect.value = pose.view === 'room' ? pose.name : '';
  applyLayers();
}

function stopWalking() {
  if (!walk?.active) return;
  walk.stop();
  controls.enabled = true;
  controls.target.copy(camera.position).addScaledVector(camera.getWorldDirection(new THREE.Vector3()), 1.6);
  controls.update();
  syncControls();
}

walkToggle.addEventListener('click', () => {
  if (!current || mode !== 'interior') return;
  if (walk.active) return stopWalking();
  if (pose.view !== 'room') {
    const room = current.manifest.rooms.find(({ name }) => name === 'Entry foyer') ?? current.manifest.rooms[0];
    pose = { view: 'room', name: room.name };
    modes.interior.layers.add('ceiling');
    applyPose();
  }
  pose = { view: 'manual' };
  controls.enabled = false;
  walk.start();
  syncControls();
  renderer.domElement.focus({ preventScroll: true });
});

function showCamera(view) {
  if (!current) return;
  stopWalking();
  if (mode === 'interior') modes.interior.layers.delete('ceiling');
  pose = { view };
  syncControls();
  applyPose();
}

function updateRooms(rooms) {
  roomSelect.replaceChildren(new Option('Choose a room', ''));
  for (const { name } of rooms) {
    if (name === 'Ground floor overview') continue;
    roomSelect.add(new Option(name, name));
  }
  roomSelect.disabled = false;
}

async function checkRevision() {
  if (checking || document.hidden || !renderer) return;
  checking = true;
  try {
    const response = await fetch('./revision.json', { cache: 'no-store' });
    if (!response.ok) throw new Error(`Revision request failed (${response.status})`);
    const manifest = await response.json();
    if (manifest.revision !== current?.manifest.revision) {
      const { scene: root } = await loader.loadAsync(manifest.model);
      const next = { ...prepareModel(root), manifest };
      if (current) {
        scene.remove(current.root);
        disposeModel(current);
      }
      current = next;
      scene.add(next.root);
      updateRooms(manifest.rooms);
      document.dispatchEvent(new CustomEvent('chenab-model-loaded', { detail: manifest }));
      syncControls();
      applyPose();
      setMessage('');
      viewport.setAttribute('aria-busy', 'false');
    }
    const status = {
      updating: 'Exporting changes',
      error: 'Export failed, showing last saved revision',
    }[manifest.sync] || dateFormat.format(new Date(manifest.publishedAt));
    setRevisionLabel(`Revision ${manifest.revision} · ${status}`, !manifest.sync);
  } catch (error) {
    console.error(error);
    setRevisionLabel(current ? `Revision ${current.manifest.revision} · Checking for updates` : 'Waiting for model', false);
    if (!current) {
      setMessage('The model is unavailable. The viewer will retry automatically.');
      viewport.setAttribute('aria-busy', 'false');
    }
  } finally {
    checking = false;
  }
}

for (const button of modeButtons) {
  button.addEventListener('click', () => {
    if (button.dataset.mode === mode) return;
    stopWalking();
    mode = button.dataset.mode;
    const firstRoom = current?.manifest.rooms.find(({ name }) => name === 'Kitchen and laundry');
    pose = mode === 'interior' && firstRoom ? { view: 'room', name: firstRoom.name } : { view: 'overview' };
    if (mode === 'interior') modes.interior.layers.add('ceiling');
    syncControls();
    applyPose();
  });
}

for (const button of document.querySelectorAll('[data-camera]')) {
  button.addEventListener('click', () => showCamera(button.dataset.camera));
}
for (const input of layerInputs) {
  input.addEventListener('change', () => {
    const { layers } = modes[mode];
    if (input.checked) layers.add(input.dataset.layer);
    else layers.delete(input.dataset.layer);
    applyLayers();
  });
}
roomSelect.addEventListener('change', () => {
  if (!roomSelect.value) return showCamera('overview');
  pose = { view: 'room', name: roomSelect.value };
  if (mode === 'interior') modes.interior.layers.add('ceiling');
  applyPose();
  if (walk?.active) {
    pose = { view: 'manual' };
    renderer.domElement.focus({ preventScroll: true });
  }
  syncControls();
});
cutEnabled.addEventListener('change', () => {
  modes[mode].cut = cutEnabled.checked;
  applyLayers();
});
cutHeight.addEventListener('input', applyLayers);

try {
  initRenderer();
  syncControls();
  checkRevision();
  setInterval(checkRevision, 3500);
  window.addEventListener('focus', checkRevision);
  document.addEventListener('visibilitychange', checkRevision);
} catch (error) {
  console.error(error);
  syncControls();
  setMessage('This browser could not start the 3D viewer. Try a browser with WebGL enabled.');
  setRevisionLabel('3D unavailable', false);
  viewport.setAttribute('aria-busy', 'false');
}
