const TARGET_SPINE_VERSION = '3.8.99';

const TOP_LEVEL_KEYS = new Set(['skeleton', 'bones', 'slots', 'skins', 'animations', 'events']);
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
function convertSlotTimelines(slotTimelines, animationPath, slotNames, losses) {
  if (!isRecord(slotTimelines)) {
    losses.push({ path: animationPath + '.slots', reason: 'expected-object' });
    return null;
  }
  const slots = {};
  for (const [slotName, timelines] of Object.entries(slotTimelines)) {
    const path = animationPath + '.slots.' + slotName;
    if (!slotNames.has(slotName)) losses.push({ path, reason: 'unknown-slot-reference' });
    if (!isRecord(timelines)) {
      losses.push({ path, reason: 'expected-object' });
      continue;
    }
    reportUnknownKeys(timelines, new Set(['color', 'attachment']), path, losses);
    const converted = {};
    for (const [timelineName, frames] of Object.entries(timelines)) {
      const framesPath = path + '.' + timelineName;
      if (!Array.isArray(frames) || frames.length === 0) {
        losses.push({ path: framesPath, reason: 'invalid-timeline-keys' });
        continue;
      }
      let previousTime = -Infinity;
      converted[timelineName] = frames.map((frame, index) => {
        const framePath = framesPath + '[' + index + ']';
        const allowed = timelineName === 'color'
          ? new Set(['time', 'color', 'curve'])
          : new Set(['time', 'name']);
        const item = copySupportedObject(frame, allowed, framePath, losses);
        if (!Number.isFinite(item.time) || item.time < 0 || item.time < previousTime) {
          losses.push({ path: framePath + '.time', reason: 'invalid-or-unsorted-key-time' });
        }
        previousTime = Number.isFinite(item.time) ? item.time : previousTime;
        if (timelineName === 'color') {
          if (typeof item.color !== 'string' || !/^(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(item.color)) {
            losses.push({ path: framePath + '.color', reason: 'invalid-slot-color' });
          }
          validateCurve(item.curve, framePath + '.curve', losses);
        } else if (item.name !== null && typeof item.name !== 'string') {
          losses.push({ path: framePath + '.name', reason: 'invalid-attachment-name' });
        }
        return item;
      });
    }
    slots[slotName] = converted;
  }
  return slots;
}

function convertDrawOrderTimeline(frames, path, slotIndices, losses) {
  if (!Array.isArray(frames) || frames.length === 0) {
    losses.push({ path, reason: 'invalid-draw-order-timeline' });
    return null;
  }
  let previousTime = -Infinity;
  return frames.map((frame, index) => {
    const framePath = path + '[' + index + ']';
    const item = copySupportedObject(frame, new Set(['time', 'offsets']), framePath, losses);
    if (!Number.isFinite(item.time) || item.time < 0 || item.time < previousTime) {
      losses.push({ path: framePath + '.time', reason: 'invalid-or-unsorted-key-time' });
    }
    previousTime = Number.isFinite(item.time) ? item.time : previousTime;
    if (item.offsets !== undefined) {
      if (!Array.isArray(item.offsets)) {
        losses.push({ path: framePath + '.offsets', reason: 'invalid-draw-order-offsets' });
      } else {
        const seen = new Set();
        const destinations = new Set();
        item.offsets = item.offsets.map((offset, offsetIndex) => {
          const offsetPath = framePath + '.offsets[' + offsetIndex + ']';
          const value = copySupportedObject(offset, new Set(['slot', 'offset']), offsetPath, losses);
          const sourceIndex = slotIndices.get(value.slot);
          const destinationIndex = sourceIndex + value.offset;
          if (sourceIndex === undefined || seen.has(value.slot) ||
              !Number.isInteger(value.offset) || destinationIndex < 0 || destinationIndex >= slotIndices.size ||
              destinations.has(destinationIndex)) {
            losses.push({ path: offsetPath, reason: 'invalid-draw-order-offset' });
          }
          seen.add(value.slot);
          destinations.add(destinationIndex);
          return value;
        });
      }
    }
    return item;
  });
}


function getMeshDeformLength(attachment) {
  if (!isRecord(attachment) || attachment.type !== 'mesh' ||
      !Array.isArray(attachment.uvs) || !Array.isArray(attachment.vertices)) return null;
  if (attachment.vertices.length === attachment.uvs.length) return attachment.vertices.length;
  let cursor = 0;
  let deformLength = 0;
  while (cursor < attachment.vertices.length) {
    const influenceCount = attachment.vertices[cursor++];
    if (!Number.isInteger(influenceCount) || influenceCount < 1 ||
        cursor + influenceCount * 4 > attachment.vertices.length) return null;
    cursor += influenceCount * 4;
    deformLength += influenceCount * 2;
  }
  return deformLength;
}

function convertDeformTimelines(ffd, animationPath, sourceSkins, slotNames, losses) {
  if (!isRecord(ffd)) {
    losses.push({ path: animationPath + '.ffd', reason: 'expected-object' });
    return null;
  }
  const deform = {};
  for (const [skinName, skinSlots] of Object.entries(ffd)) {
    const skinPath = animationPath + '.ffd.' + skinName;
    if (!isRecord(sourceSkins?.[skinName]) || !isRecord(skinSlots)) {
      losses.push({ path: skinPath, reason: 'unknown-deform-skin-reference' });
      continue;
    }
    deform[skinName] = {};
    for (const [slotName, attachments] of Object.entries(skinSlots)) {
      const slotPath = skinPath + '.' + slotName;
      if (!slotNames.has(slotName) || !isRecord(sourceSkins[skinName][slotName]) || !isRecord(attachments)) {
        losses.push({ path: slotPath, reason: 'unknown-slot-reference' });
        continue;
      }
      deform[skinName][slotName] = {};
      for (const [attachmentName, frames] of Object.entries(attachments)) {
        const timelinePath = slotPath + '.' + attachmentName;
        const attachment = sourceSkins[skinName][slotName][attachmentName];
        const deformLength = getMeshDeformLength(attachment);
        if (deformLength === null) {
          losses.push({ path: timelinePath, reason: 'unknown-deform-attachment-reference' });
          continue;
        }
        if (!Array.isArray(frames) || frames.length === 0) {
          losses.push({ path: timelinePath, reason: 'invalid-deform-timeline' });
          continue;
        }
        let previousTime = -Infinity;
        deform[skinName][slotName][attachmentName] = frames.map((frame, index) => {
          const framePath = timelinePath + '[' + index + ']';
          const item = copySupportedObject(frame, new Set(['time', 'vertices', 'offset', 'curve']), framePath, losses);
          if (!Number.isFinite(item.time) || item.time < 0 || item.time < previousTime) {
            losses.push({ path: framePath + '.time', reason: 'invalid-or-unsorted-key-time' });
          }
          previousTime = Number.isFinite(item.time) ? item.time : previousTime;
          if (!Array.isArray(item.vertices) || !item.vertices.every(Number.isFinite)) {
            losses.push({ path: framePath + '.vertices', reason: 'invalid-deform-vertices' });
          } else {
            const offset = item.offset === undefined ? 0 : item.offset;
            if (!Number.isInteger(offset) || offset < 0 || offset + item.vertices.length > deformLength) {
              losses.push({ path: framePath, reason: 'invalid-deform-vertex-range' });
            }
          }
          if (item.offset !== undefined && (!Number.isInteger(item.offset) || item.offset < 0)) {
            losses.push({ path: framePath + '.offset', reason: 'invalid-deform-offset' });
          }
          validateCurve(item.curve, framePath + '.curve', losses);
          return item;
        });
      }
    }
  }
  return deform;
}

function convertEventTimeline(frames, path, eventNames, losses) {
  if (!Array.isArray(frames) || frames.length === 0) {
    losses.push({ path, reason: 'invalid-event-timeline' });
    return null;
  }
  let previousTime = -Infinity;
  return frames.map((frame, index) => {
    const framePath = path + '[' + index + ']';
    const item = copySupportedObject(frame, new Set(['time', 'name', 'int', 'float', 'string', 'volume', 'balance']), framePath, losses);
    if (!Number.isFinite(item.time) || item.time < 0 || item.time < previousTime) {
      losses.push({ path: framePath + '.time', reason: 'invalid-or-unsorted-key-time' });
    }
    previousTime = Number.isFinite(item.time) ? item.time : previousTime;
    if (typeof item.name !== 'string' || !eventNames.has(item.name)) {
      losses.push({ path: framePath + '.name', reason: 'unknown-event-reference' });
    }
    for (const property of ['int', 'float', 'volume', 'balance']) {
      if (item[property] !== undefined && !Number.isFinite(item[property])) {
        losses.push({ path: framePath + '.' + property, reason: 'invalid-event-value' });
      }
    }
    if (item.string !== undefined && typeof item.string !== 'string') {
      losses.push({ path: framePath + '.string', reason: 'invalid-event-string' });
    }
    return item;
  });
}

function convertEventDefinitions(events, losses) {
  if (events === undefined) return {};
  if (!isRecord(events)) {
    losses.push({ path: 'events', reason: 'expected-object' });
    return {};
  }
  const converted = {};
  const allowed = new Set(['int', 'float', 'string', 'audio', 'volume', 'balance']);
  for (const [name, definition] of Object.entries(events)) {
    const path = 'events.' + name;
    const item = copySupportedObject(definition, allowed, path, losses);
    if (item.int !== undefined && !Number.isInteger(item.int)) losses.push({ path: path + '.int', reason: 'invalid-event-value' });
    for (const property of ['float', 'volume', 'balance']) {
      if (item[property] !== undefined && !Number.isFinite(item[property])) losses.push({ path: path + '.' + property, reason: 'invalid-event-value' });
    }
    for (const property of ['string', 'audio']) {
      if (item[property] !== undefined && typeof item[property] !== 'string') losses.push({ path: path + '.' + property, reason: 'invalid-event-string' });
    }
    converted[name] = item;
  }
  return converted;
}

function convertAnimation(animation, animationName, boneNames, slotNames, slotIndices, eventNames, sourceSkins, losses) {
  const path = 'animations.' + animationName;
  if (!isRecord(animation)) {
    losses.push({ path, reason: 'expected-object' });
    return null;
  }
  reportUnknownKeys(animation, new Set(['bones', 'slots', 'draworder', 'drawOrder', 'events', 'ffd']), path, losses);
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
  const convertedAnimation = { bones };
  if (animation.slots !== undefined) {
    convertedAnimation.slots = convertSlotTimelines(animation.slots, path, slotNames, losses);
  }
  const drawOrder = animation.drawOrder ?? animation.draworder;
  if (drawOrder !== undefined) {
    convertedAnimation.drawOrder = convertDrawOrderTimeline(drawOrder, path + '.draworder', slotIndices, losses);
  }
  if (animation.events !== undefined) {
    convertedAnimation.events = convertEventTimeline(animation.events, path + '.events', eventNames, losses);
  }
  if (animation.ffd !== undefined) {
    convertedAnimation.deform = convertDeformTimelines(animation.ffd, path, sourceSkins, slotNames, losses);
  }
  return convertedAnimation;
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
  const slotIndices = new Map();
  const slots = (Array.isArray(input.slots) ? input.slots : []).map((slot, index) => {
    const path = 'slots[' + index + ']';
    const converted = copySupportedObject(slot, SLOT_KEYS, path, losses);
    if (slot?.name) { slotNames.add(slot.name); slotIndices.set(slot.name, index); }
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

  const events = convertEventDefinitions(input.events, losses);
  const eventNames = new Set(Object.keys(events));
  const animations = {};
  for (const [animationName, animation] of Object.entries(input.animations || {})) {
    animations[animationName] = convertAnimation(animation, animationName, boneNames, slotNames, slotIndices, eventNames, input.skins, losses);
  }

  if (Object.keys(input.animations || {}).length === 0) {
    losses.push({ path: 'animations', reason: 'no-animations' });
  }
  if (losses.length) return { ok: false, data: null, losses, animations: Object.keys(input.animations || {}) };

  skeleton.spine = TARGET_SPINE_VERSION;
  return {
    ok: true,
    data: { skeleton, bones, slots, skins, events, animations },
    losses: [],
    animations: Object.keys(animations),
  };
}
