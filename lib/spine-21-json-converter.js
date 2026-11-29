const TARGET_SPINE_VERSION = '3.8.99';

const TOP_LEVEL_KEYS = new Set(['skeleton', 'bones', 'slots', 'skins', 'animations']);
const SKELETON_KEYS = new Set(['hash', 'spine', 'width', 'height', 'images', 'fps', 'audio']);
const BONE_KEYS = new Set(['name', 'parent', 'length', 'x', 'y', 'rotation', 'scaleX', 'scaleY', 'flipX', 'flipY', 'inheritScale', 'inheritRotation']);
const SLOT_KEYS = new Set(['name', 'bone', 'attachment', 'color', 'additive', 'blend']);
const REGION_ATTACHMENT_KEYS = new Set(['type', 'name', 'path', 'x', 'y', 'scaleX', 'scaleY', 'rotation', 'width', 'height', 'color', 'uvs', 'triangles', 'vertices', 'hull', 'edges']);
const TIMELINE_KEYS = new Set(['rotate', 'translate', 'scale']);
const KEYFRAME_KEYS = new Set(['time', 'angle', 'x', 'y', 'curve']);

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function reportUnknownKeys(value, allowed, path, losses) {
  if (!isRecord(value)) {
    losses.push({ path, reason: 'expected-object' });
    return;
  }
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) losses.push({ path: path ? path + '.' + key : key, reason: 'unsupported-field' });
  }
}

function copySupportedObject(value, allowed, path, losses) {
  reportUnknownKeys(value, allowed, path, losses);
  const output = {};
  for (const key of Object.keys(value || {})) {
    if (allowed.has(key)) output[key] = structuredClone(value[key]);
  }
  return output;
}

function validateCurve(curve, path, losses) {
  if (curve === undefined || curve === 'stepped') return;
  if (Array.isArray(curve) && curve.length === 4 && curve.every(Number.isFinite)) return;
  losses.push({ path, reason: 'unsupported-curve-encoding' });
}

function validateMeshAttachment(attachment, path, boneCount, losses) {
  const uvs = attachment.uvs;
  const vertices = attachment.vertices;
  const triangles = attachment.triangles;
  if (!Array.isArray(uvs) || uvs.length === 0 || uvs.length % 2 !== 0 || !uvs.every(Number.isFinite)) {
    losses.push({ path: path + '.uvs', reason: 'invalid-mesh-uvs' }); return;
  }
  if (!Array.isArray(vertices) || vertices.length === 0 || !vertices.every(Number.isFinite)) {
    losses.push({ path: path + '.vertices', reason: 'invalid-mesh-vertices' }); return;
  }
  const vertexCount = uvs.length / 2;
  if (!Array.isArray(triangles) || triangles.length === 0 || triangles.length % 3 !== 0 ||
      !triangles.every((index) => Number.isInteger(index) && index >= 0 && index < vertexCount)) {
    losses.push({ path: path + '.triangles', reason: 'invalid-mesh-triangles' });
  }
  if (attachment.hull !== undefined && (!Number.isInteger(attachment.hull) || attachment.hull < 0 || attachment.hull > vertexCount)) {
    losses.push({ path: path + '.hull', reason: 'invalid-mesh-hull' });
  }
  if (attachment.edges !== undefined && (!Array.isArray(attachment.edges) || !attachment.edges.every((index) => Number.isInteger(index) && index >= 0 && index < vertexCount))) {
    losses.push({ path: path + '.edges', reason: 'invalid-mesh-edges' });
  }
  for (const dimension of ['width', 'height']) {
    if (attachment[dimension] !== undefined && !Number.isFinite(attachment[dimension])) losses.push({ path: path + '.' + dimension, reason: 'invalid-mesh-dimension' });
  }
  if (vertices.length === uvs.length) return;
  let cursor = 0; let weightedVertexCount = 0;
  while (cursor < vertices.length) {
    const influenceCount = vertices[cursor++];
    if (!Number.isInteger(influenceCount) || influenceCount < 1 || cursor + influenceCount * 4 > vertices.length) {
      losses.push({ path: path + '.vertices', reason: 'invalid-weighted-vertex-encoding' }); return;
    }
    for (let influence = 0; influence < influenceCount; influence++) {
      const boneIndex = vertices[cursor]; const x = vertices[cursor + 1]; const y = vertices[cursor + 2]; const weight = vertices[cursor + 3];
      if (!Number.isInteger(boneIndex) || boneIndex < 0 || boneIndex >= boneCount) losses.push({ path: path + '.vertices', reason: 'invalid-weighted-bone-index' });
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(weight) || weight < 0) losses.push({ path: path + '.vertices', reason: 'invalid-weighted-influence' });
      cursor += 4;
    }
    weightedVertexCount++;
  }
  if (weightedVertexCount !== vertexCount) losses.push({ path: path + '.vertices', reason: 'weighted-vertex-count-mismatch' });
}
function convertAnimation(animation, animationName, boneNames, losses) {
  const path = 'animations.' + animationName;
  if (!isRecord(animation)) {
    losses.push({ path, reason: 'expected-object' });
    return null;
  }
  reportUnknownKeys(animation, new Set(['bones']), path, losses);
  if (!isRecord(animation.bones)) {
    losses.push({ path: path + '.bones', reason: 'expected-object' });
    return null;
  }
  const bones = {};
  for (const [boneName, timelines] of Object.entries(animation.bones)) {
    const timelinePath = path + '.bones.' + boneName;
    if (!boneNames.has(boneName)) losses.push({ path: timelinePath, reason: 'unknown-bone-reference' });
    if (!isRecord(timelines)) {
      losses.push({ path: timelinePath, reason: 'expected-object' });
      continue;
    }
    reportUnknownKeys(timelines, TIMELINE_KEYS, timelinePath, losses);
    const convertedTimelines = {};
    for (const [timelineName, frames] of Object.entries(timelines)) {
      const framesPath = timelinePath + '.' + timelineName;
      if (!Array.isArray(frames) || frames.length === 0) {
        losses.push({ path: framesPath, reason: 'invalid-timeline-keys' });
        continue;
      }
      let previousTime = -Infinity;
      convertedTimelines[timelineName] = frames.map((frame, index) => {
        const framePath = framesPath + '[' + index + ']';
        const converted = copySupportedObject(frame, KEYFRAME_KEYS, framePath, losses);
        if (!Number.isFinite(converted.time) || converted.time < 0 || converted.time < previousTime) {
          losses.push({ path: framePath + '.time', reason: 'invalid-or-unsorted-key-time' });
        }
        previousTime = Number.isFinite(converted.time) ? converted.time : previousTime;
        if (timelineName === 'rotate' && !Number.isFinite(converted.angle)) {
          losses.push({ path: framePath + '.angle', reason: 'missing-rotation-value' });
        }
        if (timelineName !== 'rotate' && (!Number.isFinite(converted.x) || !Number.isFinite(converted.y))) {
          losses.push({ path: framePath, reason: 'missing-vector-value' });
        }
        validateCurve(converted.curve, framePath + '.curve', losses);
        return converted;
      });
    }
    bones[boneName] = convertedTimelines;
  }
  return { bones };
}

/**
 * Strict adapter for the verified Spine 2.1 JSON subset. It never guesses at
 * unsupported semantics: any field, attachment or timeline outside the
 * explicit mapping rejects the conversion. Original input is never mutated.
 */
export function convertSpine21JsonTo38(input) {
  const losses = [];
  if (!isRecord(input) || !isRecord(input.skeleton) || !/^2\.1(?:\.\d+)?$/.test(String(input.skeleton.spine || ''))) {
    return { ok: false, data: null, losses: [{ path: 'skeleton.spine', reason: 'unsupported-source-version' }], animations: [] };
  }
  reportUnknownKeys(input, TOP_LEVEL_KEYS, '', losses);
  const skeleton = copySupportedObject(input.skeleton, SKELETON_KEYS, 'skeleton', losses);
  if (!Array.isArray(input.bones) || input.bones.length === 0) {
    losses.push({ path: 'bones', reason: 'missing-or-invalid-bones' });
  }
  if (!Array.isArray(input.slots) || !isRecord(input.skins) || !isRecord(input.animations)) {
    losses.push({ path: 'skeleton', reason: 'invalid-slots-skins-or-animations' });
  }

  const bones = (Array.isArray(input.bones) ? input.bones : []).map((bone, index) => {
    const path = 'bones[' + index + ']';
    const converted = copySupportedObject(bone, BONE_KEYS, path, losses);
    for (const property of ['flipX', 'flipY']) {
      if (bone?.[property] !== undefined) losses.push({ path: path + '.' + property, reason: 'unsupported-bone-flip-semantics' });
    }
    for (const property of ['inheritRotation', 'inheritScale']) {
      if (bone?.[property] !== undefined) losses.push({ path: path + '.' + property, reason: 'unsupported-transform-inheritance-semantics' });
    }
    return converted;
  });
  const boneNames = new Set(bones.map((bone) => bone.name).filter(Boolean));
  const slotNames = new Set();
  const slots = (Array.isArray(input.slots) ? input.slots : []).map((slot, index) => {
    const path = 'slots[' + index + ']';
    const converted = copySupportedObject(slot, SLOT_KEYS, path, losses);
    if (slot?.name) slotNames.add(slot.name);
    if (slot?.bone && !boneNames.has(slot.bone)) losses.push({ path: path + '.bone', reason: 'unknown-bone-reference' });
    if (slot?.additive === true || (slot?.blend && slot.blend !== 'normal')) {
      losses.push({ path, reason: 'unsupported-slot-blend-semantics' });
    }
    return converted;
  });

  const skins = [];
  for (const [skinName, skinSlots] of Object.entries(input.skins || {})) {
    const skinPath = 'skins.' + skinName;
    if (!isRecord(skinSlots)) {
      losses.push({ path: skinPath, reason: 'expected-object' });
      continue;
    }
    const attachments = {};
    for (const [slotName, slotAttachments] of Object.entries(skinSlots)) {
      if (!slotNames.has(slotName)) losses.push({ path: skinPath + '.' + slotName, reason: 'unknown-slot-reference' });
      if (!isRecord(slotAttachments)) {
        losses.push({ path: skinPath + '.' + slotName, reason: 'expected-object' });
        continue;
      }
      attachments[slotName] = {};
      for (const [attachmentName, attachment] of Object.entries(slotAttachments)) {
        const attachmentPath = skinPath + '.' + slotName + '.' + attachmentName;
        const converted = copySupportedObject(attachment, REGION_ATTACHMENT_KEYS, attachmentPath, losses);
        if (attachment?.type && attachment.type !== 'region' && attachment.type !== 'mesh') {
          losses.push({ path: attachmentPath + '.type', reason: 'unsupported-attachment-type' });
        }
        if (attachment?.type === 'mesh') validateMeshAttachment(attachment, attachmentPath, bones.length, losses);
        attachments[slotName][attachmentName] = converted;
      }
    }
    skins.push({ name: skinName, attachments });
  }

  const animations = {};
  for (const [animationName, animation] of Object.entries(input.animations || {})) {
    animations[animationName] = convertAnimation(animation, animationName, boneNames, losses);
  }

  if (Object.keys(input.animations || {}).length === 0) {
    losses.push({ path: 'animations', reason: 'no-animations' });
  }
  if (losses.length) return { ok: false, data: null, losses, animations: Object.keys(input.animations || {}) };

  skeleton.spine = TARGET_SPINE_VERSION;
  return {
    ok: true,
    data: { skeleton, bones, slots, skins, animations },
    losses: [],
    animations: Object.keys(animations),
  };
}
