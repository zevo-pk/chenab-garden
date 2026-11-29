import * as THREE from 'three';

const keyDirections = {
  KeyW: 'forward', ArrowUp: 'forward', KeyS: 'back', ArrowDown: 'back',
  KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right',
};
const eyeHeight = 1.55;
const bodyRadius = 0.14;
const walkSpeed = 1.75;
const down = new THREE.Vector3(0, -1, 0);
const sampleOffsets = [-bodyRadius, 0, bodyRadius];
const barrierHeights = [-0.65, 0];

export function createWalkControls({ camera, surface, pad, model, redraw, exit }) {
  const pressed = new Map();
  const look = new THREE.Euler(0, 0, 0, 'YXZ');
  const ray = new THREE.Raycaster();
  const direction = new THREE.Vector3();
  const side = new THREE.Vector3();
  const target = new THREE.Vector3();
  const probe = new THREE.Vector3();
  let active = false;
  let frame = 0;
  let lastTick = 0;
  let drag = null;

  function tryMove(distance) {
    const { walkBarriers, walkFloors, bounds, manifest } = model();
    side.set(-direction.z, 0, direction.x);
    const barriers = walkBarriers.filter((mesh) => mesh.visible);
    ray.near = 0.001;
    ray.far = distance + bodyRadius;
    for (const offset of sampleOffsets) {
      for (const height of barrierHeights) {
        probe.copy(camera.position).addScaledVector(side, offset);
        probe.y += height;
        ray.set(probe, direction);
        if (ray.intersectObjects(barriers, false).length) return;
      }
    }
    target.copy(camera.position).addScaledVector(direction, distance);
    if (target.x < bounds.min.x || target.x > bounds.max.x
        || target.z < bounds.min.z || target.z > bounds.max.z) return;
    if (walkFloors.length) {
      probe.set(target.x, camera.position.y - eyeHeight + 0.45, target.z);
      ray.set(probe, down);
      ray.far = 1.15;
      const floor = ray.intersectObjects(walkFloors, false)[0];
      if (!floor) return;
      target.y = floor.point.y + eyeHeight;
    } else {
      target.y = manifest.floorLevel + eyeHeight;
    }
    camera.position.copy(target);
    redraw();
  }

  function move(directions, distance) {
    const forward = Number(directions.has('forward')) - Number(directions.has('back'));
    const strafe = Number(directions.has('right')) - Number(directions.has('left'));
    if (!forward && !strafe) return;
    const x = Math.sin(look.y);
    const z = Math.cos(look.y);
    direction.set(strafe * z - forward * x, 0, -strafe * x - forward * z).normalize();
    tryMove(distance);
  }

  function tick(now) {
    frame = 0;
    if (!active || !pressed.size) return;
    move(new Set(pressed.values()), walkSpeed * Math.min((now - lastTick) / 1000, 0.033));
    lastTick = now;
    frame = requestAnimationFrame(tick);
  }

  function press(id, action) {
    if (pressed.has(id)) return;
    pressed.set(id, action);
    if (!frame) {
      move(new Set(pressed.values()), 0.085);
      lastTick = performance.now();
      frame = requestAnimationFrame(tick);
    }
  }

  function clearInput() {
    pressed.clear();
    drag = null;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  }

  window.addEventListener('keydown', (event) => {
    if (!active) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      exit();
      return;
    }
    const action = keyDirections[event.code];
    if (!action || event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.target !== surface && !pad.contains(event.target) && event.target !== document.body) return;
    event.preventDefault();
    press(event.code, action);
  });
  window.addEventListener('keyup', ({ code }) => pressed.delete(code));
  window.addEventListener('blur', clearInput);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearInput();
  });
  surface.addEventListener('blur', () => {
    for (const code of Object.keys(keyDirections)) pressed.delete(code);
  });

  for (const button of pad.querySelectorAll('[data-move]')) {
    const action = button.dataset.move;
    button.addEventListener('pointerdown', (event) => {
      if (!active || event.button !== 0) return;
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      press(event.pointerId, action);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      button.addEventListener(type, ({ pointerId }) => pressed.delete(pointerId));
    }
    button.addEventListener('click', (event) => {
      if (active && event.detail === 0) move(new Set([action]), 0.22);
    });
  }

  surface.addEventListener('pointerdown', (event) => {
    if (!active || drag || event.button !== 0) return;
    surface.setPointerCapture(event.pointerId);
    surface.focus({ preventScroll: true });
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
  });
  surface.addEventListener('pointermove', (event) => {
    if (!active || drag?.id !== event.pointerId) return;
    look.y -= (event.clientX - drag.x) * 0.0038;
    look.x = THREE.MathUtils.clamp(look.x - (event.clientY - drag.y) * 0.0038, -1.42, 1.42);
    drag.x = event.clientX;
    drag.y = event.clientY;
    camera.quaternion.setFromEuler(look);
    redraw();
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    surface.addEventListener(type, ({ pointerId }) => {
      if (drag?.id === pointerId) drag = null;
    });
  }

  return {
    get active() { return active; },
    reorient() { look.setFromQuaternion(camera.quaternion); },
    start() {
      active = true;
      look.setFromQuaternion(camera.quaternion);
    },
    stop() {
      active = false;
      clearInput();
    },
  };
}
