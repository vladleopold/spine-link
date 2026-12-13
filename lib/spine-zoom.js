export const MIN_SPINE_ZOOM = 0.25;
export const MAX_SPINE_ZOOM = 10;
export const SPINE_ZOOM_SLIDER_MAX = 100;

export function clampSpineZoom(value) {
  const zoom = Number(value);
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(MAX_SPINE_ZOOM, Math.max(MIN_SPINE_ZOOM, zoom));
}

export function sliderFromZoom(value) {
  const zoom = clampSpineZoom(value);
  return (Math.log(zoom / MIN_SPINE_ZOOM) / Math.log(MAX_SPINE_ZOOM / MIN_SPINE_ZOOM)) * SPINE_ZOOM_SLIDER_MAX;
}

export function zoomFromSlider(value) {
  const position = Math.min(SPINE_ZOOM_SLIDER_MAX, Math.max(0, Number(value) || 0));
  return MIN_SPINE_ZOOM * Math.pow(MAX_SPINE_ZOOM / MIN_SPINE_ZOOM, position / SPINE_ZOOM_SLIDER_MAX);
}
