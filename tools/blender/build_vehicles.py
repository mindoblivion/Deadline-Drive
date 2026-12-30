"""Deadline Drive - procedural stylised low-poly vehicle generator ("Season 01: Dustfall").

Run headless (Blender 4.2+):
    blender -b --factory-startup --python tools/blender/build_vehicles.py -- [types...] [--no-render] [--samples N]

For each chassis type in vehicle_specs.json it builds a hierarchy matching the runtime rig in
src/vehicles.js, bakes AO into vertex colours (Cycles), exports an uncompressed GLB to
tools/blender/build/<type>.glb and renders preview PNGs to tools/blender/build/previews/.
Then run `node tools/blender/compress.mjs` to meshopt-compress into app/src/main/assets/game/models/.

Node contract (see docs/ART-PIPELINE.md):
  VehicleRoot_<type>            extras: dd_type, dd_version, tris_lod0, tris_lod1
    Body                        static shell (materials DD_Body / DD_Glass / DD_Taillight)
    Hood_Pivot > Hood           hinge on the rear edge
    DoorL_Pivot > DoorL > Socket_Armor_Door_L ; DoorR_Pivot ...
    Trunk_Pivot > Trunk         tailgate / boot lid / hatch   (vans: VanDoorL_Pivot, VanDoorR_Pivot)
    wheel_FL/FR/RL/RR           origin at hub centre, DD_Body tyre + DD_Rim rim
    Socket_*                    empties, extras.socketType = U-0x_*
    Body_LOD1, wheel_LOD1       ~25% tris for distant AI
All positions are in the vehicle root frame (ground = 0, +Z forward in glTF), wheels at the
spec's track/wheelbase so they line up with physics.
"""
import json
import math
import os
import sys

import addon_utils
import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import dd_geo  # noqa: E402
from dd_geo import Builder, to_bl  # noqa: E402

VERSION = 1
BUILD = os.path.join(HERE, "build")
PREV = os.path.join(BUILD, "previews")
SPECS = json.load(open(os.path.join(HERE, "vehicle_specs.json")))
REG = json.load(open(os.path.join(HERE, "atlas_regions.json")))["regions"]

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
DO_RENDER = "--no-render" not in argv
SAMPLES = 24
if "--samples" in argv:
    SAMPLES = int(argv[argv.index("--samples") + 1])
TYPES = [a for a in argv if a in SPECS] or list(SPECS.keys())


def srgb_to_lin(c):
    c = c / 255.0
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_lin(h):
    return (srgb_to_lin((h >> 16) & 255), srgb_to_lin((h >> 8) & 255), srgb_to_lin(h & 255), 1.0)


# ---------------------------------------------------------------------------- scene
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    addon_utils.enable("cycles", default_set=True)
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.use_denoising = False
    sc.render.use_compositing = False
    sc.render.use_sequencer = False
    sc.view_settings.view_transform = "AgX"
    sc.view_settings.look = "AgX - Punchy"
    return sc


ATLAS_IMG = None


def atlas():
    img = bpy.data.images.get("vehicle_atlas.png")
    if img is None:
        img = bpy.data.images.load(os.path.join(BUILD, "vehicle_atlas.png"))
        img.alpha_mode = "CHANNEL_PACKED"
    return img


def make_body_mat(spec):
    """Blender preview of the runtime shader: rgb * mix(1, accent|paint, mask) * vertexAO."""
    m = bpy.data.materials.new("DD_Body")
    m.use_nodes = True
    nt = m.node_tree
    N, L = nt.nodes, nt.links
    bsdf = N["Principled BSDF"]
    bsdf.inputs["Roughness"].default_value = 0.62
    bsdf.inputs["Metallic"].default_value = 0.15
    tex = N.new("ShaderNodeTexImage")
    tex.image = atlas()
    tex.interpolation = "Linear"
    vc = N.new("ShaderNodeVertexColor")
    vc.layer_name = "Col"
    r1 = N.new("ShaderNodeMapRange")
    r1.interpolation_type = "SMOOTHSTEP"
    r1.inputs[1].default_value, r1.inputs[2].default_value = 0.2, 0.45
    r2 = N.new("ShaderNodeMapRange")
    r2.interpolation_type = "SMOOTHSTEP"
    r2.inputs[1].default_value, r2.inputs[2].default_value = 0.6, 0.85
    L.new(tex.outputs["Alpha"], r1.inputs[0])
    L.new(tex.outputs["Alpha"], r2.inputs[0])
    mx1 = N.new("ShaderNodeMix")
    mx1.data_type = "RGBA"
    mx1.inputs[6].default_value = (1, 1, 1, 1)
    mx1.inputs[7].default_value = hex_lin(spec["accentColor"])
    L.new(r1.outputs[0], mx1.inputs[0])
    mx2 = N.new("ShaderNodeMix")
    mx2.data_type = "RGBA"
    L.new(mx1.outputs[2], mx2.inputs[6])
    mx2.inputs[7].default_value = hex_lin(spec["bodyColor"])
    L.new(r2.outputs[0], mx2.inputs[0])
    mul = N.new("ShaderNodeMix")
    mul.data_type = "RGBA"
    mul.blend_type = "MULTIPLY"
    mul.inputs[0].default_value = 1.0
    L.new(tex.outputs["Color"], mul.inputs[6])
    L.new(mx2.outputs[2], mul.inputs[7])
    ao = N.new("ShaderNodeMix")
    ao.data_type = "RGBA"
    ao.blend_type = "MULTIPLY"
    ao.inputs[0].default_value = 1.0
    L.new(mul.outputs[2], ao.inputs[6])
    L.new(vc.outputs["Color"], ao.inputs[7])
    L.new(ao.outputs[2], bsdf.inputs["Base Color"])
    return m


def simple_mat(name, color, rough=0.5, metal=0.0, alpha=1.0, emit=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = color
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if alpha < 1:
        b.inputs["Alpha"].default_value = alpha
        m.blend_method = "BLEND" if hasattr(m, "blend_method") else None
    if emit:
        b.inputs["Emission Color"].default_value = emit
        b.inputs["Emission Strength"].default_value = 1.5
    return m


def make_rim_mat():
    m = bpy.data.materials.new("DD_Rim")
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes["Principled BSDF"]
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = atlas()
    mul = nt.nodes.new("ShaderNodeMix")
    mul.data_type = "RGBA"
    mul.blend_type = "MULTIPLY"
    mul.inputs[0].default_value = 1
    mul.inputs[7].default_value = (0.55, 0.6, 0.66, 1)
    nt.links.new(tex.outputs["Color"], mul.inputs[6])
    nt.links.new(mul.outputs[2], b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = 0.4
    b.inputs["Metallic"].default_value = 0.7
    return m


def assign_mats(ob, mats):
    for m in mats:
        ob.data.materials.append(m)


def empty(name, coll, pos, parent=None, parent_pos=(0, 0, 0), props=None):
    e = bpy.data.objects.new(name, None)
    e.empty_display_type = "PLAIN_AXES"
    e.empty_display_size = 0.15
    coll.objects.link(e)
    if parent is not None:
        e.parent = parent
        e.location = to_bl(Vector(pos) - Vector(parent_pos))
    else:
        e.location = to_bl(pos)
    for k, v in (props or {}).items():
        e[k] = v
    return e


def place(ob, parent, origin, parent_origin):
    ob.parent = parent
    ob.location = to_bl(Vector(origin) - Vector(parent_origin))


# ---------------------------------------------------------------------------- wheels
def build_wheel(b, R, W, outward, tier_lugs=True, segs=16):
    """Tyre + rim around the origin, axis X. outward = -1 for left (x<0) wheels."""
    s = outward
    side = [(-W / 2, R * 0.70), (-W / 2, R * 0.90), (-W / 2 + 0.035, R), (W / 2 - 0.035, R), (W / 2, R * 0.90), (W / 2, R * 0.70)]
    b.lathe(side, segs, lambda i: "tread" if i == 2 else "rubber")
    # chunky tread lugs, alternating
    if tier_lugs:
        n = segs
        for k in range(n):
            a = 2 * math.pi * (k + 0.5) / n
            for half in (-1, 1):
                if (k % 2 == 0) == (half > 0):
                    xc = half * W * 0.24
                    lw = W * 0.42
                else:
                    xc = half * W * 0.30
                    lw = W * 0.30
                rr = R + 0.018
                c = (xc, rr * math.cos(a), rr * math.sin(a))
                b.box(c, (lw, 0.045, 2 * math.pi * R / n * 0.55), "rubber", bevel=0.0, rot=(a, 0, 0))
    # rim: barrel + outer dish + hub + beadlock ring
    b.cyl((0, 0, 0), "x", R * 0.70, W - 0.03, segs=12, zone="rim")
    b.cyl((s * (W / 2 - 0.01), 0, 0), "x", R * 0.62, 0.04, segs=12, zone="rim")
    b.cyl((s * (W / 2 + 0.03), 0, 0), "x", R * 0.20, 0.07, segs=8, zone="rim", cap_zone="rim")
    for k in range(6):
        a = 2 * math.pi * k / 6
        b.box((s * (W / 2 + 0.02), R * 0.40 * math.cos(a), R * 0.40 * math.sin(a)), (0.03, 0.045, 0.045), "iron", bevel=0.0)


def build_wheel_lod(b, R, W):
    b.cyl((0, 0, 0), "x", R, W, segs=8, zone="rubber")
    b.cyl((0, 0, 0), "x", R * 0.62, W + 0.02, segs=6, zone="rim")


# ---------------------------------------------------------------------------- bodies
class Ctx:
    """Shared dimensions in the vehicle root frame (y=0 ground, +z front)."""

    def __init__(self, t, s):
        self.t, self.s = t, s
        self.WB, self.TW, self.R, self.WW, self.RH = s["wheelbase"], s["trackWidth"], s["wheelRadius"], s["wheelWidth"], s["rideHeight"]
        self.L = self.WB + 1.25
        self.zF, self.zR = self.L / 2, -self.L / 2
        self.W = self.TW - 0.14
        self.y0 = self.RH + 0.10
        self.parts = {}  # name -> dict(builder, origin, parent)
        self.sockets = {}
        self.pivots = {}

    def part(self, name, origin=(0, 0, 0), parent=None):
        if name not in self.parts:
            self.parts[name] = {"b": Builder(REG), "origin": origin, "parent": parent}
        return self.parts[name]["b"]


def frame_and_axles(c, b):
    R, TW, WB, RH, WW = c.R, c.TW, c.WB, c.RH, c.WW
    for x in (-0.42, 0.42):
        b.box((x, RH + 0.04, 0), (0.13, 0.14, c.L - 0.5), "iron", bevel=0.02)
    # axles + diff
    for z in (WB / 2, -WB / 2):
        b.cyl((0, R, z), "x", 0.06, TW - WW - 0.1, segs=6, zone="iron")
        b.box((0, R, z), (0.3, 0.26, 0.28), "iron", bevel=0.04)
    # arms to hubs
    for sx in (-1, 1):
        for z in (WB / 2, -WB / 2):
            b.tube((sx * 0.3, RH + 0.05, z), (sx * (TW / 2 - WW / 2 - 0.02), R + 0.04, z), 0.045, "steel", 6)
            b.cyl((sx * (TW / 2 - WW / 2 - 0.08), (R + RH + 0.3) / 2 + 0.12, z), "y", 0.055, 0.5, segs=6, zone="steel")


def flares(c, b, zone="iron", h=0.12, extra=0.0, y_over=None):
    R, TW, WB, WW = c.R, c.TW, c.WB, c.WW
    for sx in (-1, 1):
        for z in (WB / 2, -WB / 2):
            xo = sx * (TW / 2 - WW * 0.1 + extra * 0.5)
            w = WW * 0.85 + 0.08 + extra
            yt = (y_over if y_over else 2 * R + 0.07)
            # arch built from 3 segments around the wheel
            b.box((xo, yt, z), (w, h, R * 1.15), zone, bevel=0.03)
            for side in (-1, 1):
                ang = side * 0.75
                zz = z + side * R * 0.92
                b.box((xo, yt - R * 0.32, zz), (w, h, R * 0.62), zone, bevel=0.03, rot=(ang, 0, 0))


def doors(c, z_hinge, length, y_bot, y_top, zone="paint", window=False, y_roof=None):
    """DoorL/DoorR pivots on the front edge. Returns (doorLen)."""
    W = c.W
    h = y_top - y_bot
    yc = (y_bot + y_top) / 2
    for side, name, sx in (("L", "DoorL", -1), ("R", "DoorR", 1)):
        piv = (sx * W / 2, yc, z_hinge)
        c.pivots[f"{name}_Pivot"] = piv
        b = c.part(name, origin=piv, parent=f"{name}_Pivot")
        b.box((sx * W / 2 - sx * 0.0, yc, z_hinge - length / 2), (0.07, h, length), zone, bevel=0.02)
        # handle + panel crease
        b.box((sx * (W / 2 + 0.04), yc + h * 0.25, z_hinge - length * 0.78), (0.03, 0.04, 0.16), "steel", bevel=0.0)
        b.box((sx * (W / 2 + 0.03), yc - h * 0.12, z_hinge - length / 2), (0.02, 0.05, length * 0.9), "paintworn", bevel=0.0)
        # mirror
        b.box((sx * (W / 2 + 0.12), y_top + 0.12, z_hinge - 0.1), (0.2, 0.14, 0.06), "iron", bevel=0.015)
        c.sockets[f"Socket_Armor_Door_{side}"] = {
            "type": "U-06_ArmorPanel", "parent": f"{name}_Pivot",
            "local": (-0.05 if sx < 0 else 0.05, 0.02, -length / 2),
        }
    return length


def taillights(c, b, y, z, w=0.26, h=0.14, inset=0.06):
    for sx in (-1, 1):
        b.box((sx * (c.W / 2 - inset - w / 2 + 0.06), y, z), (w, h, 0.06), "tail", bevel=0.01)


def std_sockets(c, roof_y, roof_z=-0.1, hl_y=None, hl_z=None, front_z=None):
    s, RH, WB = c.s, c.RH, c.WB
    W = c.W
    rear_eng = s["enginePosition"] == "rear_boxer"
    engineZ = -WB / 2 + 0.25 if rear_eng else WB / 2 - 0.18
    batteryZ = WB / 2 - 0.18 if rear_eng else WB / 2 - 0.12
    ch = lambda y: RH + y  # chassis -> root
    c.sockets.update({
        "Socket_Battery": {"type": "U-02_Battery", "pos": (-0.44, ch(0.42), batteryZ)},
        "Socket_Engine": {"type": "U-03_Engine", "pos": (0, ch(0.34), engineZ)},
        "Socket_FuelTank": {"type": "U-05_FuelTank", "pos": (0, ch(0.28), -WB / 2 + 0.25)},
        "Socket_Headlight_L": {"type": "U-04_Headlight", "pos": (-W * 0.34, hl_y or ch(0.46), hl_z or c.zF - 0.04)},
        "Socket_Headlight_R": {"type": "U-04_Headlight", "pos": (W * 0.34, hl_y or ch(0.46), hl_z or c.zF - 0.04)},
        "Socket_RoofRack": {"type": "U-07_RoofRack", "pos": (0, roof_y + 0.06, roof_z)},
        "Socket_BullBar": {"type": "U-08_BullBar", "pos": (0, ch(0.32), (front_z or c.zF) + 0.14)},
    })


# --- pickups (starter_truck, ranger_raptor) and SUV (bronco_raptor)
def build_truck(c, kind):
    t = c.t
    raptor = t in ("ranger_raptor", "bronco_raptor")
    suv = kind == "suv"
    R, W, RH, WB = c.R, c.W, c.RH, c.WB
    zF, zR = c.zF, c.zR
    y0 = c.y0
    yHood = RH + 0.72 + (0.04 if raptor else 0)
    yBelt = yHood + 0.03
    yRoof = yBelt + (0.64 if not suv else 0.66)
    zCab = 0.70 if not suv else 0.62
    zCabR = -0.78 if not suv else zR + 0.12
    b = c.part("Body")
    frame_and_axles(c, b)
    yWell = 2 * R + 0.08
    # --- front clip: fenders, inner bay, grille, bumper
    fz0, fz1 = zCab - 0.02, zF - 0.16
    for sx in (-1, 1):
        b.box((sx * (W / 2 - 0.13), (yWell + yHood) / 2, (fz0 + fz1) / 2), (0.26, yHood - yWell, fz1 - fz0), "paint", bevel=0.03)
        # lower fender behind front wheel down to sill
        b.box((sx * (W / 2 - 0.13), (y0 + yWell) / 2 + 0.02, fz0 + 0.08), (0.24, yWell - y0, 0.16), "paint", bevel=0.02)
    b.box((0, RH + 0.28, (fz0 + fz1) / 2), (W - 0.5, 0.06, fz1 - fz0), "iron", bevel=0.0)  # bay floor
    b.box((0, (RH + 0.3 + yHood) / 2, fz0 + 0.03), (W - 0.3, yHood - RH - 0.3, 0.06), "iron", bevel=0.0)  # firewall
    grille_h = yHood - (RH + 0.22)
    b.box((0, RH + 0.22 + grille_h / 2, zF - 0.1), (W - 0.06, grille_h, 0.14), "iron",
          face_zones={"+z": "grille"}, bevel=0.03)
    # headlamp bezels either side of grille
    for sx in (-1, 1):
        b.box((sx * W * 0.34, RH + 0.46, zF - 0.02), (0.36, 0.2, 0.04), "iron", bevel=0.01)
    bump_zone = "iron" if raptor else "steel"
    b.box((0, RH + 0.18, zF + 0.04), (W + 0.12, 0.22, 0.24), bump_zone, bevel=0.04,
          face_zones={"+z": "hazard"} if t == "starter_truck" else None)
    b.box((0, RH + 0.02, zF - 0.25), (W - 0.6, 0.06, 0.6), "steel", bevel=0.0, rot=(-0.25, 0, 0))  # skid
    if raptor:
        b.box((0, RH + 0.3, zF + 0.05), (W * 0.62, 0.08, 0.12), "grille", bevel=0.0)  # big FORD-ish slot
        for sx in (-1, 1):
            b.box((sx * 0.38, RH + 0.62, zF - 0.01), (0.06, 0.06, 0.04), "lamp", bevel=0.0)
    # hood (separate)
    hoodLen = fz1 - zCab + 0.14
    c.pivots["Hood_Pivot"] = (0, yHood, zCab)
    hb = c.part("Hood", origin=(0, yHood, zCab), parent="Hood_Pivot")
    hb.box((0, yHood + 0.03, zCab + hoodLen / 2), (W - 0.04, 0.07, hoodLen), "paint", bevel=0.025)
    if raptor:
        hb.box((0, yHood + 0.09, zCab + hoodLen * 0.45), (W * 0.5, 0.06, hoodLen * 0.5), "paint", bevel=0.03)
        for sx in (-1, 1):
            hb.box((sx * W * 0.32, yHood + 0.075, zCab + hoodLen * 0.4), (0.18, 0.02, 0.32), "grille", bevel=0.0)
    else:
        hb.box((0, yHood + 0.07, zCab + hoodLen * 0.5), (0.5, 0.02, hoodLen * 0.8), "paintworn", bevel=0.0)
    # --- cab / cabin lower
    cab_len = zCab - zCabR
    b.box((0, (y0 + yBelt) / 2, (zCab + zCabR) / 2), (W - 0.12, yBelt - y0, cab_len), "paint", bevel=0.03)
    # sills / rock sliders
    for sx in (-1, 1):
        b.box((sx * (W / 2 + 0.02), y0 + 0.04, (zCab + zCabR) / 2), (0.12, 0.12, cab_len - 0.05), "iron", bevel=0.02)
    # greenhouse
    ws = 0.42 if not suv else 0.30
    prof = [(zCabR + 0.04, yBelt), (zCab - 0.04, yBelt), (zCab - 0.04 - ws, yRoof - 0.02), (zCabR + 0.12, yRoof - 0.02)]
    b.prism(prof, -(W / 2 - 0.1), W / 2 - 0.1, "glass", bevel=0.0)
    b.box((0, yRoof + 0.01, (zCab - ws + zCabR + 0.12) / 2 - 0.02), (W - 0.12, 0.07, (zCab - ws) - (zCabR + 0.12) + 0.14), "paint", bevel=0.03)
    for sx in (-1, 1):
        xx = sx * (W / 2 - 0.08)
        b.tube((xx, yBelt, zCab - 0.04), (xx, yRoof, zCab - 0.04 - ws), 0.045, "paint", 6)  # A pillar
        b.box((xx, (yBelt + yRoof) / 2, zCabR + 0.1), (0.08, yRoof - yBelt, 0.14), "paint", bevel=0.01)  # C
        if suv:
            b.box((xx, (yBelt + yRoof) / 2, zCab - 1.05), (0.08, yRoof - yBelt, 0.12), "paint", bevel=0.01)  # B
    # doors
    door_len = 1.0 if not suv else 0.98
    doors(c, zCab - 0.08, door_len, y0 + 0.08, yBelt + 0.02)
    if suv:
        # rear quarter panels for the long cabin
        for sx in (-1, 1):
            b.box((sx * (W / 2 - 0.02), (y0 + yBelt) / 2 + 0.04, (zCab - 1.1 + zR) / 2 + 0.05), (0.08, yBelt - y0 - 0.08, (zCab - 1.1) - zR - 0.1), "paint", bevel=0.02)
        # roof light bar
        b.box((0, yRoof + 0.08, zCab - ws - 0.05), (W * 0.75, 0.08, 0.1), "iron", bevel=0.01, face_zones={"+z": "lamp"})
        b.box((0, (y0 + yRoof) / 2, zR + 0.06), (W - 0.12, 0.08, 0.06), "iron", bevel=0.0)
        rear_y_top = yRoof - 0.04
        c.pivots["Trunk_Pivot"] = (0, rear_y_top, zR + 0.02)
        tb = c.part("Trunk", origin=c.pivots["Trunk_Pivot"], parent="Trunk_Pivot")
        hh = rear_y_top - (y0 + 0.08)
        tb.box((0, rear_y_top - hh / 2, zR - 0.02), (W - 0.12, hh, 0.07), "paint", bevel=0.02)
        tb.box((0, rear_y_top - hh * 0.25, zR - 0.06), (W * 0.7, hh * 0.35, 0.02), "glass", bevel=0.0)
        tb.cyl((0, rear_y_top - hh * 0.68, zR - 0.2), "z", R * 0.95, c.WW, segs=12, zone="rubber", cap_zone="rubber")
        tb.cyl((0, rear_y_top - hh * 0.68, zR - 0.26), "z", R * 0.55, 0.04, segs=10, zone="steel", cap_zone="steel")
        taillights(c, b, y0 + 0.42, zR + 0.02, w=0.12, h=0.3, inset=0.02)
        bed_y = None
    else:
        # --- bed
        bed_y = RH + 0.36
        zB0, zB1 = zCabR - 0.06, zR + 0.06
        bl = zB0 - zB1
        b.box((0, bed_y, (zB0 + zB1) / 2), (W - 0.1, 0.08, bl), "bedliner", bevel=0.0)
        for sx in (-1, 1):
            b.box((sx * (W / 2 - 0.05), (y0 + yBelt - 0.04) / 2 + 0.06, (zB0 + zB1) / 2), (0.1, yBelt - 0.04 - y0 - 0.12, bl), "paint", bevel=0.025)
            b.box((sx * (W / 2 - 0.05), yBelt - 0.02, (zB0 + zB1) / 2), (0.13, 0.04, bl), "steel" if not raptor else "iron", bevel=0.01)
        b.box((0, (bed_y + yBelt) / 2, zB0), (W - 0.1, yBelt - bed_y, 0.08), "paint", bevel=0.02)
        for i in range(4):
            b.box((0, bed_y + 0.05, zB0 - 0.25 - i * (bl - 0.4) / 3), (W - 0.2, 0.025, 0.05), "steel", bevel=0.0)
        tg_h = yBelt - 0.05 - bed_y
        c.pivots["Trunk_Pivot"] = (0, bed_y, zR + 0.06)
        tb = c.part("Trunk", origin=c.pivots["Trunk_Pivot"], parent="Trunk_Pivot")
        tb.box((0, bed_y + tg_h / 2, zR + 0.04), (W - 0.12, tg_h, 0.07), "paint", bevel=0.02,
               face_zones={"-z": "paintworn"} if t == "starter_truck" else None)
        tb.box((0, bed_y + tg_h * 0.55, zR), (0.5, 0.18, 0.02), "decal" if t == "starter_truck" else "iron", bevel=0.0)
        taillights(c, b, bed_y + tg_h * 0.55, zR + 0.04, w=0.1, h=0.26, inset=-0.01)
        b.box((0, RH + 0.16, zR - 0.02), (W + 0.04, 0.16, 0.18), "steel" if not raptor else "iron", bevel=0.03)
        if t == "starter_truck":
            # spare tyre + jerry can in the bed, rusty patch panel
            b.cyl((0.25, bed_y + 0.2, zB0 - 0.55), "y", R * 0.9, 0.24, segs=14, zone="rubber", cap_zone="rubber")
            b.cyl((0.25, bed_y + 0.33, zB0 - 0.55), "y", R * 0.5, 0.02, segs=10, zone="steel", cap_zone="steel")
            b.box((-0.4, bed_y + 0.22, zB1 + 0.5), (0.18, 0.36, 0.28), "accent", bevel=0.03)
            b.box((W / 2 + 0.005, yBelt - 0.22, zB1 + 0.5), (0.02, 0.22, 0.42), "rust", bevel=0.0)
            b.box((-W / 2 - 0.005, y0 + 0.25, zCab - 0.45), (0.02, 0.18, 0.3), "rust", bevel=0.0)
        else:
            # sport bar + spare
            for sx in (-1, 1):
                b.tube((sx * (W / 2 - 0.12), yBelt, zB0 - 0.15), (sx * (W / 2 - 0.2), yRoof - 0.05, zB0 - 0.2), 0.045, "iron", 6)
            b.tube((-(W / 2 - 0.2), yRoof - 0.05, zB0 - 0.2), ((W / 2 - 0.2), yRoof - 0.05, zB0 - 0.2), 0.05, "iron", 6)
            b.cyl((0, yRoof - 0.12, zB0 - 0.4), "z", R * 0.85, c.WW * 0.9, segs=12, zone="rubber", cap_zone="rubber")
    # roof light bar / roof marker
    if raptor and not suv:
        b.box((0, yRoof + 0.07, zCab - ws + 0.08), (W * 0.62, 0.06, 0.08), "iron", bevel=0.01, face_zones={"+z": "lamp"})
        b.box((0, yHood + 0.12, zCab - 0.08), (0.7, 0.03, 0.02), "lamp", bevel=0.0)
    # exhaust
    b.cyl((W / 2 - 0.25, RH + 0.05, zR - 0.02), "z", 0.04, 0.4, segs=6, zone="rust")
    # mud flaps
    for sx in (-1, 1):
        b.box((sx * (c.TW / 2 - 0.05), R * 0.6, -WB / 2 - R - 0.08), (c.WW + 0.04, R * 1.1, 0.02), "rubber", bevel=0.0)
    flares(c, b, "iron" if raptor else "paint", h=0.1, extra=0.05 if raptor else 0.0, y_over=yWell + 0.02)
    std_sockets(c, yRoof + 0.04, roof_z=(zCab - ws + zCabR) / 2, hl_y=RH + 0.46, hl_z=zF - 0.02, front_z=zF)
    if bed_y is not None:
        c.sockets["Socket_FuelTank"]["pos"] = (0, bed_y + 0.2, -WB / 2 + 0.25)


# --- van (cargo_van)
def build_van(c):
    R, W, RH, WB = c.R, c.W, c.RH, c.WB
    zF, zR, y0 = c.zF, c.zR, c.y0
    b = c.part("Body")
    frame_and_axles(c, b)
    yRoof = RH + 1.62
    yBelt = RH + 0.9
    zNose = zF - 0.82
    yWell = 2 * R + 0.08
    yHood = RH + 0.78
    # box body behind the nose
    b.box((0, (y0 + yRoof) / 2, (zNose + zR) / 2), (W, yRoof - y0, zNose - zR), "paint", bevel=0.05)
    # accent belt stripe both sides
    for sx in (-1, 1):
        b.box((sx * (W / 2 + 0.005), yBelt - 0.12, (zNose + zR) / 2), (0.02, 0.12, zNose - zR - 0.2), "accent", bevel=0.0)
        b.box((sx * (W / 2 + 0.005), yBelt + 0.22, zNose - 0.55), (0.02, 0.42, 0.7), "glass", bevel=0.0)
        b.box((sx * (W / 2 + 0.005), (y0 + yRoof) / 2 - 0.1, -0.4), (0.02, 0.1, 1.6), "rust", bevel=0.0) if sx > 0 else None
    # windscreen
    prof = [(zNose - 0.02, yHood), (zNose + 0.42, yHood), (zNose + 0.02, yRoof - 0.04), (zNose - 0.02, yRoof - 0.04)]
    b.prism(prof, -(W / 2 - 0.08), W / 2 - 0.08, "glass", bevel=0.0)
    for sx in (-1, 1):
        b.tube((sx * (W / 2 - 0.06), yHood, zNose + 0.42), (sx * (W / 2 - 0.06), yRoof - 0.03, zNose + 0.02), 0.05, "paint", 6)
    # nose: fenders + grille + bumper
    for sx in (-1, 1):
        b.box((sx * (W / 2 - 0.15), (yWell + yHood) / 2, (zNose + zF - 0.12) / 2), (0.3, yHood - yWell, zF - 0.12 - zNose), "paint", bevel=0.03)
    b.box((0, RH + 0.28, (zNose + zF) / 2), (W - 0.6, 0.06, zF - zNose - 0.2), "iron", bevel=0.0)
    b.box((0, (RH + 0.22 + yHood) / 2, zF - 0.1), (W - 0.04, yHood - RH - 0.22, 0.14), "iron", face_zones={"+z": "grille"}, bevel=0.03)
    for sx in (-1, 1):
        b.box((sx * W * 0.34, RH + 0.46, zF - 0.02), (0.36, 0.2, 0.04), "iron", bevel=0.01)
    b.box((0, RH + 0.18, zF + 0.04), (W + 0.1, 0.22, 0.24), "iron", bevel=0.04, face_zones={"+z": "hazard"})
    hoodLen = zF - 0.1 - zNose
    c.pivots["Hood_Pivot"] = (0, yHood, zNose + 0.02)
    hb = c.part("Hood", origin=c.pivots["Hood_Pivot"], parent="Hood_Pivot")
    hb.box((0, yHood + 0.03, zNose + 0.02 + hoodLen / 2), (W - 0.04, 0.07, hoodLen), "paint", bevel=0.025)
    # roof: rails + vent + ladder
    b.box((0, yRoof + 0.05, -0.3), (0.6, 0.08, 0.6), "steel", bevel=0.02)
    for sx in (-1, 1):
        b.box((sx * (W / 2 - 0.06), yRoof + 0.03, (zNose + zR) / 2), (0.05, 0.05, zNose - zR - 0.3), "iron", bevel=0.0)
    doors(c, zNose - 0.02, 0.86, y0 + 0.1, yBelt + 0.02)
    # barn doors
    halfW = W / 2
    yd = (y0 + 0.08 + yRoof - 0.06) / 2
    dh = yRoof - 0.06 - (y0 + 0.08)
    for name, sx in (("VanDoorL", -1), ("VanDoorR", 1)):
        piv = (sx * halfW, yd, zR - 0.01)
        c.pivots[f"{name}_Pivot"] = piv
        db = c.part(name, origin=piv, parent=f"{name}_Pivot")
        db.box((sx * halfW / 2, yd, zR - 0.04), (halfW - 0.03, dh, 0.07), "paint", bevel=0.02)
        db.box((sx * halfW / 2, yd + dh * 0.22, zR - 0.08), (halfW - 0.2, dh * 0.3, 0.02), "glass", bevel=0.0)
        db.box((sx * 0.06, yd - 0.05, zR - 0.09), (0.04, 0.2, 0.03), "steel", bevel=0.0)
    c.pivots["Trunk_Pivot"] = (0, yd, zR - 0.01)
    b.box((0, RH + 0.16, zR - 0.08), (W + 0.04, 0.16, 0.16), "iron", bevel=0.03, face_zones={"-z": "hazard"})
    taillights(c, b, y0 + 0.4, zR - 0.02, w=0.12, h=0.36, inset=-0.04)
    b.cyl((W / 2 - 0.25, RH + 0.05, zR - 0.02), "z", 0.04, 0.4, segs=6, zone="rust")
    flares(c, b, "iron", h=0.1, extra=0.02, y_over=yWell + 0.02)
    std_sockets(c, yRoof + 0.06, roof_z=-0.3, hl_y=RH + 0.46, hl_z=zF - 0.02)


# --- cars (wrx_rally, challenger_widebody, dakar_coupe)
def build_car(c):
    t = c.t
    R, W, RH, WB = c.R, c.W, c.RH, c.WB
    zF, zR, y0 = c.zF, c.zR, c.y0
    wrx, chal, dakar = t == "wrx_rally", t == "challenger_widebody", t == "dakar_coupe"
    b = c.part("Body")
    frame_and_axles(c, b)
    yBelt = RH + (0.62 if not chal else 0.58)
    yRoof = yBelt + (0.5 if not chal else 0.42)
    yWell = 2 * R + 0.06
    zCowl = 0.55 if not chal else 0.42
    zRearGlass = -WB / 2 + (0.15 if not dakar else 0.35)
    # lower body slab with chamfered nose/tail (profile in z,y)
    nose = 0.28 if not chal else 0.16
    prof = [(zR + 0.05, y0 + 0.02), (zF - 0.12, y0 + 0.02), (zF, y0 + 0.2), (zF - nose, yBelt - 0.04),
            (zR + (0.2 if not dakar else 0.45), yBelt - 0.04), (zR, yBelt - 0.2)]
    for sx in (-1, 1):
        x_in, x_out = (sx * 0.2, sx * (W / 2))
        b.prism(prof, min(x_in, x_out), max(x_in, x_out), "paint", bevel=0.03)
    b.box((0, (y0 + yBelt) / 2 - 0.08, (zR + zF) / 2), (0.42, yBelt - y0 - 0.16, c.L - 0.4), "iron", bevel=0.0)
    # full-width nose fascia + tail panel close the centre channel (engine bay stays open on top)
    fh = (yBelt - 0.1) - (y0 + 0.02)
    b.box((0, y0 + 0.02 + fh / 2, zF - 0.1), (0.5, fh * 0.75, 0.16), "iron" if not dakar else "paint", bevel=0.02,
          face_zones={"+z": "grille"} if not dakar else None)
    b.box((0, y0 + 0.02 + fh / 2, zR + 0.12), (0.5, fh, 0.2), "paint", bevel=0.02)
    # bay
    b.box((0, RH + 0.26, (zCowl + zF) / 2), (W - 0.5, 0.05, zF - zCowl - 0.3), "iron", bevel=0.0)
    # bumpers
    b.box((0, y0 + 0.08, zF + 0.02), (W + 0.04, 0.2, 0.18), "iron", bevel=0.04, face_zones={"+z": "grille"} if not wrx else None)
    b.box((0, y0 + 0.08, zR - 0.02), (W + 0.04, 0.2, 0.18), "iron", bevel=0.04)
    for sx in (-1, 1):
        b.box((sx * W * 0.34, RH + 0.46, zF - 0.06), (0.34, 0.14, 0.04), "iron", bevel=0.01)
    # greenhouse
    ws = 0.48 if not chal else 0.55
    rs = 0.45 if not dakar else 0.7
    gprof = [(zRearGlass, yBelt), (zCowl, yBelt), (zCowl - ws, yRoof), (zRearGlass + rs, yRoof)]
    b.prism(gprof, -(W / 2 - 0.14), W / 2 - 0.14, "glass", bevel=0.0)
    b.box((0, yRoof + 0.02, (zCowl - ws + zRearGlass + rs) / 2), (W - 0.26, 0.06, (zCowl - ws) - (zRearGlass + rs) + 0.1), "paint", bevel=0.025)
    for sx in (-1, 1):
        xx = sx * (W / 2 - 0.13)
        b.tube((xx, yBelt, zCowl), (xx, yRoof, zCowl - ws), 0.04, "paint", 6)
        b.tube((xx, yBelt, zRearGlass), (xx, yRoof, zRearGlass + rs), 0.05, "paint", 6)
    hoodLen = zF - nose - zCowl + 0.05
    yHood = yBelt - 0.04
    c.pivots["Hood_Pivot"] = (0, yHood, zCowl)
    hb = c.part("Hood", origin=c.pivots["Hood_Pivot"], parent="Hood_Pivot")
    hb.box((0, yHood + 0.025, zCowl + hoodLen / 2), (W - 0.06, 0.06, hoodLen), "paint", bevel=0.02)
    if wrx or chal:
        hb.box((0, yHood + 0.08, zCowl + hoodLen * 0.4), (0.5 if wrx else 0.6, 0.08, 0.36), "paint", bevel=0.03, face_zones={"+z": "grille"})
    trunkLen = (zRearGlass) - (zR + (0.2 if not dakar else 0.45)) + 0.05
    c.pivots["Trunk_Pivot"] = (0, yHood, zRearGlass)
    tb = c.part("Trunk", origin=c.pivots["Trunk_Pivot"], parent="Trunk_Pivot")
    tb.box((0, yHood + 0.025, zRearGlass - trunkLen / 2), (W - 0.06, 0.06, trunkLen), "paint", bevel=0.02,
           face_zones={"+y": "grille"} if dakar else None)
    taillights(c, b, yBelt - 0.14, zR + 0.03, w=0.3 if not chal else W / 2 - 0.12, h=0.1, inset=0.02)
    doors(c, zCowl + 0.02, 1.0 if not chal else 1.1, y0 + 0.1, yBelt - 0.03)
    if wrx:
        # wing, rally lamps, mud flaps, roof scoop, door number
        b.box((0, yBelt + 0.24, zR + 0.12), (W - 0.1, 0.04, 0.3), "iron", bevel=0.01)
        for sx in (-1, 1):
            b.box((sx * (W / 2 - 0.2), yBelt + 0.1, zR + 0.15), (0.04, 0.26, 0.16), "iron", bevel=0.0)
        for x in (-0.45, -0.15, 0.15, 0.45):
            b.cyl((x, y0 + 0.36, zF + 0.04), "z", 0.09, 0.08, segs=8, zone="iron", cap_zone="lamp")
        b.box((0, yRoof + 0.07, zCowl - ws - 0.15), (0.3, 0.07, 0.2), "accent", bevel=0.02)
        for sx in (-1, 1):
            b.box((sx * (W / 2 + 0.005), (y0 + yBelt) / 2, -0.25), (0.02, 0.28, 0.28), "decal", bevel=0.0)
    if chal:
        b.box((0, yBelt + 0.06, zR + 0.12), (W - 0.2, 0.04, 0.16), "iron", bevel=0.01)
        b.box((0, y0 + 0.02, zF + 0.1), (W - 0.1, 0.03, 0.25), "iron", bevel=0.0)  # splitter
        for sx in (-1, 1):
            b.box((sx * (W / 2 + 0.005), yBelt - 0.12, 0), (0.02, 0.06, c.L - 0.6), "accent", bevel=0.0)
    if dakar:
        b.box((0, yRoof + 0.06, (zCowl - ws + zRearGlass + rs) / 2), (W - 0.4, 0.05, 0.8), "iron", bevel=0.01)
        b.box((0, yRoof + 0.1, zCowl - ws + 0.05), (W * 0.5, 0.06, 0.08), "iron", bevel=0.01, face_zones={"+z": "lamp"})
        for sx in (-1, 1):
            b.box((sx * (W / 2 + 0.005), y0 + 0.15, 0), (0.02, 0.1, c.L - 0.8), "accent", bevel=0.0)
        b.box((0, y0 - 0.02, zF - 0.3), (W - 0.4, 0.04, 0.7), "steel", bevel=0.0, rot=(-0.2, 0, 0))
    flares(c, b, "iron" if not chal else "paint", h=0.09, extra=0.08 if chal else 0.03, y_over=yWell)
    std_sockets(c, yRoof + 0.04, roof_z=(zCowl - ws + zRearGlass + rs) / 2, hl_y=RH + 0.46, hl_z=zF - 0.06)


# --- buggy (desert_buggy)
def build_buggy(c):
    R, W, RH, WB, TW = c.R, c.W, c.RH, c.WB, c.TW
    zF, zR, y0 = c.zF, c.zR, c.y0
    b = c.part("Body")
    # floor pan + side pods
    b.box((0, RH + 0.12, -0.05), (W - 0.45, 0.08, c.L - 0.6), "iron", bevel=0.02)
    for sx in (-1, 1):
        b.box((sx * (W / 2 - 0.3), RH + 0.28, -0.1), (0.22, 0.26, 1.4), "paint", bevel=0.04)
        b.box((sx * (W / 2 - 0.18), RH + 0.34, -0.1), (0.02, 0.1, 1.2), "decal" if sx > 0 else "hazard", bevel=0.0)
    # cage: 8-seg tubes
    yTop = RH + 1.12
    zA, zB = 0.62, -0.62
    xc = W / 2 - 0.28
    pts = {}
    for sx in (-1, 1):
        pts[(sx, "fl")] = (sx * xc, RH + 0.2, zA + 0.4)
        pts[(sx, "ft")] = (sx * (xc - 0.05), yTop, zA - 0.12)
        pts[(sx, "rt")] = (sx * (xc - 0.05), yTop, zB)
        pts[(sx, "rl")] = (sx * xc, RH + 0.2, zB - 0.1)
        pts[(sx, "rr")] = (sx * (xc - 0.1), RH + 0.45, zR + 0.25)
        b.tube(pts[(sx, "fl")], pts[(sx, "ft")], 0.045, "accent", 6)
        b.tube(pts[(sx, "ft")], pts[(sx, "rt")], 0.045, "accent", 6)
        b.tube(pts[(sx, "rt")], pts[(sx, "rl")], 0.045, "accent", 6)
        b.tube(pts[(sx, "rt")], pts[(sx, "rr")], 0.04, "accent", 6)
        b.tube(pts[(sx, "fl")], (sx * 0.25, RH + 0.4, zF - 0.1), 0.04, "accent", 6)
        b.tube((sx * xc, RH + 0.55, zA + 0.2), (sx * xc, RH + 0.55, zB), 0.035, "iron", 6)  # side bar
    b.tube(pts[(-1, "ft")], pts[(1, "ft")], 0.045, "accent", 6)
    b.tube(pts[(-1, "rt")], pts[(1, "rt")], 0.045, "accent", 6)
    b.tube(pts[(-1, "rr")], pts[(1, "rr")], 0.04, "accent", 6)
    b.tube(pts[(-1, "rt")], pts[(1, "rl")], 0.035, "accent", 6)
    # roof plate + light bar
    b.box((0, yTop + 0.05, (zA - 0.12 + zB) / 2), (W - 0.7, 0.04, zA - 0.12 - zB + 0.1), "paint", bevel=0.015)
    b.box((0, yTop + 0.12, zA - 0.15), (W * 0.5, 0.08, 0.1), "iron", bevel=0.01, face_zones={"+z": "lamp"})
    # seats + wheel
    for sx in (-1, 1):
        b.box((sx * 0.3, RH + 0.35, -0.2), (0.4, 0.3, 0.45), "canvas", bevel=0.05)
        b.box((sx * 0.3, RH + 0.72, -0.42), (0.4, 0.6, 0.12), "canvas", bevel=0.05, rot=(-0.2, 0, 0))
    b.cyl((-0.3, RH + 0.72, 0.28), "z", 0.16, 0.03, segs=10, zone="iron")
    # nose (bay floor) + shock towers + long travel arms
    b.box((0, RH + 0.22, zF - 0.55), (W - 0.7, 0.18, 0.9), "iron", bevel=0.03)
    b.box((0, RH + 0.2, zF - 0.02), (W - 0.5, 0.14, 0.12), "steel", bevel=0.03, face_zones={"+z": "hazard"})
    for sx in (-1, 1):
        for z in (WB / 2, -WB / 2):
            b.tube((sx * 0.35, RH + 0.2, z + 0.15), (sx * (TW / 2 - c.WW / 2 - 0.03), R, z), 0.04, "steel", 6)
            b.tube((sx * 0.35, RH + 0.2, z - 0.15), (sx * (TW / 2 - c.WW / 2 - 0.03), R, z), 0.04, "steel", 6)
            b.cyl((sx * (TW / 2 - c.WW / 2 - 0.15), R + 0.35, z), "y", 0.06, 0.55, segs=6, zone="accent")
            b.cyl((sx * (TW / 2 - c.WW / 2 - 0.15), R + 0.2, z), "y", 0.035, 0.3, segs=6, zone="chrome")
    yHood = RH + 0.52
    hoodLen = 0.95
    c.pivots["Hood_Pivot"] = (0, yHood, zF - hoodLen - 0.1)
    hb = c.part("Hood", origin=c.pivots["Hood_Pivot"], parent="Hood_Pivot")
    z0 = zF - hoodLen - 0.1
    hb.prism([(z0, yHood - 0.02), (z0 + hoodLen, yHood - 0.18), (z0 + hoodLen, yHood - 0.12), (z0, yHood + 0.06)],
             -(W / 2 - 0.35), W / 2 - 0.35, "paint", bevel=0.02)
    hb.box((0, yHood + 0.0, z0 + hoodLen * 0.45), (0.3, 0.02, 0.4), "decal", bevel=0.0, rot=(-0.17, 0, 0))
    # rear engine + spare + exhaust
    b.box((0, RH + 0.42, zR + 0.7), (0.7, 0.4, 0.6), "steel", bevel=0.05)
    b.cyl((0, RH + 0.85, zB - 0.25), "z", R * 0.85, c.WW * 0.85, segs=12, zone="rubber", cap_zone="rubber")
    b.cyl((0, RH + 0.85, zB - 0.34), "z", R * 0.5, 0.04, segs=10, zone="steel", cap_zone="steel")
    for sx in (-1, 1):
        b.tube((sx * 0.2, RH + 0.35, zR + 0.5), (sx * 0.28, RH + 0.55, zR - 0.05), 0.05, "rust", 6)
    c.pivots["Trunk_Pivot"] = (0, RH + 0.68, zB - 0.15)
    tb = c.part("Trunk", origin=c.pivots["Trunk_Pivot"], parent="Trunk_Pivot")
    tb.box((0, RH + 0.68, zB - 0.15 - 0.45), (W - 0.7, 0.05, 0.9), "paint", bevel=0.02, face_zones={"+y": "grille"})
    taillights(c, b, RH + 0.45, zR + 0.12, w=0.12, h=0.1, inset=0.25)
    doors(c, 0.32, 0.8, RH + 0.3, RH + 0.62, zone="canvas")
    # small front/rear fenders
    for sx in (-1, 1):
        for z in (WB / 2, -WB / 2):
            b.box((sx * (TW / 2 - 0.02), 2 * R + 0.06, z), (c.WW + 0.08, 0.04, R * 1.3), "iron", bevel=0.01, rot=(0.15 if z > 0 else -0.15, 0, 0))
    std_sockets(c, yTop + 0.1, roof_z=(zA - 0.12 + zB) / 2, hl_y=RH + 0.46, hl_z=zF - 0.04)


BUILDERS = {
    "starter_truck": lambda c: build_truck(c, "pickup"),
    "ranger_raptor": lambda c: build_truck(c, "pickup"),
    "bronco_raptor": lambda c: build_truck(c, "suv"),
    "cargo_van": build_van,
    "wrx_rally": build_car,
    "challenger_widebody": build_car,
    "dakar_coupe": build_car,
    "desert_buggy": build_buggy,
}


# ---------------------------------------------------------------------------- assembly
def assemble(t):
    s = SPECS[t]
    sc = reset()
    coll = bpy.data.collections.new("Vehicle")
    sc.collection.children.link(coll)
    c = Ctx(t, s)
    BUILDERS[t](c)

    body_mat = make_body_mat(s)
    glass_mat = simple_mat("DD_Glass", (0.02, 0.03, 0.05, 1), rough=0.08, metal=0.1)
    tail_mat = simple_mat("DD_Taillight", (0.6, 0.02, 0.02, 1), rough=0.3, emit=(0.5, 0.0, 0.0, 1))
    rim_mat = make_rim_mat()
    mats = [body_mat, glass_mat, tail_mat, rim_mat]

    root = bpy.data.objects.new(f"VehicleRoot_{t}", None)
    coll.objects.link(root)
    root["dd_type"] = t
    root["dd_version"] = VERSION
    root["dd_spec"] = json.dumps({k: s[k] for k in ("wheelbase", "trackWidth", "wheelRadius", "wheelWidth", "rideHeight")})

    pivots = {}
    for name, pos in c.pivots.items():
        pivots[name] = (empty(name, coll, pos, parent=root), pos)

    objs = {}
    tris0 = 0
    for name, p in c.parts.items():
        tris0 += p["b"].tri_count()
        ob = p["b"].to_object(name, coll, origin=p["origin"])
        assign_mats(ob, mats)
        if p["parent"]:
            pe, ppos = pivots[p["parent"]]
            place(ob, pe, p["origin"], ppos)
        else:
            ob.parent = root
        objs[name] = ob

    # wheels
    R, WW, TW, WB = c.R, c.WW, c.TW, c.WB
    for wid, x, z in (("FL", -TW / 2, WB / 2), ("FR", TW / 2, WB / 2), ("RL", -TW / 2, -WB / 2), ("RR", TW / 2, -WB / 2)):
        wb = Builder(REG)
        build_wheel(wb, R, WW, -1 if x < 0 else 1)
        tris0 += wb.tri_count()
        ob = wb.to_object(f"wheel_{wid}", coll, origin=(0, 0, 0))
        assign_mats(ob, mats)
        ob.parent = root
        ob.location = to_bl((x, R, z))
        objs[f"wheel_{wid}"] = ob

    # sockets
    for sid, d in c.sockets.items():
        if "local" in d:
            pe, ppos = pivots[d["parent"]]
            e = empty(sid, coll, (0, 0, 0), props={"socketType": d["type"]})
            e.parent = pe
            e.location = to_bl(d["local"])
        else:
            e = empty(sid, coll, d["pos"], parent=root, props={"socketType": d["type"]})
    for wid, x, z in (("FL", -TW / 2, WB / 2), ("FR", TW / 2, WB / 2), ("RL", -TW / 2, -WB / 2), ("RR", TW / 2, -WB / 2)):
        empty(f"Socket_Wheel_{wid}", coll, (x, R, z), parent=root, props={"socketType": "U-01_Wheel"})

    bpy.context.view_layer.update()
    # ---- LOD1: decimated copy of the closed body + pivots, simple wheel
    lod_src = [objs[n] for n in objs if not n.startswith("wheel_")]
    copies = []
    for ob in lod_src:
        cp = ob.copy()
        cp.data = ob.data.copy()
        coll.objects.link(cp)
        mw = ob.matrix_world.copy()
        cp.parent = None
        cp.matrix_world = mw
        copies.append(cp)
    bpy.ops.object.select_all(action="DESELECT")
    for cp in copies:
        cp.select_set(True)
    bpy.context.view_layer.objects.active = copies[0]
    bpy.ops.object.join()
    lod = bpy.context.view_layer.objects.active
    lod.name = "Body_LOD1"
    lod.data.name = "Body_LOD1"
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    lod.parent = root
    md = lod.modifiers.new("dec", "DECIMATE")
    md.ratio = 0.3
    bpy.ops.object.modifier_apply(modifier="dec")
    wl = Builder(REG)
    build_wheel_lod(wl, R, WW)
    wlo = wl.to_object("wheel_LOD1", coll)
    assign_mats(wlo, mats)
    wlo.parent = root
    wlo.location = to_bl((-TW / 2, R, WB / 2))
    wlo.hide_render = True  # preview shows LOD0 only

    def tris(ob):
        return sum(len(p.vertices) - 2 for p in ob.data.polygons)

    tris1 = tris(lod) + 4 * tris(wlo)
    root["tris_lod0"] = tris0
    root["tris_lod1"] = tris1
    lod.hide_render = True
    return sc, coll, root, objs, lod, wlo, tris0, tris1


def bake_ao(sc, coll, objs_all):
    """Cycles AO bake into a per-corner vertex colour layer ('Col'), plus a height gradient."""
    ground = add_ground(sc, size=30)
    sc.cycles.samples = 16
    sc.render.bake.target = "VERTEX_COLORS"
    for ob in objs_all:
        me = ob.data
        if "Col" not in me.color_attributes:
            me.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
        me.color_attributes.active_color = me.color_attributes["Col"]
    for ob in objs_all:
        was_hidden = ob.hide_render
        ob.hide_render = False
        bpy.ops.object.select_all(action="DESELECT")
        ob.select_set(True)
        bpy.context.view_layer.objects.active = ob
        try:
            bpy.ops.object.bake(type="AO", target="VERTEX_COLORS", use_selected_to_active=False)
        except Exception as e:  # keep going: AO is optional
            print("BAKE_FAIL", ob.name, e)
        ob.hide_render = was_hidden
        # lift + slight height gradient so AO reads as soft grounding, not black blotches
        me = ob.data
        col = me.color_attributes["Col"]
        mw = ob.matrix_world
        for poly in me.polygons:
            for li in poly.loop_indices:
                v = me.vertices[me.loops[li].vertex_index].co
                h = (mw @ v).z
                ao = col.data[li].color[0]
                g = min(1.0, 0.72 + 0.2 * h)
                val = (0.35 + 0.65 * ao) * g
                col.data[li].color = (val, val, val, 1.0)
    bpy.data.objects.remove(ground, do_unlink=True)


def add_ground(sc, size=60, mat=None):
    me = bpy.data.meshes.new("Ground")
    s = size / 2
    me.from_pydata([(-s, -s, 0), (s, -s, 0), (s, s, 0), (-s, s, 0)], [], [(0, 1, 2, 3)])
    ob = bpy.data.objects.new("Ground", me)
    sc.collection.objects.link(ob)
    if mat:
        me.materials.append(mat)
    return ob


def export(t, root):
    bpy.ops.object.select_all(action="DESELECT")
    for ob in [root] + list(root.children_recursive):
        ob.select_set(True)
    out = os.path.join(BUILD, f"{t}.glb")
    bpy.ops.export_scene.gltf(
        filepath=out, export_format="GLB", use_selection=True, export_yup=True, export_apply=True,
        export_extras=True, export_image_format="NONE", export_vertex_color="ACTIVE",
        export_cameras=False, export_lights=False, export_animations=False, export_materials="EXPORT",
    )
    return out


def render_previews(t, sc, root, spec):
    from math import radians
    sc.cycles.samples = SAMPLES
    sc.render.resolution_x, sc.render.resolution_y = 960, 600
    sc.render.film_transparent = False
    world = bpy.data.worlds.new("W")
    sc.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs[0].default_value = (0.95, 0.72, 0.48, 1)  # dusty sunset haze
    bg.inputs[1].default_value = 0.9
    gm = simple_mat("Sand", (0.55, 0.40, 0.25, 1), rough=0.95)
    add_ground(sc, 200, gm)
    sun = bpy.data.lights.new("Sun", "SUN")
    sun.energy = 4.2
    sun.color = (1.0, 0.86, 0.68)
    sun.angle = radians(4)
    so = bpy.data.objects.new("Sun", sun)
    so.rotation_euler = (radians(52), radians(8), radians(140))
    sc.collection.objects.link(so)
    cam = bpy.data.cameras.new("Cam")
    cam.lens = 50
    co = bpy.data.objects.new("Cam", cam)
    sc.collection.objects.link(co)
    sc.camera = co
    paths = []
    L = spec["wheelbase"] + 1.25
    views = {
        "front3q": (to_bl((L * 1.05, 1.5, L * 1.25)), to_bl((0, 0.8, 0.1))),
        "chase": (to_bl((-1.2, 2.6, -L * 1.8)), to_bl((0, 0.9, 0.4))),
    }
    for vname, (pos, tgt) in views.items():
        co.location = pos
        d = (tgt - pos)
        co.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
        p = os.path.join(PREV, f"{t}_{vname}.png")
        sc.render.filepath = p
        bpy.ops.render.render(write_still=True)
        paths.append(p)
    return paths


def main():
    os.makedirs(PREV, exist_ok=True)
    report = {}
    for t in TYPES:
        sc, coll, root, objs, lod, wlo, tris0, tris1 = assemble(t)
        meshes = list(objs.values()) + [lod, wlo]
        bake_ao(sc, coll, meshes)
        out = export(t, root)
        prev = render_previews(t, sc, root, SPECS[t]) if DO_RENDER else []
        report[t] = {"glb": out, "tris_lod0": tris0, "tris_lod1": tris1, "previews": prev}
        print("BUILT", t, tris0, tris1, flush=True)
    rp = os.path.join(BUILD, "report.json")
    old = json.load(open(rp)) if os.path.exists(rp) else {}
    old.update(report)
    json.dump(old, open(rp, "w"), indent=1)


main()
