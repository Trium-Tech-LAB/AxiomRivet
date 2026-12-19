"""Models and renders the equipment drawings of the public site's landing page.

Run with Blender (5.3 or later), headless:

    blender -b --factory-startup --python objects.py -- OUT_DIR [NAME ...] [--samples N] [--size PX] [--spin FRAMES]

With --spin and no NAME, only the fan frames are rendered.

Each object is modelled from primitives as a matte moulded toy in its trade's hue (one hue in
three values, an off-white and an ink), lit by three area lights and rendered with Cycles on a
transparent background, without a floor shadow (the page adds a CSS drop shadow). Nothing is
loaded from outside. The site's files were rendered with `--samples 64 --size 800`, then
cropped to their visible pixels, scaled to 560 px on the longest side and saved as WebP
(quality 86) in ../public/art/.
"""

import math
import sys

import bmesh
import bpy
from mathutils import Vector

# ---------------------------------------------------------------- arguments

argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
OUT = argv[0] if argv else "/tmp/art3d/out"
names = [a for a in argv[1:] if not a.startswith("--") and not a.replace(".", "").isdigit()]
SAMPLES = int(argv[argv.index("--samples") + 1]) if "--samples" in argv else 128
SIZE = int(argv[argv.index("--size") + 1]) if "--size" in argv else 1000
# With --spin, the fan is also rendered as FRAMES frames of its blades turning by one blade pitch.
SPIN = int(argv[argv.index("--spin") + 1]) if "--spin" in argv else 0
BLADE_OFFSET = 0.0

# ---------------------------------------------------------------- palette


def srgb(hex_value):
    """A colour written in sRGB hex, as the linear RGBA Blender's nodes expect."""
    h = hex_value.lstrip("#")
    out = []
    for i in (0, 2, 4):
        c = int(h[i : i + 2], 16) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return (*out, 1.0)


_materials = {}


def material(name, hex_value, rough=0.7):
    key = (name, hex_value, rough)
    if key in _materials:
        return _materials[key]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = srgb(hex_value)
    p.inputs["Roughness"].default_value = rough
    _materials[key] = m
    return m


# One trade, one hue in three values (Tailwind 300/400/600, the cards being its 100), plus an
# off-white and an ink. Every surface is a matte moulded plastic: no metal, no glass.
HUE = {
    "sky": ("#7dd3fc", "#38bdf8", "#0284c7"),
    "amber": ("#fcd34d", "#fbbf24", "#d97706"),
    "violet": ("#c4b5fd", "#a78bfa", "#7c3aed"),
    "rose": ("#fda4af", "#fb7185", "#e11d48"),
    "teal": ("#5eead4", "#2dd4bf", "#0d9488"),
}


def tone(hue, value):
    """value: 3, 4 or 6, for the 300, 400 and 600 shades of the hue."""
    hex_value = HUE[hue][{3: 0, 4: 1, 6: 2}[value]]
    return material(f"{hue}{value}", hex_value, 0.7)


def white():
    return material("white", "#f5f5f4", 0.7)


def ink():
    return material("ink", "#191919", 0.7)


# ---------------------------------------------------------------- scene


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    _materials.clear()
    s = bpy.context.scene
    s.render.engine = "CYCLES"
    s.cycles.device = "CPU"
    s.cycles.samples = SAMPLES
    s.cycles.use_denoising = True
    s.cycles.max_bounces = 8
    s.render.film_transparent = True
    s.render.resolution_x = SIZE
    s.render.resolution_y = SIZE
    s.render.image_settings.file_format = "PNG"
    s.render.image_settings.color_mode = "RGBA"
    s.render.image_settings.color_depth = "8"
    s.view_settings.view_transform = "Khronos PBR Neutral"
    s.view_settings.look = "None"
    world = bpy.data.worlds.new("studio")
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs["Color"].default_value = srgb("#eef1f5")
    bg.inputs["Strength"].default_value = 0.5
    s.world = world


def finalize(obj, mat, bevel=0.0, segments=4, smooth=True):
    """Assigns the material, softens edges with a bevel and smooths shading."""
    if mat is not None:
        obj.data.materials.clear()
        obj.data.materials.append(mat)
    if bevel > 0:
        mod = obj.modifiers.new("bevel", "BEVEL")
        mod.width = bevel
        mod.segments = segments
        mod.limit_method = "ANGLE"
        mod.harden_normals = False
    if smooth:
        bpy.context.view_layer.objects.active = obj
        for o in bpy.context.selected_objects:
            o.select_set(False)
        obj.select_set(True)
        bpy.ops.object.shade_auto_smooth(angle=math.radians(35))
    return obj


def box(name, size, loc=(0, 0, 0), rot=(0, 0, 0), mat=None, bevel=0.02):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc, rotation=rot)
    o = bpy.context.active_object
    o.name = name
    o.scale = size
    bpy.ops.object.transform_apply(scale=True)
    return finalize(o, mat, bevel)


def cylinder(name, r, depth, loc=(0, 0, 0), rot=(0, 0, 0), mat=None, verts=64, bevel=0.01):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=r, depth=depth, location=loc, rotation=rot)
    o = bpy.context.active_object
    o.name = name
    return finalize(o, mat, bevel)


def sphere(name, r, loc=(0, 0, 0), mat=None, scale=(1, 1, 1)):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=64, ring_count=32, radius=r, location=loc)
    o = bpy.context.active_object
    o.name = name
    o.scale = scale
    bpy.ops.object.transform_apply(scale=True)
    o.data.shade_smooth()
    o.data.materials.append(mat)
    return o


def tube(name, size, length, thickness, loc=(0, 0, 0), rot=(0, 0, 0), mat=None, round_r=None, bevel=0.03, inner=None):
    """An open-ended hollow section along local X: rectangular (size=(w, h)) or round (round_r)."""
    if round_r is not None:
        bpy.ops.mesh.primitive_cylinder_add(vertices=96, radius=round_r, depth=length, location=(0, 0, 0), rotation=(0, math.pi / 2, 0))
    else:
        bpy.ops.mesh.primitive_cube_add(size=1)
        bpy.context.active_object.scale = (length, size[0], size[1])
    o = bpy.context.active_object
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bm = bmesh.new()
    bm.from_mesh(o.data)
    ends = [f for f in bm.faces if abs(f.normal.x) > 0.99]
    bmesh.ops.delete(bm, geom=ends, context="FACES")
    bm.to_mesh(o.data)
    bm.free()
    sol = o.modifiers.new("wall", "SOLIDIFY")
    sol.thickness = thickness
    sol.offset = -1
    o.name = name
    o.location = loc
    o.rotation_euler = rot
    finalize(o, mat, bevel)
    if inner is not None:
        o.data.materials.append(inner)
        sol.material_offset = 1
    return o


def curve_tube(name, points, radius, mat, closed=False):
    data = bpy.data.curves.new(name, "CURVE")
    data.dimensions = "3D"
    data.bevel_depth = radius
    data.bevel_resolution = 6
    data.use_fill_caps = True
    spline = data.splines.new("BEZIER")
    spline.bezier_points.add(len(points) - 1)
    for bp, p in zip(spline.bezier_points, points):
        bp.co = p
        bp.handle_left_type = "AUTO"
        bp.handle_right_type = "AUTO"
    spline.use_cyclic_u = closed
    o = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(o)
    data.materials.append(mat)
    return o


def group(objs, rot=(0, 0, 0), loc=(0, 0, 0)):
    root = bpy.data.objects.new("root", None)
    bpy.context.collection.objects.link(root)
    for o in objs:
        o.parent = root
    root.rotation_euler = rot
    root.location = loc
    return root


# ---------------------------------------------------------------- the objects


def make_duct():
    """A rectangular duct with flanged ends and an open round branch on top."""
    sky = "sky"
    parts = []
    L, W, H = 1.7, 0.9, 0.55
    parts.append(tube("duct", (W, H), L, 0.05, mat=tone(sky, 3), inner=tone(sky, 6)))
    for x in (-L / 2 + 0.06, L / 2 - 0.06):
        parts.append(tube("flange", (W + 0.16, H + 0.16), 0.12, 0.1, loc=(x, 0, 0), mat=tone(sky, 6), bevel=0.03))
    parts.append(tube("spigot", None, 0.42, 0.05, loc=(0, 0, H / 2 + 0.2), rot=(0, math.pi / 2, 0), round_r=0.22, mat=tone(sky, 4), inner=tone(sky, 6)))
    parts.append(cylinder("collar", 0.29, 0.07, loc=(0, 0, H / 2 + 0.03), mat=tone(sky, 6), bevel=0.03))
    return group(parts, rot=(0, 0, math.radians(-8)))


def make_fan():
    """An axial fan in its ring, five paddles, on two feet."""
    parts = []
    R = 0.62
    parts.append(tube("casing", None, 0.55, 0.09, round_r=R, mat=tone("sky", 4), inner=tone("sky", 6)))
    for x in (-0.27, 0.27):
        parts.append(tube("lip", None, 0.08, 0.1, loc=(x, 0, 0), round_r=R + 0.07, mat=tone("sky", 6), bevel=0.03))
    parts.append(sphere("hub", 0.17, loc=(0.12, 0, 0), mat=white(), scale=(1.1, 1, 1)))
    parts.append(cylinder("hubring", 0.17, 0.22, loc=(0.0, 0, 0), rot=(0, math.pi / 2, 0), mat=white(), bevel=0.03))
    for i in range(5):
        a = i * math.tau / 5
        bpy.ops.mesh.primitive_cube_add(size=1)
        b = bpy.context.active_object
        b.scale = (0.07, 0.36, 0.4)
        bpy.ops.object.transform_apply(scale=True)
        b.location = (0.0, 0, 0.35)
        bpy.ops.object.transform_apply(location=True)
        b.rotation_mode = "ZYX"
        b.rotation_euler = (a + BLADE_OFFSET, 0, math.radians(35))
        finalize(b, white(), 0.03)
        parts.append(b)
    for x in (-0.18, 0.18):
        parts.append(box("foot", (0.14, 0.9, 0.14), loc=(x, 0, -R - 0.16), mat=tone("sky", 6), bevel=0.05))
        for y in (0.28, -0.28):
            parts.append(box("leg", (0.12, 0.12, 0.16), loc=(x, y, -R - 0.05), mat=tone("sky", 6), bevel=0.04))
    return group(parts, rot=(0, 0, math.radians(-30)))


def make_sprinkler():
    """A pendent sprinkler head: pipe stub, hex boss, frame, bulb, deflector."""
    parts = []
    parts.append(cylinder("stub", 0.2, 0.32, loc=(0, 0, 0.78), mat=tone("rose", 4), bevel=0.04))
    parts.append(cylinder("stubrim", 0.24, 0.08, loc=(0, 0, 0.96), mat=tone("rose", 4), bevel=0.03))
    parts.append(cylinder("hex", 0.26, 0.16, loc=(0, 0, 0.56), mat=tone("rose", 6), verts=6, bevel=0.04))
    for side in (-1, 1):
        parts.append(
            curve_tube(
                "arm",
                [(0, side * 0.17, 0.48), (0, side * 0.26, 0.28), (0, side * 0.15, 0.06), (0, side * 0.05, -0.02)],
                0.07,
                white(),
            )
        )
    parts.append(cylinder("knuckle", 0.09, 0.1, loc=(0, 0, -0.03), mat=white(), bevel=0.03))
    parts.append(cylinder("deflector", 0.42, 0.07, loc=(0, 0, -0.1), mat=white(), verts=96, bevel=0.025))
    deflector = parts[-1]
    for i in range(8):
        a = i * math.tau / 8 + math.tau / 16
        bpy.ops.mesh.primitive_cube_add(size=1, location=(0.42 * math.cos(a), 0.42 * math.sin(a), -0.1), rotation=(0, 0, a))
        n = bpy.context.active_object
        n.scale = (0.2, 0.12, 0.2)
        n.hide_render = True
        mod = deflector.modifiers.new(f"notch{i}", "BOOLEAN")
        mod.operation = "DIFFERENCE"
        mod.object = n
    deflector.modifiers.move(0, len(deflector.modifiers) - 1)
    parts.append(sphere("bulb", 0.11, loc=(0, 0, 0.23), mat=material("bulb", HUE["rose"][2], 0.25), scale=(1, 1, 2.0)))
    return group(parts, rot=(0, 0, math.radians(-50)))


def make_valve():
    """A ball valve with its lever, between two short pipe ends."""
    parts = []
    parts.append(sphere("body", 0.38, mat=tone("teal", 4), scale=(1.15, 1, 1)))
    for x in (-1, 1):
        parts.append(cylinder("neck", 0.26, 0.3, loc=(x * 0.45, 0, 0), rot=(0, math.pi / 2, 0), mat=tone("teal", 4), bevel=0.04))
        parts.append(cylinder("nut", 0.32, 0.22, loc=(x * 0.68, 0, 0), rot=(0, math.pi / 2, 0), mat=tone("teal", 6), verts=6, bevel=0.05))
        parts.append(cylinder("pipe", 0.21, 0.35, loc=(x * 0.95, 0, 0), rot=(0, math.pi / 2, 0), mat=tone("teal", 3), bevel=0.05))
    parts.append(cylinder("stem", 0.11, 0.24, loc=(0, 0, 0.44), mat=tone("teal", 6), bevel=0.03))
    parts.append(box("lever", (1.1, 0.24, 0.14), loc=(0.45, 0, 0.6), rot=(0, math.radians(-5), 0), mat=ink(), bevel=0.06))
    return group(parts, rot=(0, 0, math.radians(-25)))


def make_damper():
    """A rectangular damper: casing, three louvres, actuator."""
    parts = []
    W, H, D = 1.1, 0.8, 0.55
    parts.append(tube("casing", (W, H), D, 0.05, rot=(0, 0, math.pi / 2), mat=tone("sky", 3), inner=tone("sky", 6)))
    for y in (-D / 2 + 0.06, D / 2 - 0.06):
        parts.append(tube("flange", (W + 0.16, H + 0.16), 0.1, 0.1, loc=(0, y, 0), rot=(0, 0, math.pi / 2), mat=tone("sky", 6), bevel=0.03))
    for z in (-H / 3 + 0.02, 0.0, H / 3 - 0.02):
        parts.append(box("louvre", (W - 0.14, 0.08, H / 3 - 0.02), loc=(0, 0, z), rot=(math.radians(-35), 0, 0), mat=white(), bevel=0.03))
    parts.append(box("actuator", (0.24, 0.42, 0.52), loc=(W / 2 + 0.2, 0, 0.04), mat=tone("sky", 6), bevel=0.07))
    parts.append(cylinder("hub", 0.09, 0.1, loc=(W / 2 + 0.05, 0, 0), rot=(0, math.pi / 2, 0), mat=ink(), bevel=0.03))
    return group(parts, rot=(0, 0, math.radians(-15)))


def make_tray():
    """A solid U cable tray carrying three cables that leave at one end."""
    parts = []
    L, W, wall, side = 1.8, 1.0, 0.06, 0.3
    parts.append(box("bottom", (L, W, wall), loc=(0, 0, 0), mat=tone("amber", 4), bevel=0.025))
    for y in (-1, 1):
        parts.append(box("side", (L, wall, side), loc=(0, y * (W / 2 - wall / 2), side / 2 - wall / 2), mat=tone("amber", 4), bevel=0.025))
        parts.append(box("lip", (L, 0.12, wall), loc=(0, y * (W / 2 - 0.03), side - wall / 2), mat=tone("amber", 3), bevel=0.025))
    r = 0.1
    z = wall / 2 + r
    for y, m in ((-0.24, ink()), (0.0, white()), (0.24, tone("amber", 6))):
        parts.append(
            curve_tube("cable", [(-L / 2 + 0.5, y, z), (0, y, z), (L / 2 - 0.1, y, z), (L / 2 + 0.25, y * 1.2, z - 0.05), (L / 2 + 0.4, y * 1.5, z - 0.45)], r, m)
        )
    return group(parts, rot=(0, 0, math.radians(-20)))


def make_detector():
    """An optical smoke detector on its base, dome up."""
    parts = []
    parts.append(cylinder("base", 0.62, 0.12, loc=(0, 0, 0), mat=white(), verts=96, bevel=0.05))
    parts.append(cylinder("body", 0.52, 0.22, loc=(0, 0, 0.16), mat=tone("violet", 3), verts=96, bevel=0.07))
    parts.append(cylinder("chamber", 0.36, 0.18, loc=(0, 0, 0.35), mat=tone("violet", 6), verts=96, bevel=0.03))
    for i in range(8):
        a = i * math.tau / 8
        parts.append(box("slot", (0.06, 0.16, 0.12), loc=(0.36 * math.cos(a), 0.36 * math.sin(a), 0.35), rot=(0, 0, a), mat=ink(), bevel=0.02))
    parts.append(cylinder("cap", 0.39, 0.07, loc=(0, 0, 0.47), mat=white(), verts=96, bevel=0.03))
    parts.append(sphere("dome", 0.22, loc=(0, 0, 0.5), mat=white(), scale=(1, 1, 0.4)))
    parts.append(sphere("led", 0.07, loc=(0.46, -0.16, 0.2), mat=material("led", HUE["rose"][2], 0.4), scale=(1, 1, 0.7)))
    return group(parts, rot=(0, 0, math.radians(10)))


MAKERS = {
    "duct": make_duct,
    "fan": make_fan,
    "sprinkler": make_sprinkler,
    "valve": make_valve,
    "damper": make_damper,
    "tray": make_tray,
    "detector": make_detector,
}

# ---------------------------------------------------------------- lights, camera, render


def bounds(objs):
    pts = []
    deps = bpy.context.evaluated_depsgraph_get()
    for o in objs:
        if o.type not in {"MESH", "CURVE"} or o.hide_render:
            continue
        ev = o.evaluated_get(deps)
        mesh = ev.to_mesh()
        pts.extend(ev.matrix_world @ v.co for v in mesh.vertices)
        ev.to_mesh_clear()
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    return lo, hi, pts


def light(name, kind, loc, energy, size, color="#ffffff"):
    data = bpy.data.lights.new(name, kind)
    data.energy = energy
    data.color = srgb(color)[:3]
    if kind == "AREA":
        data.shape = "DISK"
        data.size = size
    o = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(o)
    o.location = loc
    direction = -Vector(loc)
    o.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    return o


def stage():
    bpy.context.view_layer.update()
    objs = [o for o in bpy.context.scene.objects]
    lo, hi, pts = bounds(objs)
    centre = (lo + hi) / 2
    # Camera: orthographic, 35 degrees above the horizon, a quarter turn to the side.
    cam_data = bpy.data.cameras.new("cam")
    cam_data.type = "ORTHO"
    cam = bpy.data.objects.new("cam", cam_data)
    bpy.context.collection.objects.link(cam)
    elev, azim = math.radians(32), math.radians(40)
    d = 12
    cam.location = centre + Vector((d * math.cos(elev) * math.sin(azim), -d * math.cos(elev) * math.cos(azim), d * math.sin(elev)))
    cam.rotation_euler = (centre - cam.location).to_track_quat("-Z", "Y").to_euler()
    bpy.context.scene.camera = cam
    bpy.context.view_layer.update()
    inv = cam.matrix_world.inverted()
    local = [inv @ p for p in pts]
    w = max(p.x for p in local) - min(p.x for p in local)
    h = max(p.y for p in local) - min(p.y for p in local)
    cx = (max(p.x for p in local) + min(p.x for p in local)) / 2
    cy = (max(p.y for p in local) + min(p.y for p in local)) / 2
    cam_data.ortho_scale = max(w, h) * 1.06
    cam_data.shift_x = cx / cam_data.ortho_scale
    cam_data.shift_y = cy / cam_data.ortho_scale
    # Studio: a smallish key from the upper left, a weak fill, a strong rim from behind.
    span = max((hi - lo).length, 1.0)
    k = span * span / 4
    light("key", "AREA", centre + Vector((-5, -4, 7)) * span / 2, 850 * k, 3 * span / 2, "#fff8f0")
    light("fill", "AREA", centre + Vector((6, -3, 3)) * span / 2, 110 * k, 6 * span / 2, "#f0f5ff")
    light("rim", "AREA", centre + Vector((3, 6, 4)) * span / 2, 600 * k, 2 * span / 2, "#ffffff")


def render(name, out_name=None):
    reset()
    MAKERS[name]()
    stage()
    bpy.context.scene.render.filepath = f"{OUT}/{out_name or name}.png"
    bpy.ops.render.render(write_still=True)
    print(f"rendered {out_name or name}")


for n in names or ([] if SPIN else list(MAKERS)):
    render(n)
if SPIN:
    # Five blades: one pitch is a fifth of a turn, so the last frame loops back to the first.
    for k in range(SPIN):
        BLADE_OFFSET = k * (math.tau / 5) / SPIN
        render("fan", f"fan-spin-{k:02d}")
