export function detectSpineBoundsOutliers(rows) {
  const valid = (Array.isArray(rows) ? rows : []).filter(row =>
    Number.isInteger(row?.index) &&
    [row.x, row.y, row.width, row.height].every(Number.isFinite) &&
    row.width > 0 && row.height > 0
  );
  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    if (!sorted.length) return 0;
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  };
  if (valid.length < 5) {
    return {
      excludedIndices: [],
      excludedSlots: [],
      stats: { totalRows: valid.length, excludedCount: 0, reason: 'insufficient-attachments' },
    };
  }
  const centersX = valid.map(row => row.x + row.width / 2);
  const centersY = valid.map(row => row.y + row.height / 2);
  const medianCenterX = median(centersX);
  const medianCenterY = median(centersY);
  const medianArea = median(valid.map(row => row.width * row.height));
  const medianDimension = median(valid.flatMap(row => [row.width, row.height]));
  const areaLimit = Math.max(medianArea * 100, 100_000_000);
  const distanceLimit = Math.max(medianDimension * 8, 1_000);
  const excluded = valid.filter(row => {
    const area = row.width * row.height;
    const centerX = row.x + row.width / 2;
    const centerY = row.y + row.height / 2;
    const distance = Math.hypot(centerX - medianCenterX, centerY - medianCenterY);
    return area > areaLimit && distance > distanceLimit;
  });
  return {
    excludedIndices: excluded.map(row => row.index),
    excludedSlots: excluded.map(row => String(row.slot || row.attachment || row.index)),
    stats: {
      totalRows: valid.length,
      excludedCount: excluded.length,
      medianArea,
      areaLimit,
      medianDimension,
      distanceLimit,
      medianCenterX,
      medianCenterY,
    },
  };
}
