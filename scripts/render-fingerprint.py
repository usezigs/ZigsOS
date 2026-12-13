"""Rebuild the Zigs sculpture from web/logo.png using a temporary modeling environment.

Run from the repository root with Python 3.13, bpy 5.3.1, numpy 2.5.5 and
opencv-python-headless 5.1.0.95. No Blender install or add-on at runtime.
Render a small preview with a pixel size argument. The default 1024px export
writes the paired still and browser geometry into a supplied output folder.
"""

import math
import sys
from pathlib import Path

import bpy
import cv2 as cv
import numpy as np
from mathutils import Vector
from mathutils.geometry import tessellate_polygon

src = Path("web/logo.png")
out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
n = int(sys.argv[2]) if len(sys.argv) > 2 else 1024
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.unit_settings.system = "METRIC"
sc.render.engine = "CYCLES"
sc.cycles.samples = 10 if n <= 512 else 36
sc.cycles.use_denoising = True
sc.cycles.max_bounces = 6
sc.render.resolution_x = sc.render.resolution_y = n
sc.render.resolution_percentage = 100
sc.render.film_transparent = True
sc.render.image_settings.file_format = "WEBP"
sc.render.image_settings.quality = 89
sc.render.image_settings.color_mode = "RGBA"
sc.view_settings.view_transform = "AgX"
sc.view_settings.look = "AgX - Medium High Contrast"
sc.world = bpy.data.worlds.new("Graphite surround")
sc.world.color = (0.125, 0.14, 0.17)


def link(name, data):
    o = bpy.data.objects.new(name, data)
    sc.collection.objects.link(o)
    return o


cam = link("Front elevation", bpy.data.cameras.new("Studio orthographic"))
cam.data.type = "ORTHO"
cam.data.ortho_scale = 12.8
cam.location = (0, 0, 24)
sc.camera = cam


def light(name, xyz, w, h, energy, rgb, roll):
    lamp = bpy.data.lights.new(name, "AREA")
    lamp.shape = "RECTANGLE"
    lamp.size = w
    lamp.size_y = h
    lamp.energy = energy
    lamp.color = rgb
    lamp.spread = math.pi
    ob = link(name, lamp)
    ob.location = xyz
    ob.rotation_euler = Vector([-v for v in xyz]).to_track_quat("-Z", "Y").to_euler()
    ob.rotation_euler.rotate_axis("Z", roll)


light("Silk key", (-4.8, 5.2, 10), 12, 2.7, 1400, (1, 0.957, 0.90), 0.43)
light("Pearl strip", (3.7, 1.3, 9), 9, 1.15, 850, (0.94, 0.97, 1), -0.24)
light("Silver card", (-2.2, -4, 9), 9, 1.95, 800, (0.82, 0.9, 1), 0.43)
light("Rim left", (-10, -2, 1.4), 12, 2.4, 1700, (0.72, 0.84, 1), 0.22)
light("Rim right", (10, 6, -1), 14, 3, 2000, (1, 0.89, 0.73), -0.13)
light("Step", (0.1, -11, 0), 10, 1.3, 1300, (0.92, 0.94, 1), 0.14)
light("Crown", (0, 12, 5), 10, 1.8, 2150, (1, 0.86, 0.66), 0.41)
light("Silk paper", (-1.3, 1.45, 12), 2.3, 4, 125, (1, 0.93, 0.84), 0.1)


def metal(name, color, rough):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes.get("Principled BSDF")
    p.inputs["Base Color"].default_value = (*color, 1)
    p.inputs["Metallic"].default_value = 1
    p.inputs["Roughness"].default_value = rough
    return m


mats = [
    metal("Palladium", (0.77, 0.765, 0.74), 0.185),
    metal("Bright edge", (0.94, 0.93, 0.91), 0.135),
    metal("Ruthenium", (0.205, 0.215, 0.23), 0.18),
    metal("Champagne", (1, 0.42, 0.055), 0.20),
]
mask = cv.imread(str(src), -1)[:, :, 3]
contours, _ = cv.findContours(
    (mask > 128).astype("uint8"), cv.RETR_EXTERNAL, cv.CHAIN_APPROX_NONE
)
assert len(contours) == 23
allparts = []
for i, path in enumerate(contours):
    xy = path[:, 0, :].astype(float)
    xy = sum(np.roll(xy, j, axis=0) for j in range(-5, 6)) / 11
    xy = cv.approxPolyDP(xy.astype("float32"), 0.48, True)[:, 0, :].astype(float)
    xy = (xy - 499.5) * np.array([0.01, -0.01])
    # Correct for the raster contour's half-pixel inset.
    t1 = xy - np.roll(xy, 1, axis=0)
    t1 /= np.linalg.norm(t1, axis=1)[:, None]
    t = t1 + np.roll(t1, -1, axis=0)
    perp = np.stack([-t[:, 1], t[:, 0]], axis=1) / np.linalg.norm(t, axis=1)[:, None]
    gold = cv.boundingRect(path)[1] == 89
    # Crown, fine polished shoulder, satin body, reveal line and secondary chamfer.
    rings = [
        (0.049, 0, 0),
        (0.025, -0.006, 0),
        (0.012, -0.025, 1),
        (-0.003, -0.06, 1),
        (-0.003, -0.168, 2),
        (0.013, -0.179, 1),
        (0.013, -0.204, 2),
        (-0.002, -0.215, 1),
        (-0.002, -0.29, 2),
        (0.018, -0.32, 1),
    ]
    N = len(xy)
    verts = []
    faces = []
    roles = []
    for j, (inset, depth, role) in enumerate(rings):
        for x, y in xy + perp * inset:
            z = 0.68 - 0.044 * (x + 0.48) ** 2 - 0.021 * y * y + depth
            verts.append((x - 0.33 * z, y + 0.41 * z - 0.06, z))
        if j:
            for a in range(N):
                b = (a + 1) % N
                faces.append(((j - 1) * N + a, j * N + a, j * N + b, (j - 1) * N + b))
                roles.append(role)
    poly = [Vector((x, y, 0.0)) for x, y in xy + perp * rings[0][0]]
    tris = tessellate_polygon([poly])
    for tri in tris:
        faces.append(tri)
        roles.append(0)
        faces.append(tuple((len(rings) - 1) * N + k for k in reversed(tri)))
        roles.append(2)
    mesh = bpy.data.meshes.new("Crowned ridge")
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    o = link("Inlay" if gold else "Flute %02d" % i, mesh)
    for mat in mats:
        mesh.materials.append(mat)
    for p, idx in zip(mesh.polygons, roles):
        p.material_index = 3 if gold and idx != 2 else idx
        p.use_smooth = True
    allparts.append(
        [
            [int(round(c * 1000)) for pt in xy for c in pt],
            [k for tri in tris for k in tri],
        ]
    )
print("Points", sum(len(p[0]) // 2 for p in allparts), flush=True)

if n == 1024:
    lines = [
        "// Generated from web/logo.png by scripts/render-fingerprint.py.",
        "// Each ridge contains planar coordinates in thousandths and crown triangles.",
        "export const ridges = [",
    ]
    for part in allparts:
        lines.append("  [")
        for values in part:
            lines.append("    [")
            for start in range(0, len(values), 14):
                lines.append(
                    "      " + ",".join(map(str, values[start : start + 14])) + ","
                )
            lines.append("    ],")
        lines.append("  ],")
    lines.append("];")
    (out / "fingerprint-mesh.js").write_text("\n".join(lines) + "\n")
sc.render.filepath = str(out / ("fingerprint.webp" if n == 1024 else "preview.webp"))
bpy.ops.render.render(write_still=True)
