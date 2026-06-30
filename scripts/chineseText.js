import * as THREE from "three";
import { ShapePath } from "three";
import { parse as parseFont } from "opentype.js";

const FONT_URL = "/assets/fonts/poem-subset.woff";
const GEOMETRY_CACHE_VERSION = 2;

const geometryCache = new Map();
let fontPromise;

export async function loadFont(onStage) {
  if (!fontPromise) {
    fontPromise = loadLocalFont(onStage);
  }
  return fontPromise;
}

async function loadLocalFont(onStage) {
  onStage?.("font-fetch");
  console.info(`Fetching font: ${FONT_URL}`);

  const response = await fetch(FONT_URL);
  if (!response.ok) {
    throw new Error(`Font fetch failed: ${response.status} ${response.statusText}`);
  }

  const buffer = await response.arrayBuffer();
  console.info(`Font downloaded: ${buffer.byteLength} bytes`);
  onStage?.("font-parse", { bytes: buffer.byteLength });

  try {
    const font = parseFont(buffer);
    console.info(`Font parsed: ${font.numGlyphs} glyphs available`);
    return font;
  } catch (error) {
    throw new Error(`Font parse failed: ${error.message}`);
  }
}

function pathToShapes(path) {
  const shapePath = new ShapePath();

  for (const cmd of path.commands) {
    if (cmd.type === "M") {
      shapePath.moveTo(cmd.x, -cmd.y);
    } else if (cmd.type === "L") {
      shapePath.lineTo(cmd.x, -cmd.y);
    } else if (cmd.type === "C") {
      shapePath.bezierCurveTo(cmd.x1, -cmd.y1, cmd.x2, -cmd.y2, cmd.x, -cmd.y);
    } else if (cmd.type === "Q") {
      shapePath.quadraticCurveTo(cmd.x1, -cmd.y1, cmd.x, -cmd.y);
    } else if (cmd.type === "Z") {
      shapePath.currentPath?.closePath();
    }
  }

  return shapePath.toShapes();
}

export function charToShapes(font, char, fontSize) {
  const path = font.getPath(char, 0, 0, fontSize);
  return pathToShapes(path);
}

function getGlyphMetrics(font, char, fontSize) {
  const glyph = font.charToGlyph(char);
  const scale = fontSize / font.unitsPerEm;
  const advanceWidth = glyph.advanceWidth * scale;
  const emHeight = fontSize;

  return { advanceWidth, emHeight };
}

function centerGeometryInEmBox(geometry, advanceWidth, emHeight) {
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox;
  const glyphWidth = max.x - min.x;
  const glyphHeight = max.y - min.y;
  const dx = (advanceWidth - glyphWidth) * 0.5 - min.x;
  const dy = (emHeight - glyphHeight) * 0.5 - min.y;
  geometry.translate(dx, dy, 0);
  geometry.computeBoundingBox();
}

function lerpVertex(a, b, t) {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

function subdivideTriangle(a, b, c, maxYSpan) {
  const splitEdge = (p, q, r) => {
    const dy = Math.abs(p[1] - q[1]);
    if (dy <= maxYSpan) {
      return null;
    }

    const m = lerpVertex(p, q, 0.5);
    return [...p, ...m, ...r, ...m, ...q, ...r];
  };

  return (
    splitEdge(a, b, c) ??
    splitEdge(b, c, a) ??
    splitEdge(a, c, b) ?? [...a, ...b, ...c]
  );
}

function readTriangle(positions, a, b, c) {
  return [
    [positions[a * 3], positions[a * 3 + 1], positions[a * 3 + 2]],
    [positions[b * 3], positions[b * 3 + 1], positions[b * 3 + 2]],
    [positions[c * 3], positions[c * 3 + 1], positions[c * 3 + 2]],
  ];
}

/** Add vertices so glyph strokes can bend smoothly with the scroll curve. */
function subdivideForCurveBend(geometry, maxYSpan = 0.04) {
  const posAttr = geometry.getAttribute("position");
  const source = geometry.index ? geometry.index.array : null;
  let flat = [];

  if (source) {
    for (let i = 0; i < source.length; i += 3) {
      const [a, b, c] = readTriangle(posAttr.array, source[i], source[i + 1], source[i + 2]);
      flat.push(...subdivideTriangle(a, b, c, maxYSpan));
    }
  } else {
    for (let i = 0; i < posAttr.count; i += 3) {
      const [a, b, c] = readTriangle(posAttr.array, i, i + 1, i + 2);
      flat.push(...subdivideTriangle(a, b, c, maxYSpan));
    }
  }

  for (let pass = 0; pass < 5; pass += 1) {
    const next = [];
    let changed = false;

    for (let i = 0; i < flat.length; i += 9) {
      const a = [flat[i], flat[i + 1], flat[i + 2]];
      const b = [flat[i + 3], flat[i + 4], flat[i + 5]];
      const c = [flat[i + 6], flat[i + 7], flat[i + 8]];
      const split = subdivideTriangle(a, b, c, maxYSpan);
      if (split.length > 9) {
        changed = true;
      }
      next.push(...split);
    }

    flat = next;
    if (!changed) {
      break;
    }
  }

  const bent = new THREE.BufferGeometry();
  bent.setAttribute("position", new THREE.Float32BufferAttribute(flat, 3));
  bent.computeVertexNormals();
  return bent;
}

export function buildCharGeometry(font, char, fontSize, depth = 0) {
  const key = `${GEOMETRY_CACHE_VERSION}@${char}@${fontSize}@${depth.toFixed(4)}`;
  if (geometryCache.has(key)) {
    return geometryCache.get(key);
  }

  const shapes = charToShapes(font, char, fontSize);
  if (shapes.length === 0) {
    return null;
  }

  const { advanceWidth, emHeight } = getGlyphMetrics(font, char, fontSize);

  const geometry =
    depth > 0
      ? new THREE.ExtrudeGeometry(shapes, {
          depth,
          bevelEnabled: false,
          curveSegments: 12,
        })
      : new THREE.ShapeGeometry(shapes, 12);

  centerGeometryInEmBox(geometry, advanceWidth, emHeight);

  // Subdividing extruded 3D geometry creates overlapping coplanar triangles (z-fighting).
  if (depth > 0) {
    geometryCache.set(key, geometry);
    return geometry;
  }

  const bendable = subdivideForCurveBend(geometry);
  geometry.dispose();
  geometryCache.set(key, bendable);
  return bendable;
}

/** Clone mesh geometry and store rest positions for per-vertex curve bending. */
export function prepareDeformableMesh(mesh) {
  const geometry = mesh.geometry.clone();
  geometry.userData.restPositions = new Float32Array(geometry.attributes.position.array);
  mesh.geometry = geometry;
  return mesh;
}

export function createCharMesh(font, char, fontSize, material, depth = 0) {
  const geometry = buildCharGeometry(font, char, fontSize, depth);
  if (!geometry) {
    return null;
  }

  const { advanceWidth, emHeight } = getGlyphMetrics(font, char, fontSize);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.userData.char = char;
  mesh.userData.advanceWidth = advanceWidth;
  mesh.userData.emHeight = emHeight;

  return mesh;
}

export async function preloadGeometries(font, chars, fontSize, depth = 0, onProgress) {
  const unique = [...new Set(chars)];
  const timings = [];

  for (let index = 0; index < unique.length; index += 1) {
    const char = unique[index];
    const started = performance.now();
    buildCharGeometry(font, char, fontSize, depth);
    const ms = Math.round(performance.now() - started);
    timings.push({ char, ms });
    console.log(`Built geometry for "${char}" in ${ms}ms`);
    onProgress?.(index + 1, unique.length, char);
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }

  return timings;
}
