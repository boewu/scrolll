import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { loadFont } from "./chineseText.js";
import { PoemScroll } from "./scroll.js";
import { initControls } from "./controls.js";
import {
  hideLoadingUI,
  initLoadingUI,
  setError,
  setProgress,
  setStage,
} from "./loadingStats.js";

const canvas = document.getElementById("canvas");

function resizeRenderer() {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (width === 0 || height === 0) {
    return;
  }

  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderer.setSize(width, height, false);
}

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000);

const camera = new THREE.PerspectiveCamera(
  45,
  window.innerWidth / window.innerHeight,
  0.01,
  500,
);
camera.position.set(0, 0, 6);

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.95;
resizeRenderer();

const ambientLight = new THREE.AmbientLight(0xffffff, 0.12);
scene.add(ambientLight);

const keyLight = new THREE.DirectionalLight(0xfff0d4, 1.35);
keyLight.position.set(2.5, 4, 5);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(2048, 2048);
keyLight.shadow.camera.near = 0.5;
keyLight.shadow.camera.far = 24;
keyLight.shadow.camera.left = -4;
keyLight.shadow.camera.right = 4;
keyLight.shadow.camera.top = 18;
keyLight.shadow.camera.bottom = -18;
keyLight.shadow.bias = -0.0008;
keyLight.shadow.normalBias = 0.05;
scene.add(keyLight);

const fillLight = new THREE.DirectionalLight(0x8899bb, 0.35);
fillLight.position.set(-4, 2, 3);
scene.add(fillLight);

const rimLight = new THREE.DirectionalLight(0xffe8c8, 0.25);
rimLight.position.set(0, -2, -4);
scene.add(rimLight);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.enablePan = false;
controls.enableZoom = true;
controls.zoomSpeed = 1.2;
controls.minDistance = 2;
controls.maxDistance = 40;
controls.target.set(0, 0, 0);

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const clock = new THREE.Clock();
const dragPlane = new THREE.Plane(new THREE.Vector3(1, 0, 0), 0);
const dragIntersect = new THREE.Vector3();

let poemScroll;
let dragState = null;

function setPointerFromEvent(event) {
  const rect = canvas.getBoundingClientRect();
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
}

function animate() {
  const delta = clock.getDelta();

  if (poemScroll) {
    poemScroll.update(delta);
  }

  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(animate);
}

async function init() {
  initLoadingUI();
  console.info("WebGL renderer initialized");
  animate();

  try {
    const font = await loadFont((stage, details) => setStage(stage, details));

    setStage("geometry");
    poemScroll = await PoemScroll.create(font, scene, (current, total, char) => {
      setProgress(current, total, char);
    });

    const slowest = poemScroll.geometryTimings
      .slice()
      .sort((a, b) => b.ms - a.ms)
      .slice(0, 3)
      .map(({ char, ms }) => `${char} ${ms}ms`)
      .join(", ");

    setStage("scene", {
      chars: poemScroll.characters.length,
      slowest,
    });

    console.info("Slowest glyphs:", slowest);
    initControls(poemScroll);
    hideLoadingUI();
  } catch (error) {
    console.error("[boewu] load failed:", error.message);
    setError(error);
    setStage("error");
  }
}

function onResize() {
  resizeRenderer();
}

function onPointerDown(event) {
  if (!poemScroll) {
    return;
  }

  setPointerFromEvent(event);
  raycaster.setFromCamera(pointer, camera);

  const handleHits = raycaster.intersectObjects(poemScroll.getCurveHandles(), false);
  if (handleHits.length > 0) {
    const { pointIndex: index, isCurveEndpoint } = handleHits[0].object.userData;
    raycaster.ray.intersectPlane(dragPlane, dragIntersect);
    dragState = {
      index,
      isEndpoint: isCurveEndpoint,
      startHitY: dragIntersect.y,
      startHitZ: dragIntersect.z,
      startAnchorY: poemScroll.getCurvePointY(index),
      startAnchorZ: poemScroll.getCurvePointZ(index),
    };
    controls.enabled = false;
    canvas.setPointerCapture(event.pointerId);
    canvas.style.cursor = "grabbing";
    return;
  }
}

function onPointerMove(event) {
  if (!poemScroll) {
    return;
  }

  setPointerFromEvent(event);
  raycaster.setFromCamera(pointer, camera);

  if (dragState) {
    if (raycaster.ray.intersectPlane(dragPlane, dragIntersect)) {
      const deltaY = dragIntersect.y - dragState.startHitY;
      const deltaZ = dragIntersect.z - dragState.startHitZ;
      const y = dragState.isEndpoint ? dragState.startAnchorY + deltaY : dragState.startAnchorY;
      poemScroll.moveCurvePoint(dragState.index, y, dragState.startAnchorZ + deltaZ);
    }
    return;
  }

  const handleHits = raycaster.intersectObjects(poemScroll.getCurveHandles(), false);
  if (handleHits.length > 0) {
    canvas.style.cursor = handleHits[0].object.userData.isCurveEndpoint ? "grab" : "ns-resize";
    return;
  }

  canvas.style.cursor = "default";

  const hits = raycaster.intersectObjects(poemScroll.getInteractiveMeshes(), false);
  poemScroll.setHovered(hits.length > 0 ? hits[0].object : null);
}

function onPointerUp(event) {
  if (dragState) {
    dragState = null;
    controls.enabled = true;
    canvas.releasePointerCapture(event.pointerId);
    canvas.style.cursor = "default";
  }
}

window.addEventListener("resize", onResize);
window.addEventListener("pointerdown", onPointerDown);
window.addEventListener("pointermove", onPointerMove);
window.addEventListener("pointerup", onPointerUp);
window.addEventListener("pointercancel", onPointerUp);

init();
