/**
 * Builds MIRA's figure (public/mira/hologram.glb) from CC0 MakeHuman assets.
 *
 *   git clone --depth 1 https://github.com/ffunch/vrm-avatar-maker
 *   node scripts/build-hologram.mjs <that folder>/web/assets raw.glb
 *   npx @gltf-transform/cli optimize raw.glb public/mira/hologram.glb --compress meshopt \
 *     --texture-compress webp --texture-size 2048 --join false --flatten false --palette false --simplify false --instance false
 *
 * LOOK is her design: an original character, not modelled on anyone. She is an adult: age 0.5 is 25 years.
 * The asset format and fitting maths follow vrm-avatar-maker's avatar-core.js (MIT, Flemming Funch).
 */
import fs from "node:fs";
import zlib from "node:zlib";
import sharp from "sharp";

const [assets, outFile] = process.argv.slice(2);
const LOOK = {
  body: { gender: 0, age: 0.5, muscle: 0.42, weight: 0.36, race: { asian: 0.8, caucasian: 0.2 } },
  face: { eyeSize: 1, chinWidth: -1, chinProminent: 0.1, headWidth: -0.35, cheekbones: 0.25, noseSize: -0.35, noseWidth: -0.6,
    noseNostrils: -0.6, noseTip: 0.3, noseHump: -0.2, lips: 0.5, mouthWidth: -0.12, earSize: -0.3, ...JSON.parse(process.env.FACE ?? "{}") },
  hair: process.env.HAIR ?? "long01", fringe: true, hairColour: [44, 28, 46],
  brows: process.env.BROWS ?? "eyebrow001", top: process.env.TOP ?? "matcreator_mc-skinsuit_2022",
  lips: [214, 52, 88, 0.8], shadow: [190, 104, 150, 0.42],
};
const FLOOR = 0.44; // metres kept below the eyes: head, shoulders and chest

// ---- Asset files
const TYPED = { f: Float32Array, I: Uint32Array, h: Int16Array, H: Uint16Array };
const json = (f) => JSON.parse(fs.readFileSync(`${assets}/${f}.json`));
function bin(f, layout) {
  const raw = zlib.gunzipSync(fs.readFileSync(`${assets}/${f}.bin.gz`));
  const buffer = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length), out = {};
  for (const [name, [offset, count, kind, flag]] of Object.entries(layout)) {
    if (flag) {
      const u8 = new Uint8Array(buffer, offset, count * 2), c = u8.slice(), n = count / 3;
      for (let i = 0; i < count; i++) {
        const to = flag === "planes" ? i : (i % n) * 3 + Math.floor(i / n);
        u8[to * 2] = c[i]; u8[to * 2 + 1] = c[count + i];
      }
    }
    out[name] = new TYPED[kind](buffer, offset, count);
  }
  return out;
}
const sparse = (data, name) => { let v = -1; return { idx: Array.from(data[name + ":g"], (g) => (v += g)), d: data[name + ":d"] }; };

const baseInfo = json("base"), base = bin("base", baseInfo.layout), N = baseInfo.vertexCount, UNIT = baseInfo.unitsPerMeter;
const macroInfo = json("macros"), macros = bin("macros", macroInfo.layout);
const modInfo = json("modifiers"), mods = bin("modifiers", modInfo.layout);
const faceInfo = json("faces"), faces = bin("faces", faceInfo.layout);
const rig = json("rig"), skin = bin("skin", rig.layout);

// ---- Her body and face
const shape = Float32Array.from(base.positions);
const push = (t, w) => t.idx.forEach((v, i) => { for (let k = 0; k < 3; k++) shape[v * 3 + k] += t.d[i * 3 + k] * w * macroInfo.quant; });
const parts = (name) => macroInfo.macro.macrotargets[name].parts.flatMap((p) => {
  const v = LOOK.body[name];
  if (v <= p.lowest || v >= p.highest) return [];
  const f = (v - p.lowest) / (p.highest - p.lowest);
  return [[p.low, 1 - f], [p.high, f]].filter(([n]) => n);
});
const macro = (name, w) => { if (w > 0.01 && macros[name + ":g"]) push(sparse(macros, name), w); };
const ages = LOOK.body.age === 0.5 ? [["young", 1]] : parts("age");
for (const [a, aw] of ages) {
  for (const [r, rw] of Object.entries(LOOK.body.race)) macro(`${r}-female-${a}`, rw * aw);
  for (const [m, mw] of parts("muscle")) for (const [w, ww] of parts("weight")) macro(`universal-female-${a}-${m}-${w}`, aw * mw * ww);
}
for (const m of modInfo.modifiers) {
  const v = LOOK.face[m.id] ?? 0;
  for (const t of (v < 0 ? m.decr : m.incr) ?? []) if (v) push(sparse(mods, t), Math.abs(v));
}
// ---- Finer shaping than the sliders give: a slim jaw line, soft narrow shoulders (decimetres from the eyes)
const step = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const eyeLevel = (() => { const r = bin("items/low-poly", json("items/low-poly").layout).refs; let s = 0; for (const v of r) s += shape[v * 3 + 1]; return s / r.length; })();
const sockets = (() => { const r = bin("items/low-poly", json("items/low-poly").layout).refs; return [1, -1].map((side) => { const at = [0, 0, 0]; let n = 0; for (const v of r) if (shape[v * 3] * side > 0) { n++; for (let k = 0; k < 3; k++) at[k] += shape[v * 3 + k]; } return at.map((x) => x / n); }); })();
for (let v = 0; v < N; v++) {
  // Larger eyes: everything near a socket grows away from its centre.
  for (const c of sockets) {
    const d = [0, 1, 2].map((k) => shape[v * 3 + k] - c[k]), near = 1 - step(0.14, 0.36, Math.hypot(...d));
    if (near > 0) { shape[v * 3] += d[0] * 0.13 * near; shape[v * 3 + 1] += d[1] * 0.19 * near; shape[v * 3 + 2] += d[2] * 0.13 * near; }
  }
  // A shorter, younger-looking lower face; the neck and body follow it up.
  const below = eyeLevel - shape[v * 3 + 1] - 0.2;
  if (below > 0) shape[v * 3 + 1] += Math.min(below, 1) * 0.11;
  const down = eyeLevel - shape[v * 3 + 1], z = shape[v * 3 + 2];
  const jaw = step(0.15, 0.95, down) * (1 - step(1.15, 1.5, down)) * step(-0.1, 0.7, z);
  const shoulder = step(1.5, 2.3, down);
  shape[v * 3] *= 1 - 0.10 * jaw - 0.17 * shoulder;
}

const morphs = Object.fromEntries(Object.keys(faceInfo.targets).map((name) => {
  const dense = new Float32Array(N * 3), { idx, d } = sparse(faces, name);
  idx.forEach((v, i) => { for (let k = 0; k < 3; k++) dense[v * 3 + k] = d[i * 3 + k] * faceInfo.quant; });
  return [name, dense];
}));

// ---- Clothes, hair and eyes follow the body
function item(id) {
  const info = json(`items/${id}`), d = bin(`items/${id}`, info.layout), n = info.vertexCount;
  const scale = ["x", "y", "z"].map((a, k) => { const s = info.scale[a]; return s ? Math.abs(shape[s[0] * 3 + k] - shape[s[1] * 3 + k]) / s[2] : 1; });
  const blend = (src, offsets) => {
    const out = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) {
      for (let j = 0; j < 3; j++) out[i * 3 + k] += d.weights[i * 3 + j] * src[d.refs[i * 3 + j] * 3 + k];
      if (offsets) out[i * 3 + k] += offsets[i * 3 + k] * scale[k];
    }
    return out;
  };
  return { id, info, source: d.source, uv: d.uv, indices: d.indices, hides: d.delete, pos: blend(shape, d.offsets),
    morphs: Object.fromEntries(Object.entries(morphs).map(([k, m]) => [k, blend(m)])),
    group: (i) => [0, 1, 2].map((j) => [d.refs[i * 3 + j], d.weights[i * 3 + j]]) };
}
const eyes = item("low-poly");
const eyeCentre = [1, -1].map((side) => {
  let n = 0; const c = [0, 0, 0];
  for (let i = 0; i < eyes.pos.length; i += 3) if (eyes.pos[i] * side > 0) { n++; for (let k = 0; k < 3; k++) c[k] += eyes.pos[i + k]; }
  return c.map((x) => x / n);
});
const eyeY = eyeCentre[0][1], place = (p) => [p[0] / UNIT, (p[1] - eyeY) / UNIT + 1.6, p[2] / UNIT];

// ---- A small skeleton: chest, neck, head, two eyes
const cube = (name) => { const c = rig.cubes[name]; const ids = Array.isArray(c) ? c : [c]; const list = ids.length === 2 && ids[1] - ids[0] < 20 ? Array.from({ length: ids[1] - ids[0] + 1 }, (_, i) => ids[0] + i) : ids; return [0, 1, 2].map((k) => list.reduce((s, v) => s + shape[v * 3 + k], 0) / list.length); };
const boneIndex = Object.fromEntries(rig.bones.map((b, i) => [b.name, i]));
const headOf = (n) => { const h = rig.bones[boneIndex[n]].head; return h.cube ? cube(h.cube) : [0, 1, 2].map((k) => h.mean.reduce((s, v) => s + shape[v * 3 + k], 0) / h.mean.length); };
const BONES = [["Chest", -1, place(headOf("spine_03"))], ["Neck", 0, place(headOf("neck_01"))], ["Head", 1, place(headOf("head"))],
  ["LeftEye", 2, place(eyeCentre[0])], ["RightEye", 2, place(eyeCentre[1])]];
const mine = (b) => (b === boneIndex.head ? 2 : b === boneIndex.neck_01 ? 1 : 0);
function weightsOf(group) {
  const w = [0, 0, 0];
  for (const [v, f] of group) for (let j = 0; j < 4; j++) w[mine(skin.joints[v * 4 + j])] += skin.weights[v * 4 + j] * f;
  const s = w[0] + w[1] + w[2] || 1;
  return w.map((x) => x / s);
}

// ---- Pictures
const tex = (f) => `${assets}/textures/${f}`;
async function paintSkin() {
  const size = 2048, layers = [];
  for (const [mask, [r, g, b, a]] of [["mask_lips", LOOK.lips], ["mask_eyeshadow", LOOK.shadow]]) {
    const { data, info } = await sharp(`${assets}/masks/${mask}.png`).resize(size, size).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const out = Buffer.alloc(size * size * 4);
    let clear = false;
    for (let i = 3; i < data.length; i += 4 * 97) if (data[i] < 250) { clear = true; break; }
    for (let i = 0; i < size * size; i++) {
      out[i * 4] = r; out[i * 4 + 1] = g; out[i * 4 + 2] = b;
      out[i * 4 + 3] = (clear ? data[i * info.channels + 3] : data[i * info.channels]) * a;
    }
    layers.push({ input: out, raw: { width: size, height: size, channels: 4 }, blend: "over" });
  }
  // Porcelain base: brighter and a little less yellow before the make-up goes on.
  const fair = await sharp(tex("skin_young_asian_female.jpg")).resize(size, size).modulate({ brightness: 1.1, saturation: 0.82 }).png().toBuffer();
  // Blush: a soft pink bloom on each cheek, placed by the cheek's own texture position.
  for (const side of [1, -1]) {
    const want = [side * 0.43, eyeY - 0.42, eyeCentre[0][2]];
    let best = 0, near = Infinity;
    for (let v = 0; v < base.source.length; v++) {
      const s = base.source[v] * 3, d = (shape[s] - want[0]) ** 2 + (shape[s + 1] - want[1]) ** 2 + (shape[s + 2] - want[2]) ** 2 * 0.3;
      if (d < near) { near = d; best = v; }
    }
    const cx = base.uv[best * 2] * size, cy = (1 - base.uv[best * 2 + 1]) * size;
    layers.push({ input: Buffer.from(`<svg width="${size}" height="${size}"><defs><radialGradient id="b"><stop offset="0" stop-color="#ff6f9c" stop-opacity=".30"/><stop offset="1" stop-color="#ff6f9c" stop-opacity="0"/></radialGradient></defs><ellipse cx="${cx}" cy="${cy}" rx="95" ry="70" fill="url(#b)"/></svg>`) });
  }
  return sharp(fair).composite(layers).png().toBuffer();
}
async function tint(file, [r, g, b], lift = 1.5) {
  const { data, info } = await sharp(tex(file)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let sum = 0, n = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 128) { sum += data[i] + data[i + 1] + data[i + 2]; n += 3; }
  const mean = sum / n || 1;
  for (let i = 0; i < data.length; i += 4) {
    const l = Math.min(3, ((data[i] + data[i + 1] + data[i + 2]) / 3 / mean) ** lift);
    data[i] = Math.min(255, r * l); data[i + 1] = Math.min(255, g * l); data[i + 2] = Math.min(255, b * l);
  }
  return sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
}

// ---- GLB
const chunks = []; let size = 0;
const g = { asset: { version: "2.0", generator: "MIRA build-hologram", copyright: "CC0 1.0, from MakeHuman community assets" }, scene: 0, scenes: [{ nodes: [] }],
  nodes: [], meshes: [], skins: [], materials: [], textures: [], images: [], samplers: [{ magFilter: 9729, minFilter: 9987 }], accessors: [], bufferViews: [], buffers: [] };
const add = (buf) => { const b = Buffer.from(buf.buffer ?? buf, buf.byteOffset ?? 0, buf.byteLength ?? buf.length); g.bufferViews.push({ buffer: 0, byteOffset: size, byteLength: b.length }); chunks.push(b); size += b.length; const pad = (4 - (size % 4)) % 4; if (pad) { chunks.push(Buffer.alloc(pad)); size += pad; } return g.bufferViews.length - 1; };
const accessor = (arr, type, componentType, bounds) => {
  const n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type], a = { bufferView: add(arr), componentType, count: arr.length / n, type };
  if (bounds) { a.min = Array(n).fill(Infinity); a.max = Array(n).fill(-Infinity); arr.forEach((x, i) => { a.min[i % n] = Math.min(a.min[i % n], x); a.max[i % n] = Math.max(a.max[i % n], x); }); }
  return g.accessors.push(a) - 1;
};

BONES.forEach(([name, parent, at], i) => {
  const from = parent < 0 ? [0, 0, 0] : BONES[parent][2];
  g.nodes.push({ name, translation: at.map((x, k) => x - from[k]) });
  if (parent >= 0) (g.nodes[parent].children ??= []).push(i);
});
g.scenes[0].nodes.push(0);
g.skins.push({ joints: BONES.map((_, i) => i), inverseBindMatrices: accessor(new Float32Array(BONES.flatMap(([, , [x, y, z]]) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -x, -y, -z, 1])), "MAT4", 5126) });

function mesh(name, m, picture, { still, cutoff, hidden, rough = 0.6, rigidEyes, doubleSided } = {}) {
  const pts = new Float32Array(m.pos.length);
  for (let i = 0; i < pts.length; i += 3) pts.set(place([m.pos[i], m.pos[i + 1], m.pos[i + 2]]), i);
  const tris = [];
  for (let i = 0; i < m.indices.length; i += 3) {
    const t = [m.indices[i], m.indices[i + 1], m.indices[i + 2]];
    if (t.some((v) => pts[m.source[v] * 3 + 1] > 1.6 - FLOOR) && !(hidden && t.some((v) => hidden[m.source[v]]))) tris.push(...t);
  }
  // Smooth across texture seams: normals are gathered per original vertex.
  const nrm = new Float32Array(pts.length);
  for (let i = 0; i < tris.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => m.source[tris[i + k]] * 3);
    const u = [0, 1, 2].map((k) => pts[b + k] - pts[a + k]), v = [0, 1, 2].map((k) => pts[c + k] - pts[a + k]);
    const x = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    for (const p of [a, b, c]) for (let k = 0; k < 3; k++) nrm[p + k] += x[k];
  }
  const map = new Map(), order = [];
  const index = tris.map((v) => { if (!map.has(v)) { map.set(v, order.length); order.push(v); } return map.get(v); });
  const pos = [], normal = [], uv = [], joints = [], weights = [];
  for (const v of order) {
    const s = m.source[v], l = Math.hypot(...nrm.slice(s * 3, s * 3 + 3)) || 1;
    for (let k = 0; k < 3; k++) { pos.push(pts[s * 3 + k]); normal.push(nrm[s * 3 + k] / l); }
    uv.push(m.uv[v * 2], 1 - m.uv[v * 2 + 1]); // glTF counts from the top
    if (rigidEyes) { joints.push(pts[s * 3] > 0 ? 3 : 4, 0, 0, 0); weights.push(1, 0, 0, 0); }
    else { joints.push(0, 1, 2, 0); weights.push(...weightsOf(m.group(s)), 0); }
  }
  const targets = [], names = [];
  if (!rigidEyes && !still) for (const [k, d] of Object.entries(m.morphs)) {
    const t = new Float32Array(order.length * 3); let any = false;
    order.forEach((v, i) => { for (let a = 0; a < 3; a++) { t[i * 3 + a] = d[m.source[v] * 3 + a] / UNIT; if (Math.abs(t[i * 3 + a]) > 1e-5) any = true; } });
    if (any) { targets.push({ POSITION: accessor(t, "VEC3", 5126, true) }); names.push(k); }
  }
  const image = g.images.push({ name, mimeType: "image/png", bufferView: add(picture) }) - 1;
  const texture = g.textures.push({ source: image, sampler: 0 }) - 1;
  const material = g.materials.push({ name, pbrMetallicRoughness: { baseColorTexture: { index: texture }, metallicFactor: 0, roughnessFactor: rough },
    ...(cutoff ? { alphaMode: "MASK", alphaCutoff: cutoff } : {}), ...(doubleSided || cutoff ? { doubleSided: true } : {}) }) - 1;
  const primitive = { material, indices: accessor(new Uint32Array(index), "SCALAR", 5125), attributes: {
    POSITION: accessor(new Float32Array(pos), "VEC3", 5126, true), NORMAL: accessor(new Float32Array(normal), "VEC3", 5126),
    TEXCOORD_0: accessor(new Float32Array(uv), "VEC2", 5126), JOINTS_0: accessor(new Uint8Array(joints), "VEC4", 5121), WEIGHTS_0: accessor(new Float32Array(weights), "VEC4", 5126) } };
  if (targets.length) primitive.targets = targets;
  const me = g.meshes.push({ name, primitives: [primitive], ...(targets.length ? { weights: names.map(() => 0), extras: { targetNames: names } } : {}) }) - 1;
  g.scenes[0].nodes.push(g.nodes.push({ name, mesh: me, skin: 0 }) - 1);
  console.log(name.padEnd(10), "vertices", order.length, "triangles", index.length / 3, "morphs", names.length);
}

const top = item(LOOK.top), hidden = new Uint8Array(N);
for (const v of top.hides) hidden[v] = 1;
const plain = (f) => sharp(tex(f)).png().toBuffer();
for (let v = 0; v < N; v++) if (eyeLevel - shape[v * 3 + 1] > 1.9) hidden[v] = 1; // always under the top
mesh("skin", { pos: shape, source: base.source, uv: base.uv, indices: base.indices, morphs, group: (v) => [[v, 1]] }, await paintSkin(), { hidden, rough: 0.48 });
mesh("eyes", eyes, await plain("eye_brown.jpg"), { rigidEyes: true, rough: 0.08 });
mesh("lashes", item("eyelashes01"), await tint("eyelashes01.webp", [14, 8, 16], 1), { cutoff: 0.3 });
mesh("brows", item(LOOK.brows), await tint(`${LOOK.brows}.webp`, [74, 48, 58], 1), { cutoff: 0.3 });
mesh("teeth", item("teeth_front"), await plain(json("items/teeth_front").texture), { rough: 0.25 });
mesh("tongue", item("tongue01"), await plain(json("items/tongue01").texture));
mesh("top", top, await plain(top.info.texture), { still: true, rough: 0.4, doubleSided: true });
/** A see-through fringe: fine tapered strands that start under the hairline and follow the forehead, longer at the temples. */
function fringe() {
  const face = [...new Set(base.source)].filter((v) => shape[v * 3 + 2] > 0 && shape[v * 3 + 1] > eyeY - 0.9);
  const surface = (x, y) => { // the skin's depth at a point seen from the front
    let sum = 0, total = 0;
    for (const v of face) {
      const d = (shape[v * 3] - x) ** 2 + (shape[v * 3 + 1] - y) ** 2;
      if (d < 0.03) { const w = 1 / (d + 0.0008); sum += w * shape[v * 3 + 2]; total += w; }
    }
    return total ? sum / total : 0;
  };
  let seed = 7; const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pos = [], uv = [], indices = [], STEPS = 18, COUNT = 170;
  for (let n = 0; n < COUNT; n++) {
    const u = (n / (COUNT - 1)) * 2 - 1 + (random() - 0.5) * 0.03, side = Math.abs(u);
    const temple = step(0.62, 1, side), width = 0.006 + random() * 0.011 + temple * 0.004;
    const from = [u * 0.40, eyeY + 0.86 - 0.12 * side * side];
    const to = [u * (0.44 + 0.27 * temple) + (random() - 0.5) * 0.06, eyeY + 0.19 + random() * 0.14 - temple * (0.7 + random() * 0.7)];
    const lift = 0.05 + random() * 0.035, first = pos.length / 3;
    for (let k = 0; k <= STEPS; k++) {
      const t = k / STEPS, x = from[0] + (to[0] - from[0]) * (temple > 0 ? Math.sin(t * Math.PI / 2) : t * t * 0.6 + t * 0.4), y = from[1] + (to[1] - from[1]) * t;
      const w = width * (1 - 0.97 * t ** 2.2), z = surface(x, y) + lift + 0.06 * Math.sin(Math.PI * Math.min(1, t * 1.1));
      pos.push(x - w, y, z - w * 0.4, x + w, y, z - w * 0.4);
      uv.push((n % 16) / 16, 1 - t, (n % 16 + 0.9) / 16, 1 - t);
      if (k < STEPS) { const a = first + k * 2; indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    }
  }
  const brow = face.reduce((a, b) => (Math.hypot(shape[a * 3], shape[a * 3 + 1] - eyeY - 0.5) < Math.hypot(shape[b * 3], shape[b * 3 + 1] - eyeY - 0.5) ? a : b));
  return { pos: Float32Array.from(pos), source: Uint32Array.from(pos.slice(0, pos.length / 3).keys()), uv, indices, morphs: {}, group: () => [[brow, 1]] };
}
const strands = () => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="128" height="64">${Array.from({ length: 16 }, (_, i) => { const l = 0.75 + ((i * 7) % 16) / 24; return `<rect x="${i * 8}" width="8" height="64" fill="rgb(${LOOK.hairColour.map((c) => Math.round(c * l))})"/>`; }).join("")}</svg>`)).png().toBuffer();
mesh("hair", item(LOOK.hair), await tint(`${LOOK.hair}.webp`, LOOK.hairColour.map((c) => c * 0.6), 1.2), { still: true, cutoff: 0.4, rough: 0.6 });
if (LOOK.fringe) mesh("hair_fringe", fringe(), await strands(), { still: true, doubleSided: true, rough: 0.42 });

g.buffers.push({ byteLength: size });
let head = Buffer.from(JSON.stringify(g)); head = Buffer.concat([head, Buffer.alloc((4 - (head.length % 4)) % 4, 0x20)]);
const u32 = (...v) => Buffer.from(new Uint32Array(v).buffer);
fs.writeFileSync(outFile, Buffer.concat([u32(0x46546c67, 2, 28 + head.length + size, head.length, 0x4e4f534a), head, u32(size, 0x004e4942), ...chunks]));
console.log("eyes at", BONES[3][2].map((x) => x.toFixed(3)).join(", "), "file", (fs.statSync(outFile).size / 1e6).toFixed(1), "MB");
