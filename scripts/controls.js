export function initControls(poemScroll) {
  const extrusionSlider = document.getElementById("extrusion-slider");
  const extrusionValue = document.getElementById("extrusion-value");
  const speedSlider = document.getElementById("speed-slider");
  const speedValue = document.getElementById("speed-value");
  const toggleBezierPoints = document.getElementById("toggle-bezier-points");
  const controlsPanel = document.getElementById("controls");
  const controlsClose = document.getElementById("controls-close");
  const controlsOpen = document.getElementById("controls-open");

  if (!extrusionSlider || !speedSlider) {
    return;
  }

  const setControlsVisible = (visible) => {
    controlsPanel?.classList.toggle("hidden", !visible);
    controlsOpen?.classList.toggle("hidden", visible);
  };

  controlsClose?.addEventListener("click", () => {
    setControlsVisible(false);
  });

  controlsOpen?.addEventListener("click", () => {
    setControlsVisible(true);
  });

  const updateExtrusion = () => {
    const depth = Number(extrusionSlider.value);
    extrusionValue.textContent = depth.toFixed(3);
    poemScroll.setExtrusionDepth(depth);
  };

  const updateSpeed = () => {
    const speed = Number(speedSlider.value);
    speedValue.textContent = speed.toFixed(2);
    poemScroll.setFlowSpeed(speed);
  };

  extrusionSlider.addEventListener("input", updateExtrusion);
  speedSlider.addEventListener("input", updateSpeed);

  let bezierPointsVisible = true;

  const updateBezierPointsVisibility = () => {
    poemScroll.setCurvePointsVisible(bezierPointsVisible);

    if (toggleBezierPoints) {
      toggleBezierPoints.textContent = bezierPointsVisible
        ? "Hide bezier points"
        : "Show bezier points";
      toggleBezierPoints.setAttribute("aria-pressed", String(bezierPointsVisible));
    }
  };

  toggleBezierPoints?.addEventListener("click", () => {
    bezierPointsVisible = !bezierPointsVisible;
    updateBezierPointsVisibility();
  });

  updateExtrusion();
  updateSpeed();
  updateBezierPointsVisibility();
}
