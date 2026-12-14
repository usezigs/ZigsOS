"""Render the wallet object set with Blender's bpy 5.3.1 in an isolated Python process.

From the project root run python scripts/render-wallet-objects.py web/assets/objects
Use a temporary output directory and pass 192 as a second argument for proofs.
"""
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector

dest = Path(sys.argv[1])
dest.mkdir(parents=True, exist_ok=True)
size = int(sys.argv[2]) if len(sys.argv) > 2 else 480
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.unit_settings.system = "METRIC"
sc.render.engine = "CYCLES"
sc.cycles.samples = 12 if size > 200 else 4
sc.cycles.use_denoising = True
sc.cycles.max_bounces = 5
sc.render.resolution_x = size
sc.render.resolution_y = size * 3 // 4
sc.render.resolution_percentage = 100
sc.render.film_transparent = True
sc.render.image_settings.file_format = "WEBP"
sc.render.image_settings.quality = 91
sc.render.image_settings.color_mode = "RGBA"
sc.view_settings.view_transform = "AgX"
sc.view_settings.look = "AgX - Medium High Contrast"
sc.world = bpy.data.worlds.new("Studio")
sc.world.color = (.23, .24, .28)


def aim(obj, pos):
    obj.location = pos
    obj.rotation_euler = (-Vector(pos)).to_track_quat("-Z", "Y").to_euler()


bpy.ops.object.camera_add()
sc.camera = bpy.context.object
sc.camera.data.type = "ORTHO"
aim(sc.camera, (4, -5, 11))


def strip(pos, width, height, power, color):
    bpy.ops.object.light_add(type="AREA")
    lamp = bpy.context.object
    aim(lamp, pos)
    lamp.data.shape = "RECTANGLE"
    lamp.data.size = width
    lamp.data.size_y = height
    lamp.data.energy = power
    lamp.data.color = color


strip((-4, 4, 5), 6, 2, 620, (1, .95, .88))
strip((5, 2, 1), 1, 6, 460, (.75, .86, 1))
strip((-3, -4, 1), 4, 1, 260, (.88, .91, 1))
strip((0, 3, -3), 5, 2, 540, (1, .93, .86))


def finish(name, rgb, metal=.75, rough=.23):
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    inputs = material.node_tree.nodes["Principled BSDF"].inputs
    inputs["Base Color"].default_value = (*rgb, 1)
    inputs["Metallic"].default_value = metal
    inputs["Roughness"].default_value = rough
    inputs["Coat Weight"].default_value = .35
    return material


black = finish("Carbon", (.032, .034, .047), .52, .31)
steel = finish("Titanium", (.18, .2, .25))
silver = finish("Platinum", (.74, .78, .82))
cream = finish("Ceramic", (.89, .85, .79), .21)
gold = finish("Amber", (.98, .46, .10))
rose = finish("Copper", (.92, .32, .16))
aqua = finish("Lagoon", (.075, .70, .62), .55)
blue = finish("Cobalt", (.16, .36, .98), .55)
iris = finish("Iris", (.49, .29, .98), .51)
pi = math.pi


def plate(points, z, depth, material, bevel=.04):
    mesh = bpy.data.meshes.new("Profile")
    n = len(points)
    faces = [list(reversed(range(n))), list(range(n, 2 * n))]
    for i in range(n):
        j = (i + 1) % n
        faces.append((i, j, j + n, i + n))
    mesh.from_pydata([(x, y, h) for h in (z - depth, z) for x, y in points], [], faces)
    obj = bpy.data.objects.new(material.name, mesh)
    sc.collection.objects.link(obj)
    mesh.materials.append(material)
    mod = obj.modifiers.new("Polished edges", "BEVEL")
    mod.width = min(bevel, depth * .49)
    mod.segments = 6
    mod.use_clamp_overlap = False
    mod.harden_normals = True
    obj.modifiers.new("Planar reflections", "WEIGHTED_NORMAL")


def arc(x, y, r, a=0, b=360, num=64):
    return [(x + r * math.cos(t), y + r * math.sin(t))
            for t in (math.radians(a + (b - a) * i / num) for i in range(num))]


def rect(x, y, w, h, z, d, mat, r=.14, bevel=.05):
    r = min(r, w * .49, h * .49)
    points = []
    for i, (sx, sy) in enumerate([(1, 1), (-1, 1), (-1, -1), (1, -1)]):
        points.extend(arc(x + sx * (w / 2 - r), y + sy * (h / 2 - r),
                          r, 90 * i, 90 * i + 99, 11))
    plate(points, z, d, mat, bevel)


def line(points, radius, mat, closed=False):
    data = bpy.data.curves.new("Inlay", "CURVE")
    data.dimensions = "3D"
    data.bevel_depth = radius
    data.bevel_resolution = 5
    data.use_fill_caps = True
    path = data.splines.new("POLY")
    path.points.add(len(points) - 1)
    for vertex, pos in zip(path.points, points):
        vertex.co = (*pos, 1)
    path.use_cyclic_u = closed
    sc.collection.objects.link(bpy.data.objects.new(mat.name, data))
    data.materials.append(mat)


def coin(x, y, z, r, mat):
    plate(arc(x, y, r), z, .24, mat)
    plate(arc(x, y, r * .88), z + .018, .06, mat, .018)
    line([(u, v, z + .02) for u, v in arc(x, y, r * .8)], .016, mat, True)


def portfolio():
    for x, y, count, mat in [(-.72, .42, 4, gold), (.72, .35, 3, silver), (0, -.77, 2, aqua)]:
        for i in range(count):
            coin(x, y, i * .26 - .38, .71, mat)


def earn():
    for i, mat in enumerate([steel, silver, gold]):
        h = .95 + i * .73
        rect(i * .83 - .83, h / 2 - 1.18, .74, h, .31, .75, mat, .17, .12)


def send():
    tip = (1.55, 1.23)
    plate([(-.52, -.11), (-.43, -1.02), tip], -.06, .16, steel)
    plate([(-1.72, .13), tip, (-.5, -.21)][::-1], .23, .24, silver)
    plate([(-.24, -.43), (.54, -1.44), tip], .24, .24, aqua)


def swap():
    for sign, mat in [(1, iris), (-1, silver)]:
        path = [(-1.41, .26), (.5, .26), (.5, -.04), (1.47, .6), (.5, 1.28),
                (.5, .95), (-1.41, .95)]
        plate([(sign * x, sign * y) for x, y in path], .21, .46, mat, .095)


def receipt():
    rect(-.22, .08, 1.94, 2.54, -.15, .29, blue, .25)
    rect(.06, -.07, 1.92, 2.48, .13, .22, cream, .2)
    for i, width in enumerate([.72, 1.31, 1.08, .83]):
        rect(-.59 + width / 2, .78 - i * .36, width, .13, .2, .1,
             blue if not i else steel)
    coin(.82, -.78, .52, .57, gold)


def activity():
    plate(arc(0, 0, 1.33), .07, .49, steel, .105)
    plate(arc(0, 0, 1.28), .19, .23, gold, .08)
    plate(arc(0, 0, 1.15), .22, .14, black)
    for x, y in arc(0, 0, .98, num=12):
        plate(arc(x, y, .047, num=20), .26, .06, silver, .012)
    line([(-.48, .5, .31), (0, 0, .31), (.59, .54, .31)], .071, cream)
    plate(arc(0, 0, .128), .43, .14, gold)


def approvals():
    for x, y, z, mat in [(-.64, .29, -.09, iris), (.56, -.19, .36, silver)]:
        rect(x, y, 1.46, 2.34, z, .32, mat, .29, .1)
        rect(x, y, 1.34, 2.22, z + .035, .11, black, .24)
        rect(x, y + .95, .46, .072, z + .059, .04, steel)
        rect(x, y - .92, .64, .05, z + .053, .03, silver)
        for i in (-1, 0, 1):
            plate(arc(x + i * .3, y, .085), z + .11, .09, mat)


def chat():
    for s, z, mat in [(1, -.17, silver), (-1, .36, aqua)]:
        x, y = -.45 * s, .42 * s
        rect(x, y, 2.38, 1.57, z, .43, mat, .48, .16)
        plate([(x - .8 * s, y - .47), (x - .82 * s, y - 1.13), (x - .01 * s, y - .62)][::s],
              z - .04, .31, mat, .06)
    for x in [.01, .45, .89]:
        plate(arc(x, -.42, .122), .42, .12, black)


def contacts():
    rect(.1, 0, 2.09, 2.57, -.17, .28, steel, .23)
    rect(.1, 0, 2.01, 2.49, .08, .3, cream, .21)
    rect(.1, 0, 2.09, 2.57, .27, .21, iris, .23)
    for y in [-.77, -.26, .26, .77]:
        line([(x, y, z) for x, z in arc(-.93, 0, .41)], .084, silver, True)
    plate(arc(.24, .34, .334), .39, .17, cream)
    rect(.24, -.43, 1.12, .57, .39, .17, cream, .28)


def security():
    shape = [(0, -1.52), (.6, -1.15), (1, -.67), (1.2, -.06), (1.2, .89),
             (0, 1.39), (-1.2, .89), (-1.2, -.06), (-1, -.67), (-.6, -1.15)]
    for s, z, mat in [(1, .12, silver), (.87, .21, steel), (.77, .31, blue)]:
        plate([(x * s, y * s) for x, y in shape], z, .32, mat, .074)
    plate(arc(0, .21, .23), .39, .1, black)
    rect(0, -.11, .21, .66, .38, .1, black)


def recovery():
    rect(0, -.1, 3, 1.93, -.28, .22, gold, .21)
    rect(-.85, .83, 1.3, .71, -.28, .22, gold, .17)
    rect(.12, .32, 2.33, 1.7, -.1, .16, silver)
    rect(.02, .13, 2.54, 1.7, .07, .17, cream)
    rect(0, -.28, 3, 1.67, .35, .28, gold, .24, .1)
    rect(.76, -.04, .81, .21, .4, .11, cream)


def sites():
    for t in range(0, 180, 36):
        a = math.radians(t)
        line([(x * math.cos(a), y, x * math.sin(a)) for x, y in arc(0, 0, 1.28)],
             .059, silver, True)
    for y in [-.67, 0, .67]:
        line([(x, y, z) for x, z in arc(0, 0, math.sqrt(1.28 ** 2 - y ** 2))],
             .081, blue, True)


for model in (chat, activity, contacts, approvals, security, recovery, sites,
              send, receipt, swap, earn, portfolio):
    model()
    roll = 0 if model in (earn, portfolio, sites) else (26 if model == send else 21)
    aim(sc.camera, (4, -5, 11))
    sc.camera.rotation_euler.rotate_axis("Z", math.radians(-roll))
    objects = [ob for ob in sc.objects if ob.type in {"MESH", "CURVE"}]
    bpy.context.view_layer.update()
    view = sc.camera.matrix_world.inverted()
    points = [view @ Vector(v.co[:3]) for obj in objects for v in
              (obj.data.vertices if obj.type == "MESH" else obj.data.splines[0].points)]
    bounds = [(min(axis), max(axis)) for axis in zip(*points)]
    w, h = [b - a for a, b in bounds[:2]]
    sc.camera.data.ortho_scale = max(w, h / .75) * 1.17
    sc.camera.data.shift_x, sc.camera.data.shift_y = [
        (a + b) / 2 / sc.camera.data.ortho_scale for a, b in bounds[:2]]
    sc.render.filepath = str((dest / (model.__name__ + ".webp")).resolve())
    bpy.ops.render.render(write_still=True)
    for obj in objects:
        bpy.data.objects.remove(obj, do_unlink=True)
