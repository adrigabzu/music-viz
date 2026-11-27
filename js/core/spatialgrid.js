(function (root) {
  'use strict';
  const DJV = root.DJV;

  // Uniform hash grid over 3D points (stride 3 in a Float32Array). rebuild() is a counting sort, so it
  // allocates nothing once the capacity is reached; neighbours() scans the cells around a point and
  // checks true distance, so hash collisions only cost a little time, never correctness.
  function create(cellSize) {
    let n = 0, pos = null, mask = 15;
    let cellStart = new Int32Array(17), entries = new Int32Array(0), cellOf = new Int32Array(0);
    let stamp = new Int32Array(16), stampN = 0;

    const coord = (v) => Math.floor(v / cellSize);
    const bucket = (ix, iy, iz) => (Math.imul(ix, 73856093) ^ Math.imul(iy, 19349663) ^ Math.imul(iz, 83492791)) & mask;

    function rebuild(positions, count) {
      n = count; pos = positions;
      let size = 16; while (size < 2 * n) size <<= 1;
      mask = size - 1;
      if (cellStart.length !== size + 1) { cellStart = new Int32Array(size + 1); stamp = new Int32Array(size); stampN = 0; }
      else cellStart.fill(0);
      if (cellOf.length < n) { cellOf = new Int32Array(n); entries = new Int32Array(n); }
      for (let i = 0; i < n; i++) {
        const b = bucket(coord(pos[i * 3]), coord(pos[i * 3 + 1]), coord(pos[i * 3 + 2]));
        cellOf[i] = b; cellStart[b + 1]++;
      }
      for (let b = 0; b < size; b++) cellStart[b + 1] += cellStart[b];
      const fill = cellStart.slice(0, size);
      for (let i = 0; i < n; i++) entries[fill[cellOf[i]]++] = i;
    }

    // Fills `out` with the indices of points within `radius` of point i (excluding i); returns how many.
    function neighbours(i, radius, out) {
      let count = 0;
      if (n === 0 || i < 0 || i >= n) { out.length = 0; return 0; }
      const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
      const r2 = radius * radius, span = Math.max(1, Math.ceil(radius / cellSize));
      const cx = coord(x), cy = coord(y), cz = coord(z);
      stampN++;
      for (let dx = -span; dx <= span; dx++) for (let dy = -span; dy <= span; dy++) for (let dz = -span; dz <= span; dz++) {
        const b = bucket(cx + dx, cy + dy, cz + dz);
        if (stamp[b] === stampN) continue;           // two cells hashed to one bucket: scan it once
        stamp[b] = stampN;
        for (let e = cellStart[b], end = cellStart[b + 1]; e < end; e++) {
          const j = entries[e];
          if (j === i) continue;
          const ex = pos[j * 3] - x, ey = pos[j * 3 + 1] - y, ez = pos[j * 3 + 2] - z;
          if (ex * ex + ey * ey + ez * ez <= r2) out[count++] = j;
        }
      }
      out.length = count;
      return count;
    }

    return { rebuild, neighbours };
  }

  DJV.spatialGrid = { create };
})(globalThis);
