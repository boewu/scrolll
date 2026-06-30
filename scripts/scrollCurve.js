import * as THREE from "three";

const DOT_RADIUS = 0.055;
const HIT_RADIUS = 0.38;
const CURVE_SEGMENTS = 192;
const MAX_DEPTH = 1.2;
const CURVE_SPAN_FACTOR = 2.5;
const ANCHOR_COUNT = 11;

function buildAnchorYs(curveSpan, count) {
  const half = curveSpan * 0.5;
  const ys = [];

  for (let i = 0; i < count; i += 1) {
    ys.push(half - (i / (count - 1)) * curveSpan);
  }

  return ys;
}

function catmullRom1D(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;

  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

export class ScrollCurveEditor {
  constructor(columnHeight, onChange) {
    this.columnHeight = columnHeight;
    this.curveSpan = columnHeight * CURVE_SPAN_FACTOR;
    this.yMin = -this.curveSpan * 0.85;
    this.yMax = this.curveSpan * 0.85;
    this.onChange = onChange;
    this.group = new THREE.Group();
    this.group.name = "curve-editor";

    this.anchorYs = buildAnchorYs(this.curveSpan, ANCHOR_COUNT);
    this.anchorZs = new Array(ANCHOR_COUNT).fill(0);

    this.pointsVisible = true;
    this.controlPolygon = this.createControlPolygon();
    this.curveLine = this.createCurveLine();
    this.handles = this.createHandles();

    this.group.add(this.controlPolygon);
    this.group.add(this.curveLine);
    for (const handle of this.handles) {
      this.group.add(handle.sprite);
      this.group.add(handle.hitTarget);
    }

    this.updateVisuals();
  }

  createControlPolygon() {
    const material = new THREE.LineBasicMaterial({
      color: 0x4488cc,
      transparent: true,
      opacity: 0.35,
    });
    return new THREE.Line(new THREE.BufferGeometry(), material);
  }

  createCurveLine() {
    const material = new THREE.LineBasicMaterial({
      color: 0x88ccff,
      transparent: true,
      opacity: 0.8,
    });
    return new THREE.Line(new THREE.BufferGeometry(), material);
  }

  createHandles() {
    return this.anchorYs.map((y, index) => {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          color: 0x66aaff,
          transparent: true,
          opacity: 0.95,
          depthTest: false,
        }),
      );
      sprite.scale.set(DOT_RADIUS * 2.4, DOT_RADIUS * 2.4, 1);
      sprite.renderOrder = 11;

      const hitTarget = new THREE.Mesh(
        new THREE.SphereGeometry(HIT_RADIUS, 12, 12),
        new THREE.MeshBasicMaterial({ visible: false }),
      );

      sprite.userData.isCurveHandle = true;
      sprite.userData.pointIndex = index;
      sprite.userData.isCurveEndpoint = index === 0 || index === this.anchorYs.length - 1;
      hitTarget.userData.isCurveHandle = true;
      hitTarget.userData.pointIndex = index;
      hitTarget.userData.isCurveEndpoint = sprite.userData.isCurveEndpoint;

      return { sprite, hitTarget, index };
    });
  }

  interpolateChannel(u, values) {
    const count = values.length;
    if (count === 0) {
      return 0;
    }
    if (count === 1) {
      return values[0];
    }

    const clampedU = THREE.MathUtils.clamp(u, 0, 1);
    const scaled = clampedU * (count - 1);
    const segment = Math.min(Math.floor(scaled), count - 2);
    const local = scaled - segment;

    const p0 = values[Math.max(0, segment - 1)];
    const p1 = values[segment];
    const p2 = values[segment + 1];
    const p3 = values[Math.min(count - 1, segment + 2)];

    return catmullRom1D(p0, p1, p2, p3, local);
  }

  interpolateZAtY(targetY) {
    const { anchorYs: ys, anchorZs: zs } = this;
    const count = ys.length;

    if (count === 0) {
      return 0;
    }
    if (count === 1) {
      return zs[0];
    }

    if (targetY >= ys[0]) {
      return zs[0];
    }
    if (targetY <= ys[count - 1]) {
      return zs[count - 1];
    }

    for (let i = 0; i < count - 1; i += 1) {
      const y0 = ys[i];
      const y1 = ys[i + 1];
      const inSegment =
        (y0 >= targetY && targetY >= y1) || (y0 <= targetY && targetY <= y1);

      if (!inSegment) {
        continue;
      }

      if (Math.abs(y1 - y0) < 1e-6) {
        return zs[i];
      }

      const local = (targetY - y0) / (y1 - y0);
      const p0 = zs[Math.max(0, i - 1)];
      const p1 = zs[i];
      const p2 = zs[i + 1];
      const p3 = zs[Math.min(count - 1, i + 2)];

      return catmullRom1D(p0, p1, p2, p3, local);
    }

    return zs[count - 1];
  }

  getPointAt(u) {
    return new THREE.Vector3(
      0,
      this.interpolateChannel(u, this.anchorYs),
      this.interpolateChannel(u, this.anchorZs),
    );
  }

  updateVisuals() {
    const polygonPoints = this.anchorYs.map(
      (y, index) => new THREE.Vector3(0, y, this.anchorZs[index]),
    );

    this.controlPolygon.geometry.dispose();
    this.controlPolygon.geometry = new THREE.BufferGeometry().setFromPoints(polygonPoints);

    const curvePoints = [];
    for (let i = 0; i <= CURVE_SEGMENTS; i += 1) {
      curvePoints.push(this.getPointAt(i / CURVE_SEGMENTS));
    }

    this.curveLine.geometry.dispose();
    this.curveLine.geometry = new THREE.BufferGeometry().setFromPoints(curvePoints);

    for (const handle of this.handles) {
      const y = this.anchorYs[handle.index];
      const z = this.anchorZs[handle.index];
      handle.sprite.position.set(0, y, z);
      handle.hitTarget.position.set(0, y, z);
    }

    this.onChange?.();
  }

  movePoint(index, y, z) {
    const last = this.anchorYs.length - 1;
    const isEndpoint = index === 0 || index === last;

    this.anchorZs[index] = THREE.MathUtils.clamp(z, -MAX_DEPTH, MAX_DEPTH);

    if (isEndpoint) {
      this.anchorYs[index] = THREE.MathUtils.clamp(y, this.yMin, this.yMax);

      const minGap = this.columnHeight * 0.15;
      if (this.anchorYs[0] - this.anchorYs[last] < minGap) {
        if (index === 0) {
          this.anchorYs[0] = this.anchorYs[last] + minGap;
        } else {
          this.anchorYs[last] = this.anchorYs[0] - minGap;
        }
      }

      this.redistributeMiddleAnchorYs();
    }

    this.updateVisuals();
  }

  redistributeMiddleAnchorYs() {
    const topY = this.anchorYs[0];
    const bottomY = this.anchorYs[this.anchorYs.length - 1];
    const count = this.anchorYs.length;

    for (let i = 1; i < count - 1; i += 1) {
      const t = i / (count - 1);
      this.anchorYs[i] = topY + (bottomY - topY) * t;
    }
  }

  isEndpoint(index) {
    const last = this.anchorYs.length - 1;
    return index === 0 || index === last;
  }

  getPointY(index) {
    return this.anchorYs[index];
  }

  getPointZ(index) {
    return this.anchorZs[index];
  }

  getDepthAtScrollY(scrollLocalY) {
    return this.interpolateZAtY(scrollLocalY);
  }

  setPointsVisible(visible) {
    this.pointsVisible = visible;
    this.controlPolygon.visible = visible;
    this.curveLine.visible = visible;

    for (const handle of this.handles) {
      handle.sprite.visible = visible;
    }
  }

  getHandleMeshes() {
    if (!this.pointsVisible) {
      return [];
    }

    return this.handles.map((handle) => handle.hitTarget);
  }
}
