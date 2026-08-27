const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const root = path.resolve(__dirname, "..");
const iconPath = path.join(root, "resources", "icons", "rapsheet-icon.png");
const size = 256;
const pixels = Buffer.alloc(size * size * 4);

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data = Buffer.alloc(0)) {
  const name = Buffer.from(type);
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  name.copy(out, 4);
  data.copy(out, 8);
  out.writeUInt32BE(crc32(Buffer.concat([name, data])), 8 + data.length);
  return out;
}

function setPixel(x, y, color) {
  if (x < 0 || y < 0 || x >= size || y >= size) return;
  const offset = (y * size + x) * 4;
  pixels[offset] = color[0];
  pixels[offset + 1] = color[1];
  pixels[offset + 2] = color[2];
  pixels[offset + 3] = color[3];
}

function rect(x, y, width, height, color) {
  for (let yy = y; yy < y + height; yy += 1) {
    for (let xx = x; xx < x + width; xx += 1) setPixel(xx, yy, color);
  }
}

function roundedRect(x, y, width, height, radius, color) {
  for (let yy = y; yy < y + height; yy += 1) {
    for (let xx = x; xx < x + width; xx += 1) {
      const left = xx - x;
      const right = x + width - 1 - xx;
      const top = yy - y;
      const bottom = y + height - 1 - yy;
      const dx = Math.max(radius - Math.min(left, right), 0);
      const dy = Math.max(radius - Math.min(top, bottom), 0);
      if (dx * dx + dy * dy <= radius * radius) setPixel(xx, yy, color);
    }
  }
}

function circle(cx, cy, radius, color) {
  for (let yy = cy - radius; yy <= cy + radius; yy += 1) {
    for (let xx = cx - radius; xx <= cx + radius; xx += 1) {
      const dx = xx - cx;
      const dy = yy - cy;
      if (dx * dx + dy * dy <= radius * radius) setPixel(xx, yy, color);
    }
  }
}

function polygon(points, color) {
  // Rasterize convex / simple polygon
  let minY = size;
  let maxY = 0;
  for (const p of points) {
    if (p[1] < minY) minY = Math.floor(p[1]);
    if (p[1] > maxY) maxY = Math.ceil(p[1]);
  }
  minY = Math.max(0, minY);
  maxY = Math.min(size - 1, maxY);

  for (let y = minY; y <= maxY; y += 1) {
    const intersections = [];
    for (let i = 0; i < points.length; i += 1) {
      const p1 = points[i];
      const p2 = points[(i + 1) % points.length];
      if ((p1[1] <= y && p2[1] > y) || (p2[1] <= y && p1[1] > y)) {
        const x = p1[0] + ((y - p1[1]) / (p2[1] - p1[1])) * (p2[0] - p1[0]);
        intersections.push(x);
      }
    }
    intersections.sort((a, b) => a - b);
    for (let i = 0; i < intersections.length; i += 2) {
      if (i + 1 < intersections.length) {
        const xStart = Math.max(0, Math.ceil(intersections[i]));
        const xEnd = Math.min(size - 1, Math.floor(intersections[i + 1]));
        for (let x = xStart; x <= xEnd; x += 1) {
          setPixel(x, y, color);
        }
      }
    }
  }
}

function drawShield(cx, topY, halfW, straightH, totalH, color) {
  for (let y = topY; y <= topY + totalH; y += 1) {
    let curHalfW;
    if (y <= topY + straightH) {
      curHalfW = halfW;
    } else {
      const prog = (y - (topY + straightH)) / (totalH - straightH);
      curHalfW = halfW * Math.cos((prog * Math.PI) / 2);
    }
    const xStart = Math.round(cx - curHalfW);
    const xEnd = Math.round(cx + curHalfW);
    for (let x = xStart; x <= xEnd; x += 1) {
      setPixel(x, y, color);
    }
  }
}

function writePng() {
  const rows = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y += 1) {
    rows[y * (size * 4 + 1)] = 0;
    pixels.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;

  fs.mkdirSync(path.dirname(iconPath), { recursive: true });
  fs.writeFileSync(
    iconPath,
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", ihdr),
      chunk("IDAT", zlib.deflateSync(rows, { level: 9 })),
      chunk("IEND"),
    ]),
  );
}

const green = [155, 225, 61, 255];
const black = [3, 5, 3, 255];
const dark = [8, 12, 5, 255];

// Outer frame and bright green background
roundedRect(18, 18, 220, 220, 30, black);
roundedRect(34, 34, 188, 188, 22, green);

// Outer black shield
drawShield(128, 62, 52, 52, 130, black);

// Inner dark shield accent
drawShield(128, 72, 42, 46, 114, dark);

// Inner sleek keyhole emblem in green
circle(128, 110, 14, green);
polygon(
  [
    [120, 110],
    [136, 110],
    [139, 148],
    [117, 148],
  ],
  green,
);

writePng();
console.log(`Wrote ${iconPath}`);
