# Makes the small copies the web page shows, from the full exports:
#   python web_assets.py <exports folder>
# writes <exports>/web/:
#   board.glb.gz     the 3D board, light enough for a web page (from smart_hat_shield.glb, see below)
#   board.glb.js     the same file written as text inside a small script, for the page opened from the disk:
#                    there a browser refuses to fetch a file but still runs a <script src> (src/pcb.js)
#   board.webp       a 3D picture of the board, shown while the 3D model loads or where it cannot run
# (the schematic is not copied: the page links to its PDF)
# Needs Python 3.11+ with numpy and Pillow.
#
# KiCad's GLB keeps every face of every part as its own piece: 11,768 pieces, 7.8 MB of geometry. A browser
# would draw each piece on its own (thousands of draw calls). Here every part is moved to its place on the
# board, all faces with the same material become one piece (25 in all), equal corners are joined, and the
# numbers are stored small (KHR_mesh_quantization: positions as 16-bit integers, about 3 micrometres apart
# on this board; normals as 8-bit). three.js reads that format as it is. Then the file is gzip-compressed;
# the page unpacks it with the browser's own DecompressionStream.
import base64
import gzip
import json
import os
import struct
import sys

import numpy as np
from PIL import Image

out = sys.argv[1]
web = os.path.join(out, "web")
os.makedirs(web, exist_ok=True)

# ---------------------------------------------------------------- read the GLB (JSON chunk + binary chunk)
data = open(os.path.join(out, "smart_hat_shield.glb"), "rb").read()
json_len = struct.unpack_from("<I", data, 12)[0]
g = json.loads(data[20:20 + json_len])
bin_at = 20 + json_len
bin_len = struct.unpack_from("<I", data, bin_at)[0]
blob = memoryview(data)[bin_at + 8:bin_at + 8 + bin_len]
DTYPE = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
WIDTH = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}


def read(i):
    """one accessor as a numpy array (count x width)"""
    a = g["accessors"][i]
    v = g["bufferViews"][a["bufferView"]]
    dt, n = np.dtype(DTYPE[a["componentType"]]), WIDTH[a["type"]]
    start = v.get("byteOffset", 0) + a.get("byteOffset", 0)
    stride = v.get("byteStride", 0) or dt.itemsize * n
    rows = np.ndarray((a["count"], n), dtype=dt, buffer=blob, offset=start, strides=(stride, dt.itemsize))
    return rows.copy()


def local(node):
    """a node's 4x4 transform (glTF: matrix, or translation * rotation * scale)"""
    if "matrix" in node:
        return np.array(node["matrix"], dtype=np.float64).reshape(4, 4).T
    x, y, z, w = node.get("rotation", [0, 0, 0, 1])
    r = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                  [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                  [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
    m = np.eye(4)
    m[:3, :3] = r * np.array(node.get("scale", [1, 1, 1]))
    m[:3, 3] = node.get("translation", [0, 0, 0])
    return m


# ---------------------------------------------------------------- every face, in board coordinates, by material
groups = {}  # material index -> [positions, normals, indices] lists


def walk(i, parent):
    node = g["nodes"][i]
    m = parent @ local(node)
    if "mesh" in node:
        nrm_m = np.linalg.inv(m[:3, :3]).T
        for p in g["meshes"][node["mesh"]]["primitives"]:
            pos = read(p["attributes"]["POSITION"]).astype(np.float64) @ m[:3, :3].T + m[:3, 3]
            nrm = read(p["attributes"]["NORMAL"]).astype(np.float64) @ nrm_m.T
            nrm /= np.maximum(np.linalg.norm(nrm, axis=1, keepdims=True), 1e-12)
            idx = read(p["indices"]).ravel().astype(np.int64) if "indices" in p else np.arange(len(pos))
            grp = groups.setdefault(p.get("material", -1), [[], [], [], 0])
            grp[0].append(pos); grp[1].append(nrm); grp[2].append(idx + grp[3]); grp[3] += len(pos)
    for c in node.get("children", []):
        walk(c, m)


for root in g["scenes"][g.get("scene", 0)]["nodes"]:
    walk(root, np.eye(4))

# one grid for all positions: 65,535 steps across the board's box, centred on the board
allpos = np.concatenate([np.concatenate(v[0]) for v in groups.values()])
lo, hi = allpos.min(axis=0), allpos.max(axis=0)
centre = (lo + hi) / 2
step = (hi - lo) / 65534.0
step[step == 0] = 1e-9

bin_out = bytearray()
views, accessors, prims = [], [], []


def add(arr, target, comp, typ, normalized=False, minmax=False, stride=None):
    while len(bin_out) % 4:
        bin_out.append(0)
    view = {"buffer": 0, "byteOffset": len(bin_out), "byteLength": arr.nbytes}
    if target:
        view["target"] = target
    if stride:
        view["byteStride"] = stride
    bin_out.extend(arr.tobytes())
    views.append(view)
    acc = {"bufferView": len(views) - 1, "componentType": comp, "count": int(arr.shape[0]), "type": typ}
    if normalized:
        acc["normalized"] = True
    if minmax:
        acc["min"] = [int(x) for x in arr[:, :3].min(axis=0)]
        acc["max"] = [int(x) for x in arr[:, :3].max(axis=0)]
    accessors.append(acc)
    return len(accessors) - 1


verts = tris = 0
for mat, (pos_l, nrm_l, idx_l, _) in sorted(groups.items()):
    q = np.round((np.concatenate(pos_l) - centre) / step).astype(np.int16)
    n = np.round(np.concatenate(nrm_l) * 127).astype(np.int8)
    idx = np.concatenate(idx_l)
    # join corners that are the same after rounding (same place, same normal)
    key = np.concatenate([q.view(np.uint16).astype(np.uint64), n.view(np.uint8).astype(np.uint64)], axis=1)
    uniq, first, inverse = np.unique(key, axis=0, return_index=True, return_inverse=True)
    q, n, idx = q[first], n[first], inverse.ravel()[idx]
    tri = idx.reshape(-1, 3)
    tri = tri[(tri[:, 0] != tri[:, 1]) & (tri[:, 1] != tri[:, 2]) & (tri[:, 0] != tri[:, 2])]   # drop flat ones
    q4 = np.zeros((len(q), 4), np.int16); q4[:, :3] = q          # 16-bit xyz + 1 padding: 8 bytes a corner
    n4 = np.zeros((len(n), 4), np.int8); n4[:, :3] = n           # 8-bit xyz + 1 padding: 4 bytes a corner
    a_pos = add(q4, 34962, 5122, "VEC3", minmax=True, stride=8)
    a_nrm = add(n4, 34962, 5120, "VEC3", normalized=True, stride=4)
    wide = len(q) > 65535
    a_idx = add(tri.astype(np.uint32 if wide else np.uint16).reshape(-1, 1), 34963, 5125 if wide else 5123, "SCALAR")
    prim = {"attributes": {"POSITION": a_pos, "NORMAL": a_nrm}, "indices": a_idx, "mode": 4}
    if mat >= 0:
        prim["material"] = mat
    prims.append(prim)
    verts += len(q); tris += len(tri)

# The parts' colours come from their STEP models as a colour alone, and glTF then reads them as rough metal
# (its default), which a web viewer draws dark. Give those plastic's look, and the gold of the pins a metal one.
# (The board's own copper, pads, solder mask and silkscreen already say what they are.)
mats = []
for m in g.get("materials", []):
    m = json.loads(json.dumps(m))
    pbr = m.setdefault("pbrMetallicRoughness", {})
    if "metallicFactor" not in pbr:
        r, gr, b = pbr.get("baseColorFactor", [1, 1, 1, 1])[:3]
        gold = r > 0.6 and 0.4 < gr < 0.55 and b < 0.25
        pbr["metallicFactor"], pbr["roughnessFactor"] = (0.8, 0.35) if gold else (0.0, 0.55)
    mats.append(m)

doc = {
    "asset": {"version": "2.0", "generator": "web_assets.py (from KiCad 10 GLB)"},
    "extensionsUsed": ["KHR_mesh_quantization"], "extensionsRequired": ["KHR_mesh_quantization"],
    "scene": 0, "scenes": [{"nodes": [0]}],
    # the node turns the 16-bit grid back into metres, with the board's centre at 0,0,0
    "nodes": [{"name": "smart_hat_shield", "mesh": 0, "scale": [float(s) for s in step], "translation": [0.0, 0.0, 0.0]}],
    "meshes": [{"name": "board", "primitives": prims}],
    "materials": mats,
    "buffers": [{"byteLength": len(bin_out)}], "bufferViews": views, "accessors": accessors,
}
j = json.dumps(doc, separators=(",", ":")).encode()
j += b" " * (-len(j) % 4)
while len(bin_out) % 4:
    bin_out.append(0)
glb = struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(j) + 8 + len(bin_out)) + struct.pack("<II", len(j), 0x4E4F534A) + j \
    + struct.pack("<II", len(bin_out), 0x004E4942) + bytes(bin_out)
gz = gzip.compress(glb, 9, mtime=0)
open(os.path.join(web, "board.glb.gz"), "wb").write(gz)
# the same bytes as base64 text (letters, digits, + / =), so they fit between quotes in a script
with open(os.path.join(web, "board.glb.js"), "w", encoding="ascii", newline="\n") as f:
    f.write("// Made by pcb/scripts/web_assets.py: board.glb.gz as base64 text. client/index.html loads this script\n"
            "// when it is opened from the disk, where a browser refuses to fetch a file.\n"
            'window.SMART_HAT_BOARD = "%s";\n' % base64.b64encode(gz).decode())
print("board.glb.gz: %d pieces, %d corners, %d triangles; %.1f MB GLB -> %.1f MB -> %.1f MB gzip"
      % (len(prims), verts, tris, len(data) / 1e6, len(glb) / 1e6, len(gz) / 1e6))

# ---------------------------------------------------------------- pictures
img = Image.open(os.path.join(out, "smart_hat_shield_3d_iso.png"))
img.thumbnail((1400, 1400))
img.save(os.path.join(web, "board.webp"), quality=82, method=6)
w, h = Image.open(os.path.join(web, "board.webp")).size
print("board.webp: %dx%d, %.0f kB" % (w, h, os.path.getsize(os.path.join(web, "board.webp")) / 1024))
