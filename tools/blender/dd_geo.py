"""Geometry helpers for the Deadline Drive vehicle generator (runs inside Blender).

All helpers take coordinates in THREE.JS space (x right/left, y up, +z = vehicle front),
which is the space vehicles.js uses. They are converted to Blender space (Z up) on write:
    blender = (x, -z, y)      <- a pure rotation, so face winding is preserved.
The glTF exporter (+Y up) converts back, so the runtime sees the same numbers as vehicles.js.

A Builder accumulates parts into one bmesh. Every face carries a "zone" (atlas region or
special material) in an int layer; UVs are laid out per face into that zone's atlas rect.
"""
import math
import bmesh
import bpy
from mathutils import Matrix, Vector

ZONES = [
    "paint", "accent", "rust", "steel", "iron", "rubber", "tread", "grille", "bedliner",
    "hazard", "decal", "lamp", "chrome", "paintworn", "canvas",
    # special zones -> separate materials
    "glass", "tail", "rim",
]
ZID = {z: i for i, z in enumerate(ZONES)}
# material slot per zone
MAT_SLOTS = ["DD_Body", "DD_Glass", "DD_Taillight", "DD_Rim"]


def zone_slot(z):
    if z == "glass":
        return 1
    if z == "tail":
        return 2
    if z == "rim":
        return 3
    return 0


def to_bl(v):
    return Vector((v[0], -v[2], v[1]))


class Builder:
    def __init__(self, regions):
        self.bm = bmesh.new()
        self.zl = self.bm.faces.layers.int.new("zone")
        self.regions = regions
        self._salt = 0

    # ------------------------------------------------------------------ primitives
    def _tmp(self):
        b = bmesh.new()
        return b, b.faces.layers.int.new("zone")

    def _commit(self, tmp, zl, zone, face_zones=None, bevel=0.0, matrix=None, smooth=False):
        if bevel > 0:
            bmesh.ops.bevel(tmp, geom=list(tmp.edges), offset=bevel, offset_type="OFFSET",
                            segments=1, profile=0.5, affect="EDGES", clamp_overlap=True)
        if matrix is not None:
            bmesh.ops.transform(tmp, matrix=matrix, verts=list(tmp.verts))
        tmp.normal_update()
        for f in tmp.faces:
            z = zone
            if face_zones:
                n = f.normal
                for key, fz in face_zones.items():
                    axis = {"x": 0, "y": 1, "z": 2}[key[1]]
                    sgn = 1 if key[0] == "+" else -1
                    if n[axis] * sgn > 0.85:
                        z = fz
            f[zl] = ZID[z]
        # merge into main bmesh
        vmap = {}
        for v in tmp.verts:
            vmap[v] = self.bm.verts.new(v.co)
        for f in tmp.faces:
            try:
                nf = self.bm.faces.new([vmap[v] for v in f.verts])
            except ValueError:
                continue
            nf[self.zl] = f[zl]
            nf.smooth = smooth
        tmp.free()

    def box(self, c, s, zone="paint", bevel=0.025, face_zones=None, rot=None):
        """Axis-aligned (optionally rotated, euler XYZ radians) chamfered box. c=center, s=size."""
        t, zl = self._tmp()
        bmesh.ops.create_cube(t, size=1.0)
        bmesh.ops.scale(t, vec=Vector(s), verts=list(t.verts))
        bev = min(bevel, min(s) * 0.45)
        if bev > 0:
            bmesh.ops.bevel(t, geom=list(t.edges), offset=bev, offset_type="OFFSET",
                            segments=1, profile=0.5, affect="EDGES", clamp_overlap=True)
        m = Matrix.Translation(Vector(c))
        if rot:
            m = m @ Matrix.Rotation(rot[0], 4, "X") @ Matrix.Rotation(rot[1], 4, "Y") @ Matrix.Rotation(rot[2], 4, "Z")
        self._commit(t, zl, zone, face_zones, 0.0, m)

    def prism(self, profile, x0, x1, zone="paint", bevel=0.02, face_zones=None):
        """Extrude a (z, y) profile polygon (CCW seen from +x) between x0 and x1."""
        t, zl = self._tmp()
        a = [t.verts.new((x0, y, z)) for (z, y) in profile]
        b = [t.verts.new((x1, y, z)) for (z, y) in profile]
        n = len(profile)
        t.faces.new(list(reversed(a)))
        t.faces.new(b)
        for i in range(n):
            j = (i + 1) % n
            t.faces.new([a[i], a[j], b[j], b[i]])
        bmesh.ops.recalc_face_normals(t, faces=list(t.faces))
        if bevel > 0:
            bmesh.ops.bevel(t, geom=list(t.edges), offset=bevel, offset_type="OFFSET",
                            segments=1, profile=0.5, affect="EDGES", clamp_overlap=True)
        self._commit(t, zl, zone, face_zones)

    def cyl(self, c, axis, r, length, segs=10, zone="iron", cap_zone=None, r2=None, bevel=0.0, smooth=True):
        t, zl = self._tmp()
        bmesh.ops.create_cone(t, cap_ends=True, cap_tris=False, segments=segs,
                              radius1=r, radius2=r if r2 is None else r2, depth=length)
        if bevel > 0:
            caps = [e for e in t.edges if all(len(f.verts) > 4 for f in e.link_faces) is False]
            bmesh.ops.bevel(t, geom=list(t.edges), offset=bevel, offset_type="OFFSET",
                            segments=1, profile=0.5, affect="EDGES", clamp_overlap=True)
        rot = Matrix.Identity(4)
        if axis == "x":
            rot = Matrix.Rotation(math.pi / 2, 4, "Y")
        elif axis == "y":
            rot = Matrix.Rotation(math.pi / 2, 4, "X")
        m = Matrix.Translation(Vector(c)) @ rot
        fz = None
        if cap_zone:
            fz = {"+" + axis: cap_zone, "-" + axis: cap_zone}
        self._commit(t, zl, zone, fz, 0.0, m, smooth=False)

    def tube(self, p0, p1, r, zone="iron", segs=6):
        p0, p1 = Vector(p0), Vector(p1)
        d = p1 - p0
        L = d.length
        if L < 1e-5:
            return
        t, zl = self._tmp()
        bmesh.ops.create_cone(t, cap_ends=True, cap_tris=False, segments=segs, radius1=r, radius2=r, depth=L)
        q = Vector((0, 0, 1)).rotation_difference(d.normalized())
        m = Matrix.Translation((p0 + p1) * 0.5) @ q.to_matrix().to_4x4()
        self._commit(t, zl, zone, None, 0.0, m)

    def lathe(self, prof, segs, zone_fn, c=(0, 0, 0), start=0.0):
        """Revolve (x, r) profile around the X axis (wheel axis). zone_fn(i) -> zone for band i."""
        t, zl = self._tmp()
        rings = []
        for k in range(segs):
            a = start + 2 * math.pi * k / segs
            ring = [t.verts.new((c[0] + x, c[1] + r * math.cos(a), c[2] + r * math.sin(a))) for (x, r) in prof]
            rings.append(ring)
        zones = []
        for k in range(segs):
            r0, r1 = rings[k], rings[(k + 1) % segs]
            for i in range(len(prof) - 1):
                f = t.faces.new([r0[i], r0[i + 1], r1[i + 1], r1[i]])
                zones.append((f, zone_fn(i)))
        bmesh.ops.recalc_face_normals(t, faces=list(t.faces))
        t.normal_update()
        for f, z in zones:
            f[zl] = ZID[z]
        vmap = {v: self.bm.verts.new(v.co) for v in t.verts}
        for f in t.faces:
            nf = self.bm.faces.new([vmap[v] for v in f.verts])
            nf[self.zl] = f[zl]
            nf.smooth = True
        t.free()

    # ------------------------------------------------------------------ output
    def to_object(self, name, coll, origin=(0, 0, 0), density=0.22):
        """Lay out UVs, convert to Blender space relative to `origin` (three coords) and link."""
        bm = self.bm
        bm.normal_update()
        uvl = bm.loops.layers.uv.new("UVMap")
        org = Vector(origin)
        for f in bm.faces:
            z = ZONES[f[self.zl]]
            rz = {"glass": "chrome", "tail": "lamp", "rim": "steel"}.get(z, z)
            x0, y0, w, h = self.regions[rz]["uv"]
            n = f.normal
            ax = max(range(3), key=lambda i: abs(n[i]))
            ua, va = [(1, 2), (0, 2), (0, 1)][ax]
            pts = [(l.vert.co[ua], l.vert.co[va]) for l in f.loops]
            if z == "tread":
                pts = [(math.atan2(l.vert.co[2] - 0, l.vert.co[1]) * 0.25, l.vert.co[0]) for l in f.loops]
            mu = min(p[0] for p in pts)
            mv = min(p[1] for p in pts)
            ext_u = max(p[0] for p in pts) - mu
            ext_v = max(p[1] for p in pts) - mv
            d = density / max(w, h) * max(w, h)  # uv units per metre
            m = 0.06
            avail_u, avail_v = w * (1 - 2 * m), h * (1 - 2 * m)
            s = min(d, avail_u / max(ext_u, 1e-4), avail_v / max(ext_v, 1e-4))
            if z in ("decal",):
                s = min(avail_u / max(ext_u, 1e-4), avail_v / max(ext_v, 1e-4))
            self._salt = (self._salt * 1103515245 + 12345) & 0x7FFFFFFF
            ru = (self._salt % 1000) / 1000.0
            rv = ((self._salt // 1000) % 1000) / 1000.0
            ou = x0 + w * m + (avail_u - ext_u * s) * ru
            ov = y0 + h * m + (avail_v - ext_v * s) * rv
            for l, p in zip(f.loops, pts):
                u = ou + (p[0] - mu) * s
                v = ov + (p[1] - mv) * s
                l[uvl].uv = (u, 1.0 - v)  # atlas regions are top-left origin
            f.material_index = zone_slot(z)
        for v in bm.verts:
            v.co = to_bl(v.co - org)
        bm.normal_update()
        me = bpy.data.meshes.new(name)
        bm.to_mesh(me)
        bm.free()
        ob = bpy.data.objects.new(name, me)
        ob.location = to_bl(org)
        coll.objects.link(ob)
        return ob

    def tri_count(self):
        return sum(len(f.verts) - 2 for f in self.bm.faces)
