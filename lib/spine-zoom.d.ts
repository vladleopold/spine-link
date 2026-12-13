export const MIN_SPINE_ZOOM: number;
export const MAX_SPINE_ZOOM: number;
export const SPINE_ZOOM_SLIDER_MAX: number;

export function clampSpineZoom(value: number): number;
export function sliderFromZoom(value: number): number;
export function zoomFromSlider(value: number): number;
