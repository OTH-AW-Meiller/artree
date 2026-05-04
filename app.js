import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const REL_CONFIG = {
  "parent-child": { color: 0x66c2ff, spring: 0.013, rest: 18 },
  spouse: { color: 0xff8ad4, spring: 0.02, rest: 11 },
  sibling: { color: 0xffd166, spring: 0.014, rest: 15 },
  alliance: { color: 0x8ce99a, spring: 0.009, rest: 24 }
};

const HOUSE_COLORS = {
  Falkenwald: 0x66a6ff,
  Nordhain: 0x7ee081,
  Silbersee: 0xffbf69,
  Rosenmark: 0xff7a90,
  Dornburg: 0xcba6f7,
  Goldenau: 0xf9e26b
};

const tooltip = document.querySelector("#tooltip");
const reheatButton = document.querySelector("#reheatButton");
const NODE_RADIUS = 1.4;
const EDGE_ARROW_LENGTH = 1.5;
const EDGE_ARROW_RADIUS = 0.42;
const UP_VECTOR = new THREE.Vector3(0, 1, 0);

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x0f1920, 0.015);

const camera = new THREE.PerspectiveCamera(
  58,
  window.innerWidth / window.innerHeight,
  0.1,
  1000
);
camera.position.set(0, 0, 82);

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
renderer.setSize(window.innerWidth, window.innerHeight);
document.body.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.minDistance = 20;
controls.maxDistance = 220;

scene.add(new THREE.AmbientLight(0xffffff, 0.65));
const keyLight = new THREE.DirectionalLight(0xffffff, 0.95);
keyLight.position.set(24, 28, 28);
scene.add(keyLight);

const nodeGroup = new THREE.Group();
const edgeGroup = new THREE.Group();
scene.add(edgeGroup);
scene.add(nodeGroup);

const raycaster = new THREE.Raycaster();
const mouse = new THREE.Vector2(-10, -10);
let hoveredNode = null;
let activeDragNode = null;
const dragPlane = new THREE.Plane();
const dragOffset = new THREE.Vector3();

const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const tmpDir = new THREE.Vector3();
const tmpPlaneNormal = new THREE.Vector3();
const tmpHitPoint = new THREE.Vector3();

const SOLVER_STEPS_PER_FRAME = 2;
const SIMULATION_SPEED = 1.7;
const CENTER_STRENGTH = 0.014;
const CHARGE_STRENGTH = 105;
const LINK_STRENGTH_MULTIPLIER = 18;
const VELOCITY_DAMPING = 0.86;
const MAX_SPEED = 2.6;
const COOLING = 0.992;
const MIN_COOLING = 0.04;

let graph = null;
let edgesRuntime = [];
let nodesRuntime = [];
let temperature = 0;

function randomPos() {
  const spread = 30;
  return new THREE.Vector3(
    (Math.random() - 0.5) * spread,
    (Math.random() - 0.5) * spread,
    (Math.random() - 0.5) * spread
  );
}

function clearGraph() {
  for (const child of nodeGroup.children) {
    child.geometry?.dispose();
    child.material?.dispose();
  }
  for (const child of edgeGroup.children) {
    child.geometry?.dispose();
    child.material?.dispose();
  }
  nodeGroup.clear();
  edgeGroup.clear();
  nodesRuntime = [];
  edgesRuntime = [];
}

function buildGraph(data) {
  clearGraph();

  const nodeGeometry = new THREE.SphereGeometry(NODE_RADIUS, 22, 22);
  const arrowGeometry = new THREE.ConeGeometry(EDGE_ARROW_RADIUS, EDGE_ARROW_LENGTH, 10);

  nodesRuntime = data.nodes.map((node) => {
    const mesh = new THREE.Mesh(
      nodeGeometry,
      new THREE.MeshStandardMaterial({
        color: HOUSE_COLORS[node.house] ?? 0xdfe8f2,
        roughness: 0.35,
        metalness: 0.2
      })
    );
    mesh.position.copy(randomPos());
    const runtimeNode = {
      ...node,
      mesh,
      pos: mesh.position,
      vel: new THREE.Vector3(),
      force: new THREE.Vector3(),
      degree: 0
    };

    mesh.userData = {
      ...node,
      runtimeNode
    };
    nodeGroup.add(mesh);

    return runtimeNode;
  });

  const idToNode = new Map(nodesRuntime.map((n) => [n.id, n]));

  edgesRuntime = data.links
    .map((link) => {
      const source = idToNode.get(link.source);
      const target = idToNode.get(link.target);
      if (!source || !target) {
        return null;
      }

      source.degree += 1;
      target.degree += 1;

      const conf = REL_CONFIG[link.relationship] ?? REL_CONFIG.alliance;
      const points = [source.pos.clone(), target.pos.clone()];
      const geometry = new THREE.BufferGeometry().setFromPoints(points);
      const material = new THREE.LineBasicMaterial({
        color: conf.color,
        transparent: true,
        opacity: 0.76
      });
      const line = new THREE.Line(geometry, material);
      const arrowHead = new THREE.Mesh(
        arrowGeometry,
        new THREE.MeshStandardMaterial({
          color: conf.color,
          roughness: 0.25,
          metalness: 0.1,
          emissive: 0x0b1114,
          emissiveIntensity: 0.15
        })
      );
      edgeGroup.add(line);
      edgeGroup.add(arrowHead);

      return {
        ...link,
        source,
        target,
        line,
        arrowHead,
        spring: conf.spring,
        rest: conf.rest
      };
    })
    .filter(Boolean);

  for (const n of nodesRuntime) {
    const boost = 0.85 + Math.min(n.degree, 8) * 0.06;
    n.mesh.scale.setScalar(boost);
  }

  temperature = 1;
}

function applyForces(dt) {
  const activeRuntimeNode = activeDragNode?.userData.runtimeNode ?? null;

  for (const n of nodesRuntime) {
    n.force.set(0, 0, 0);
    if (n !== activeRuntimeNode) {
      n.force.addScaledVector(n.pos, -CENTER_STRENGTH);
    }
  }

  for (let i = 0; i < nodesRuntime.length; i += 1) {
    const a = nodesRuntime[i];
    for (let j = i + 1; j < nodesRuntime.length; j += 1) {
      const b = nodesRuntime[j];
      tmpA.subVectors(a.pos, b.pos);
      const distSq = Math.max(2.2, tmpA.lengthSq());
      const dist = Math.sqrt(distSq);
      const rep = (CHARGE_STRENGTH * temperature) / distSq;
      tmpA.multiplyScalar(1 / dist).multiplyScalar(rep);

      if (a !== activeRuntimeNode) {
        a.force.add(tmpA);
      }
      if (b !== activeRuntimeNode) {
        b.force.sub(tmpA);
      }
    }
  }

  for (const e of edgesRuntime) {
    tmpA.subVectors(e.target.pos, e.source.pos);
    const dist = Math.max(0.0001, tmpA.length());
    const stretch = dist - e.rest;
    const force = e.spring * LINK_STRENGTH_MULTIPLIER * stretch;
    tmpA.multiplyScalar(1 / dist).multiplyScalar(force);

    if (e.source !== activeRuntimeNode) {
      e.source.force.add(tmpA);
    }
    if (e.target !== activeRuntimeNode) {
      e.target.force.sub(tmpA);
    }
  }

  for (const n of nodesRuntime) {
    if (n === activeRuntimeNode) {
      n.vel.set(0, 0, 0);
      continue;
    }

    n.vel.addScaledVector(n.force, dt);
    n.vel.multiplyScalar(VELOCITY_DAMPING);

    const maxVelocity = MAX_SPEED * Math.max(MIN_COOLING, temperature);
    if (n.vel.lengthSq() > maxVelocity * maxVelocity) {
      n.vel.setLength(maxVelocity);
    }

    n.pos.addScaledVector(n.vel, dt * 26);
  }

  for (const e of edgesRuntime) {
    const pos = e.line.geometry.attributes.position;
    tmpDir.subVectors(e.target.pos, e.source.pos);
    const dist = Math.max(0.0001, tmpDir.length());
    tmpDir.multiplyScalar(1 / dist);

    const sourceMargin = NODE_RADIUS * e.source.mesh.scale.x + 0.18;
    const targetMargin = NODE_RADIUS * e.target.mesh.scale.x + EDGE_ARROW_LENGTH * 0.65;
    const edgeLength = Math.max(0.12, dist - sourceMargin - targetMargin);

    tmpA.copy(e.source.pos).addScaledVector(tmpDir, sourceMargin);
    tmpB.copy(tmpA).addScaledVector(tmpDir, edgeLength);

    pos.setXYZ(0, tmpA.x, tmpA.y, tmpA.z);
    pos.setXYZ(1, tmpB.x, tmpB.y, tmpB.z);
    pos.needsUpdate = true;

    e.arrowHead.position.copy(tmpB).addScaledVector(tmpDir, EDGE_ARROW_LENGTH * 0.5);
    e.arrowHead.quaternion.setFromUnitVectors(UP_VECTOR, tmpDir);
  }

  temperature = Math.max(MIN_COOLING, temperature * COOLING);
}

function updateHover(clientX, clientY) {
  mouse.x = (clientX / window.innerWidth) * 2 - 1;
  mouse.y = -(clientY / window.innerHeight) * 2 + 1;
}

function beginNodeDrag(clientX, clientY, shiftKey) {
  if (!shiftKey) {
    return false;
  }

  updateHover(clientX, clientY);
  raycaster.setFromCamera(mouse, camera);
  const hits = raycaster.intersectObjects(nodeGroup.children, false);
  if (hits.length === 0) {
    return false;
  }

  activeDragNode = hits[0].object;
  camera.getWorldDirection(tmpPlaneNormal);
  dragPlane.setFromNormalAndCoplanarPoint(tmpPlaneNormal, activeDragNode.position);

  if (raycaster.ray.intersectPlane(dragPlane, tmpHitPoint)) {
    dragOffset.subVectors(activeDragNode.position, tmpHitPoint);
  } else {
    dragOffset.set(0, 0, 0);
  }

  controls.enabled = false;
  temperature = Math.max(temperature, 0.75);
  return true;
}

function dragNodeInScreenPlane(clientX, clientY) {
  if (!activeDragNode) {
    return;
  }

  updateHover(clientX, clientY);
  raycaster.setFromCamera(mouse, camera);
  if (raycaster.ray.intersectPlane(dragPlane, tmpHitPoint)) {
    activeDragNode.position.copy(tmpHitPoint).add(dragOffset);
    activeDragNode.userData.runtimeNode?.vel.set(0, 0, 0);
    temperature = Math.max(temperature, 0.7);
  }
}

function endNodeDrag() {
  if (!activeDragNode) {
    return;
  }
  activeDragNode = null;
  controls.enabled = true;
}

function renderTooltip(node, clientX, clientY) {
  if (!node) {
    tooltip.classList.remove("show");
    return;
  }

  tooltip.innerHTML = `<strong>${node.name}</strong><br>${node.title}<br>Haus ${node.house}`;
  tooltip.style.left = `${clientX}px`;
  tooltip.style.top = `${clientY}px`;
  tooltip.classList.add("show");
}

function animate() {
  requestAnimationFrame(animate);

  const simDt = (1 / 60) * SIMULATION_SPEED;
  for (let i = 0; i < SOLVER_STEPS_PER_FRAME; i += 1) {
    applyForces(simDt);
  }

  if (activeDragNode) {
    activeDragNode.userData.runtimeNode?.vel.set(0, 0, 0);
  }

  let hits = [];
  if (!activeDragNode) {
    raycaster.setFromCamera(mouse, camera);
    hits = raycaster.intersectObjects(nodeGroup.children, false);
  }

  if (hits.length > 0) {
    const hitNode = hits[0].object;
    if (hoveredNode !== hitNode) {
      if (hoveredNode) {
        hoveredNode.material.emissive.setHex(0x000000);
      }
      hoveredNode = hitNode;
      hoveredNode.material.emissive.setHex(0x264e6d);
    }
    renderTooltip(hoveredNode.userData, window.__lastPointerX ?? 0, window.__lastPointerY ?? 0);
  } else {
    if (hoveredNode) {
      hoveredNode.material.emissive.setHex(0x000000);
      hoveredNode = null;
    }
    renderTooltip(null, 0, 0);
  }

  controls.update();
  renderer.render(scene, camera);
}

window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

window.addEventListener("pointermove", (event) => {
  window.__lastPointerX = event.clientX;
  window.__lastPointerY = event.clientY;

  if (activeDragNode) {
    dragNodeInScreenPlane(event.clientX, event.clientY);
  }

  updateHover(event.clientX, event.clientY);

  if (tooltip.classList.contains("show")) {
    tooltip.style.left = `${event.clientX}px`;
    tooltip.style.top = `${event.clientY}px`;
  }
});

window.addEventListener("pointerdown", (event) => {
  if (beginNodeDrag(event.clientX, event.clientY, event.shiftKey)) {
    event.preventDefault();
  }
});

window.addEventListener("pointerup", () => {
  endNodeDrag();
});

window.addEventListener("pointercancel", () => {
  endNodeDrag();
});

window.addEventListener("blur", () => {
  endNodeDrag();
});

reheatButton.addEventListener("click", () => {
  temperature = 1;
  for (const n of nodesRuntime) {
    n.vel.add(randomPos().multiplyScalar(0.03));
  }
});

async function init() {
  const res = await fetch("./data/nobility-graph.json");
  graph = await res.json();
  buildGraph(graph);
  animate();
}

init().catch((error) => {
  console.error("Graph konnte nicht geladen werden", error);
});
