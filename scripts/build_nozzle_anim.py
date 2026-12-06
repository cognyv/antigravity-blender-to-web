"""Export skinned animated 18-petal nozzle (60_nozzle) from out/model.blend for WebGL.

Run:
  blender -b out/model.blend --factory-startup -P tools/build_nozzle_anim.py
"""
import colorsys
import hashlib
import math
import os
import random
import sys
import time

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WORK = os.path.join(ROOT, "web_work")
TEX = os.path.join(WORK, "tex_nozzle_anim")
os.makedirs(WORK, exist_ok=True)
os.makedirs(TEX, exist_ok=True)
T0 = time.time()

SAMPLE_FRAMES = [202, 204, 206, 208, 210, 212, 214, 216, 218, 220, 222, 224, 227]
BIND_IDX = 6  # frame 214 (middle pose)
PX = 2048


def log(*a):
    print("[nozzle_anim %5.1fs]" % (time.time() - T0), *a, flush=True)


def partcolor(name):
    h = int(hashlib.md5(name.encode()).hexdigest()[:6], 16) / 0xFFFFFF
    r, g, b = colorsys.hsv_to_rgb(
        (h * 0.61803398875 * 7.0) % 1.0,
        0.55 + 0.35 * ((h * 13) % 1.0),
        0.75 + 0.25 * ((h * 29) % 1.0),
    )
    return (r ** 2.2, g ** 2.2, b ** 2.2)


def select_only(objs):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    if objs:
        bpy.context.view_layer.objects.active = objs[0]


scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
try:
    cp = bpy.context.preferences.addons["cycles"].preferences
    for kind in ("OPTIX", "CUDA"):
        try:
            cp.compute_device_type = kind
            cp.get_devices()
            if any(d.type == kind for d in cp.devices):
                for d in cp.devices:
                    d.use = d.type == kind
                scene.cycles.device = "GPU"
                break
        except Exception:
            continue
except Exception:
    pass

origin_ob = bpy.data.objects["ENGINE"]
col = bpy.data.collections["60_nozzle"]
src_objs = [o for o in col.all_objects if o.type == "MESH" and not o.hide_render]
log(f"Found {len(src_objs)} mesh objects in 60_nozzle")

# 1. Sample relative matrices across nozzle actuation
mats = {o.name: [] for o in src_objs}
for f in SAMPLE_FRAMES:
    scene.frame_set(f)
    inv_orig = origin_ob.matrix_world.inverted()
    for o in src_objs:
        mats[o.name].append((inv_orig @ o.matrix_world).copy())

moving_names, static_names = [], []
for o in src_objs:
    m0 = mats[o.name][0]
    diff = max(abs(a - b) for m in mats[o.name][1:] for ra, rb in zip(m, m0) for a, b in zip(ra, rb))
    (moving_names if diff > 1e-5 else static_names).append(o.name)
log(f"Moving: {len(moving_names)} | Static: {len(static_names)}")

# 2. Freeze copies at bind pose in ENGINE root space
scene.frame_set(SAMPLE_FRAMES[BIND_IDX])
dg = bpy.context.evaluated_depsgraph_get()
keep = bpy.data.collections.new("NOZZLE_WEB")
scene.collection.children.link(keep)

copies = {}
for o in src_objs:
    ev = o.evaluated_get(dg)
    me = bpy.data.meshes.new_from_object(ev, preserve_all_data_layers=True, depsgraph=dg)
    me.materials.clear()
    for s in o.material_slots:
        me.materials.append(s.material)
    m_bind = mats[o.name][BIND_IDX]
    me.transform(m_bind)
    at = me.attributes.new("_PARTCOLOR", "FLOAT_VECTOR", "POINT")
    at.data.foreach_set("vector", np.tile(np.array(partcolor(o.name), np.float32), len(me.vertices)))
    c = bpy.data.objects.new("w_" + o.name, me)
    c.matrix_world = Matrix.Identity(4)
    keep.objects.link(c)
    c["src"] = o.name
    copies[o.name] = c

# Remove everything else
for o in list(bpy.data.objects):
    if o.name not in keep.objects:
        bpy.data.objects.remove(o, do_unlink=True)
for c in list(scene.collection.children):
    if c != keep:
        scene.collection.children.unlink(c)

# 3. Split into petals vs hardware for 2K PBR bakes, and assign vertex groups for moving parts
moving_set = set(moving_names)
for name in moving_names:
    c = copies[name]
    vg = c.vertex_groups.new(name="b_" + name)
    vg.add(list(range(len(c.data.vertices))), 1.0, "REPLACE")

# Prepare per-object attributes for procedural shaders before joining
random.seed(7)
for c in copies.values():
    me = c.data
    n = len(me.vertices)
    co = np.empty(n * 3, np.float32)
    me.vertices.foreach_get("co", co)
    no = np.empty(n * 3, np.float32)
    me.vertex_normals.foreach_get("vector", no)
    c3 = co.reshape(-1, 3)
    lo3 = c3.min(0) if n else np.zeros(3, np.float32)
    span = np.maximum((c3.max(0) - lo3) if n else np.ones(3, np.float32), 1e-9)
    gen = ((c3 - lo3) / span).astype(np.float32).ravel()
    for aname, arr in (("objco", co), ("objno", no), ("objgen", gen)):
        at = me.attributes.new(aname, "FLOAT_VECTOR", "POINT")
        at.data.foreach_set("vector", arr)
    at = me.attributes.new("objrand", "FLOAT", "POINT")
    at.data.foreach_set("value", np.full(n, random.random(), np.float32))

done_mats = set()
for c in copies.values():
    for m in c.data.materials:
        if not m or m.name in done_mats or m.node_tree is None:
            continue
        done_mats.add(m.name)
        nt = m.node_tree
        for nd in list(nt.nodes):
            if nd.type == "TEX_COORD":
                for outn, attn in (("Object", "objco"), ("Normal", "objno"), ("Generated", "objgen")):
                    if nd.outputs[outn].is_linked:
                        at = nt.nodes.new("ShaderNodeAttribute")
                        at.attribute_name = attn
                        at.attribute_type = "GEOMETRY"
                        for l in list(nd.outputs[outn].links):
                            nt.links.new(at.outputs["Vector"], l.to_socket)
            if nd.type in ("TEX_NOISE", "TEX_VORONOI", "TEX_WAVE", "TEX_MAGIC", "TEX_GRADIENT", "TEX_CHECKER", "TEX_BRICK") and not nd.inputs["Vector"].is_linked:
                at = nt.nodes.new("ShaderNodeAttribute")
                at.attribute_name = "objgen"
                at.attribute_type = "GEOMETRY"
                nt.links.new(at.outputs["Vector"], nd.inputs["Vector"])
            if nd.type == "OBJECT_INFO" and nd.outputs["Random"].is_linked:
                at = nt.nodes.new("ShaderNodeAttribute")
                at.attribute_name = "objrand"
                at.attribute_type = "GEOMETRY"
                for l in list(nd.outputs["Random"].links):
                    nt.links.new(at.outputs["Fac"], l.to_socket)


# 4. Join static into one mesh, moving into one skinned mesh
def join_list(objs, new_name):
    select_only(objs)
    with bpy.context.temp_override(active_object=objs[0], selected_editable_objects=objs, selected_objects=objs):
        bpy.ops.object.join()
    objs[0].name = new_name
    return objs[0]


static_obj = join_list([copies[n] for n in static_names], "nozzle_static")
moving_obj = join_list([copies[n] for n in moving_names], "nozzle_moving")
both = [static_obj, moving_obj]

# 5. Smart UV + Bake basecolor & ORM from procedural shaders
for o in both:
    uvs = o.data.uv_layers
    if uvs.get("atlas") is None:
        a = uvs.new(name="atlas")
        uvs.active = a
select_only(both)
bpy.ops.object.mode_set(mode="EDIT")
bpy.ops.mesh.select_all(action="SELECT")
bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=2.5 / PX, area_weight=0.0, correct_aspect=True, scale_to_bounds=False)
bpy.ops.object.mode_set(mode="OBJECT")
log("UV unwrapped")


def out_node(nt):
    for n in nt.nodes:
        if n.type == "OUTPUT_MATERIAL" and n.is_active_output:
            return n
    return next(n for n in nt.nodes if n.type == "OUTPUT_MATERIAL")


def bsdf_of(nt):
    o = out_node(nt)
    if o.inputs["Surface"].links:
        n = o.inputs["Surface"].links[0].from_node
        if n.type == "BSDF_PRINCIPLED":
            return n
    return next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)


def rewire(mat, img, kind):
    nt = mat.node_tree
    tex = nt.nodes.get("__bake_tex") or nt.nodes.new("ShaderNodeTexImage")
    tex.name = "__bake_tex"
    tex.image = img
    nt.nodes.active = tex
    em = nt.nodes.get("__bake_em") or nt.nodes.new("ShaderNodeEmission")
    em.name = "__bake_em"
    b = bsdf_of(nt)
    if kind == "basecolor":
        if b and b.inputs["Base Color"].links:
            nt.links.new(b.inputs["Base Color"].links[0].from_socket, em.inputs["Color"])
        elif b:
            em.inputs["Color"].default_value = b.inputs["Base Color"].default_value
    else:
        cc = nt.nodes.get("__bake_cc") or nt.nodes.new("ShaderNodeCombineColor")
        cc.name = "__bake_cc"
        cc.inputs["Red"].default_value = 1.0
        for s_in, chan in (("Roughness", "Green"), ("Metallic", "Blue")):
            if b and b.inputs[s_in].links:
                nt.links.new(b.inputs[s_in].links[0].from_socket, cc.inputs[chan])
            else:
                cc.inputs[chan].default_value = b.inputs[s_in].default_value if b else 0.5
        nt.links.new(cc.outputs[0], em.inputs["Color"])
    out = out_node(nt)
    for l in list(out.inputs["Surface"].links):
        nt.links.remove(l)
    nt.links.new(em.outputs["Emission"], out.inputs["Surface"])


bake_mats = {m for o in both for m in o.data.materials if m and m.node_tree}
scene.cycles.samples = 6
scene.render.bake.use_clear = True
images = {}
for kind, space in (("basecolor", "sRGB"), ("orm", "Non-Color")):
    im = bpy.data.images.new(f"nozzle_anim_{kind}", PX, PX, alpha=False)
    im.colorspace_settings.name = space
    for m in bake_mats:
        rewire(m, im, kind)
    select_only(both)
    bpy.ops.object.bake(type="EMIT", margin=8, use_clear=True, target="IMAGE_TEXTURES")
    images[kind] = im
    log("Baked", kind)

for o in both:
    for u in [u for u in o.data.uv_layers if u.name != "atlas"]:
        o.data.uv_layers.remove(u)
    o.data.uv_layers["atlas"].active = True
    o.data.uv_layers["atlas"].active_render = True

# 6. Bake AO into vertex colors
world = scene.world or bpy.data.worlds.new("w")
scene.world = world
world.light_settings.distance = 0.04
for o in both:
    for a in list(o.data.color_attributes):
        o.data.color_attributes.remove(a)
    ca = o.data.color_attributes.new("AO", "BYTE_COLOR", "CORNER")
    o.data.color_attributes.active_color = ca
    o.data.attributes.default_color_name = "AO"
    o.data.attributes.active_color_name = "AO"
scene.cycles.samples = 48
select_only(both)
bpy.ops.object.bake(type="AO", target="VERTEX_COLORS", use_clear=True)
for o in both:
    a = o.data.color_attributes["AO"]
    buf = np.empty(len(a.data) * 4, np.float32)
    a.data.foreach_get("color", buf)
    buf = buf.reshape(-1, 4)
    v = 0.28 + 0.72 * buf[:, 0]
    buf[:, 0] = buf[:, 1] = buf[:, 2] = v
    buf[:, 3] = 1
    a.data.foreach_set("color", buf.ravel())
log("Baked AO vertex colors")


# 7. Final baked PBR materials (preserving nozzle_scorch emissive slot)
def make_mat(name, glow=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    o = nt.nodes.new("ShaderNodeOutputMaterial")
    b = nt.nodes.new("ShaderNodeBsdfPrincipled")
    tc = nt.nodes.new("ShaderNodeTexImage")
    tc.image = images["basecolor"]
    to = nt.nodes.new("ShaderNodeTexImage")
    to.image = images["orm"]
    sp = nt.nodes.new("ShaderNodeSeparateColor")
    va = nt.nodes.new("ShaderNodeVertexColor")
    va.layer_name = "AO"
    mx = nt.nodes.new("ShaderNodeMix")
    mx.data_type = "RGBA"
    mx.blend_type = "MULTIPLY"
    mx.inputs["Factor"].default_value = 1.0
    nt.links.new(tc.outputs["Color"], mx.inputs[6])
    nt.links.new(va.outputs["Color"], mx.inputs[7])
    nt.links.new(mx.outputs[2], b.inputs["Base Color"])
    nt.links.new(to.outputs["Color"], sp.inputs["Color"])
    nt.links.new(sp.outputs["Green"], b.inputs["Roughness"])
    nt.links.new(sp.outputs["Blue"], b.inputs["Metallic"])
    if glow:
        b.inputs["Emission Color"].default_value = (*glow, 1.0)
        b.inputs["Emission Strength"].default_value = 1.0
    nt.links.new(b.outputs["BSDF"], o.inputs["Surface"])
    m.use_backface_culling = False
    return m


mat_main = make_mat("nozzle_anim_mat")
mat_scorch = make_mat("nozzle_scorch", glow=(1.0, 0.35, 0.08))
for o in both:
    hot_idx = {i for i, m in enumerate(o.data.materials) if m and m.name == "60_nozzle_inner_scorch"}
    for p in o.data.polygons:
        p.material_index = 1 if p.material_index in hot_idx else 0
    o.data.materials.clear()
    o.data.materials.append(mat_main)
    if hot_idx:
        o.data.materials.append(mat_scorch)

# 8. Build NOZZLE_RIG Armature with 58 rest-identity bones at origin
arm_data = bpy.data.armatures.new("NOZZLE_RIG")
arm_obj = bpy.data.objects.new("NOZZLE_RIG", arm_data)
keep.objects.link(arm_obj)
select_only([arm_obj])
bpy.ops.object.mode_set(mode="EDIT")
for name in moving_names:
    eb = arm_data.edit_bones.new("b_" + name)
    eb.head = Vector((0.0, 0.0, 0.0))
    eb.tail = Vector((0.0, 0.1, 0.0))
    eb.roll = 0.0
bpy.ops.object.mode_set(mode="OBJECT")

# Parent moving_obj & static_obj to arm_obj
moving_obj.parent = arm_obj
mod = moving_obj.modifiers.new("Armature", "ARMATURE")
mod.object = arm_obj
static_obj.parent = arm_obj

# 9. Keyframe all 58 bones across frames 1..25 (24 fps = 1.0 s clip)
scene.frame_start = 1
scene.frame_end = 25
bpy.ops.object.mode_set(mode="POSE")
for i, _ in enumerate(SAMPLE_FRAMES):
    kf = 1 + i * 2
    for name in moving_names:
        pb = arm_obj.pose.bones["b_" + name]
        pb.rotation_mode = "QUATERNION"
        delta = mats[name][i] @ mats[name][BIND_IDX].inverted()
        loc, quat, _ = delta.decompose()
        pb.location = loc
        pb.rotation_quaternion = quat
        pb.keyframe_insert("location", frame=kf)
        pb.keyframe_insert("rotation_quaternion", frame=kf)
bpy.ops.object.mode_set(mode="OBJECT")

# Set linear interpolation for smooth scrubbing
if arm_obj.animation_data and arm_obj.animation_data.action:
    act = arm_obj.animation_data.action
    act.name = "NozzleActuate"
    for fc in getattr(act, "fcurves", []):
        for kp in fc.keyframe_points:
            kp.interpolation = "LINEAR"

# 10. Export GLB
out_raw = os.path.join(WORK, "nozzle_anim_raw.glb")
select_only([arm_obj, moving_obj, static_obj])
bpy.ops.export_scene.gltf(
    filepath=out_raw,
    export_format="GLB",
    use_selection=True,
    export_apply=False,
    export_attributes=True,
    export_animations=True,
    export_skins=True,
    export_materials="EXPORT",
    export_image_format="JPEG",
    export_jpeg_quality=92,
    export_yup=True,
)
log("Exported", out_raw, os.path.getsize(out_raw), "bytes")
