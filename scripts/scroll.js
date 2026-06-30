import * as THREE from "three";
import { buildCharGeometry, createCharMesh, preloadGeometries, prepareDeformableMesh } from "./chineseText.js";
import { ScrollCurveEditor } from "./scrollCurve.js";

const POEM = [
  "去年今日此门中",
  "人面桃花相映红",
  "人面不知何处去",
  "桃花依旧笑春风",
];

const SCROLL_WIDTH = 2.8;
const FONT_SIZE = 0.34;
const EM_SCALE = 1.05;
const COLUMN_GAP = 0.48;
const FLOW_SPEED = 0.12;
const SEGMENT_PADDING = 0.2;
const MAX_VIEW_HEIGHT = 36;

export class PoemScroll {
  constructor(font, scene) {
    this.font = font;
    this.scene = scene;
    this.flowSpeed = FLOW_SPEED;
    this.extrusionDepth = 0;
    this.hoveredMesh = null;
    this.loopOffset = 0;
    this.emSize = FONT_SIZE * EM_SCALE;
    this.curveEditor = null;

    this.material = new THREE.MeshStandardMaterial({
      color: 0xd4c4a8,
      roughness: 0.58,
      metalness: 0.04,
      side: THREE.FrontSide,
    });

    this.hoverMaterial = new THREE.MeshStandardMaterial({
      color: 0xf5ead8,
      roughness: 0.42,
      metalness: 0.06,
      emissive: 0x3a2e1c,
      emissiveIntensity: 0.2,
      side: THREE.FrontSide,
    });

    this.scroll = new THREE.Group();
    this.papyrus = this.createPapyrus();
    this.scrollTrack = new THREE.Group();
    this.characters = [];

    this.scroll.add(this.papyrus);
    this.scroll.add(this.scrollTrack);
    scene.add(this.scroll);
  }

  static async create(font, scene, onProgress) {
    console.info("Creating poem scroll");
    const instance = new PoemScroll(font, scene);
    const allChars = POEM.join("");
    console.info(`Preloading ${[...new Set(allChars)].length} unique characters`);
    const geometryTimings = await preloadGeometries(
      font,
      allChars,
      FONT_SIZE,
      instance.extrusionDepth,
      onProgress,
    );
    instance.buildInfiniteTrack();
    instance.geometryTimings = geometryTimings;
    console.info(`Scroll ready: ${instance.characters.length} character meshes (${instance.loopCopies} loops)`);
    return instance;
  }

  createPapyrus() {
    const maxLineLength = Math.max(...POEM.map((line) => line.length));
    const columnHeight = maxLineLength * this.emSize * 1.35;
    const geometry = new THREE.PlaneGeometry(SCROLL_WIDTH, columnHeight + SEGMENT_PADDING * 2);
    const material = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = "papyrus";
    return mesh;
  }

  syncExtrusionMaterialSettings() {
    const extruded = this.extrusionDepth > 0;

    for (const material of [this.material, this.hoverMaterial]) {
      material.polygonOffset = extruded;
      material.polygonOffsetFactor = extruded ? 1 : 0;
      material.polygonOffsetUnits = extruded ? 1 : 0;
      material.flatShading = extruded;
      material.needsUpdate = true;
    }

    for (const mesh of this.characters ?? []) {
      mesh.castShadow = extruded;
      mesh.receiveShadow = false;
    }
  }

  buildSegment() {
    const segment = new THREE.Group();
    const maxLineLength = Math.max(...POEM.map((line) => line.length));
    this.columnHeight = maxLineLength * this.emSize * 1.35;
    const slotHeight = this.columnHeight / maxLineLength;
    const rowGroups = [];

    for (let charIndex = 0; charIndex < maxLineLength; charIndex += 1) {
      const baseY = this.columnHeight / 2 - (charIndex + 0.5) * slotHeight;
      const rowGroup = new THREE.Group();
      rowGroup.userData.isRowGroup = true;
      rowGroup.userData.baseY = baseY;
      rowGroup.userData.charIndex = charIndex;
      rowGroup.position.y = baseY;
      rowGroups.push(rowGroup);
      segment.add(rowGroup);
    }

    POEM.forEach((line, columnIndex) => {
      const columnX = (POEM.length - 1 - columnIndex) * COLUMN_GAP - COLUMN_GAP * 0.5;
      const chars = [...line];

      chars.forEach((char, charIndex) => {
        const mesh = createCharMesh(
          this.font,
          char,
          FONT_SIZE,
          this.material,
          this.extrusionDepth,
        );
        if (!mesh) {
          return;
        }

        mesh.userData.columnX = columnX;
        mesh.userData.baseY = rowGroups[charIndex].userData.baseY;
        mesh.userData.charIndex = charIndex;
        mesh.position.x = columnX;
        mesh.castShadow = this.extrusionDepth > 0;
        mesh.receiveShadow = false;

        rowGroups[charIndex].add(mesh);
      });
    });

    segment.userData.rowGroups = rowGroups;
    return segment;
  }

  collectRowGroups(segment) {
    return segment.children.filter((child) => child.userData.isRowGroup);
  }

  buildInfiniteTrack() {
    const template = this.buildSegment();
    this.loopHeight = this.columnHeight;
    this.loopCopies = Math.max(13, Math.ceil(MAX_VIEW_HEIGHT / this.loopHeight) + 3);

    const centerIndex = Math.floor(this.loopCopies / 2);

    for (let copy = 0; copy < this.loopCopies; copy += 1) {
      const segment = template.clone(true);
      segment.position.y = (copy - centerIndex + 1) * this.loopHeight;
      this.scrollTrack.add(segment);

      segment.traverse((object) => {
        if (object.isMesh && object.userData.char) {
          prepareDeformableMesh(object);
          this.characters.push(object);
        }
      });
    }

    this.curveEditor = new ScrollCurveEditor(this.columnHeight, () => this.applyCurve());
    this.scroll.add(this.curveEditor.group);
    this.syncExtrusionMaterialSettings();
    this.applyCurve();
  }

  deformCharacterMesh(mesh, segmentY) {
    const geometry = mesh.geometry;
    const rest = geometry.userData.restPositions;
    if (!rest) {
      return;
    }

    const positions = geometry.attributes.position.array;
    const baseY = mesh.userData.baseY;

    for (let i = 0; i < rest.length; i += 3) {
      const localX = rest[i];
      const localY = rest[i + 1];
      const localZ = rest[i + 2];
      const scrollLocalY = segmentY + baseY + localY;
      const surfaceZ = this.curveEditor.getDepthAtScrollY(scrollLocalY);

      positions[i] = localX;
      positions[i + 1] = localY;
      positions[i + 2] = surfaceZ + localZ;
    }

    geometry.attributes.position.needsUpdate = true;
    geometry.computeVertexNormals();
  }

  applyCurve() {
    if (!this.curveEditor) {
      return;
    }

    for (const segment of this.scrollTrack.children) {
      const rowGroups = this.collectRowGroups(segment);
      const segmentY = this.scrollTrack.position.y + segment.position.y;

      for (const rowGroup of rowGroups) {
        const { baseY } = rowGroup.userData;
        rowGroup.position.set(0, baseY, 0);
        rowGroup.rotation.set(0, 0, 0);

        for (const mesh of rowGroup.children) {
          mesh.position.set(mesh.userData.columnX, 0, 0);
          mesh.rotation.set(0, 0, 0);
          this.deformCharacterMesh(mesh, segmentY);
        }
      }
    }
  }

  moveCurvePoint(index, y, z) {
    if (!this.curveEditor) {
      return;
    }

    this.curveEditor.movePoint(index, y, z);
  }

  getCurvePointY(index) {
    return this.curveEditor?.getPointY(index) ?? 0;
  }

  getCurvePointZ(index) {
    return this.curveEditor?.getPointZ(index) ?? 0;
  }

  isCurveEndpoint(index) {
    return this.curveEditor?.isEndpoint(index) ?? false;
  }

  getCurveHandles() {
    return this.curveEditor?.getHandleMeshes() ?? [];
  }

  setCurvePointsVisible(visible) {
    this.curveEditor?.setPointsVisible(visible);
  }

  update(delta) {
    this.loopOffset += this.flowSpeed * delta;

    while (this.loopOffset >= this.loopHeight) {
      this.loopOffset -= this.loopHeight;
    }

    this.scrollTrack.position.y = -this.loopOffset;
    this.applyCurve();
  }

  setFlowSpeed(speed) {
    this.flowSpeed = THREE.MathUtils.clamp(speed, 0, 8);
  }

  setExtrusionDepth(depth) {
    this.extrusionDepth = THREE.MathUtils.clamp(depth, 0, 0.2);

    for (const mesh of this.characters) {
      const geometry = buildCharGeometry(
        this.font,
        mesh.userData.char,
        FONT_SIZE,
        this.extrusionDepth,
      );
      if (!geometry) {
        continue;
      }

      mesh.geometry = geometry;
      prepareDeformableMesh(mesh);
    }

    this.syncExtrusionMaterialSettings();
    this.applyCurve();
  }

  setHovered(mesh) {
    if (this.hoveredMesh === mesh) {
      return;
    }

    if (this.hoveredMesh) {
      this.hoveredMesh.material = this.material;
    }

    this.hoveredMesh = mesh;

    if (mesh) {
      mesh.material = this.hoverMaterial;
    }
  }

  getInteractiveMeshes() {
    return this.characters;
  }
}
