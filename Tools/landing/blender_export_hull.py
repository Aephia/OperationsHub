# blender_export_hull.py - runs INSIDE Blender (blender -b -P this -- <in.fbx|gltf> <out.glb|-> <report.json>)
# Imports one hull, keeps only render meshes (drops LODs, locators, collision/proxy, empties), bakes every world
# transform into the vertices (each node is identity), strips materials and UVs, centres the hull on the
# origin (hull = non-vfx meshes) and writes a GLB (Y-up, positions + normals; with 'paint' also COLOR_0). If <out> is "-",
# only the report is written (inspect mode). Part names are kept exactly.
import bpy, sys, os, json
from mathutils import Vector

argv = sys.argv[sys.argv.index('--') + 1:]
src, out, rep = argv[0], argv[1], argv[2]
# a 4th argument 'paint' keeps the hull's livery: the source's corner colour attribute (the same paint the Battle
# Arena shows, 2026-12-08) is exported as COLOR_0, linear, and nothing else about the mesh changes
# 'paint:{"hull": [r,g,b], "deck": [r,g,b], "sharp": n}' paints by rule instead, for the hulls the game tints because
# their source has no usable livery: deck colour where the surface faces up, hull colour elsewhere, blended by
# max(normal.up, 0) ^ sharp - the game material's deck mask (M_HullPBR DeckSharpness). Colours are linear.
# 'paint:{"from": "<path to a game *_VP.fbx>"}' carries the game's own projected paint instead (2026-12-14, Pearce T1,
# whose source has no livery and which the game paints with a projection rather than a tint): the VP file is the same
# hull re-exported with the paint packed in UV channels (UV2 = (R, 1-G), UV3 = (B, 0), linear). Each hub corner takes
# the paint of the matching VP corner: same-named part with identical vertices -> by index (exact); else the nearest VP
# vertex. The distance of every corner to its source is reported, and the export refuses past 5 % of the hull length.
PAINT = len(argv) > 3 and argv[3].startswith('paint')
TINT = json.loads(argv[3][6:]) if PAINT and len(argv[3]) > 6 else None
FROM = TINT.get('from') if TINT else None


def read_vp(path):
    """Import the VP FBX alone and return {part name: {pos, nrm, loopv, rgb}} as plain lists (world space)."""
    bpy.ops.wm.read_homefile(use_empty=True)
    bpy.ops.import_scene.fbx(filepath=path)
    bpy.context.view_layer.update()
    res = {}
    for o in bpy.data.objects:
        if o.type != 'MESH':
            continue
        me = o.data
        if 'UV2' not in me.uv_layers or 'UV3' not in me.uv_layers:
            continue
        rg, b = me.uv_layers['UV2'], me.uv_layers['UV3']
        res[o.name] = {
            'pos': [tuple(o.matrix_world @ v.co) for v in me.vertices],
            'loopv': [lp.vertex_index for lp in me.loops],
            'nrm': [tuple(n.vector) for n in me.corner_normals],
            'rgb': [(rg.data[i].uv[0], 1.0 - rg.data[i].uv[1], b.data[i].uv[0]) for i in range(len(me.loops))],
        }
    return res


VP = read_vp(FROM) if FROM else None
VP_DIST = []   # per hub corner: distance to the nearest VP vertex (an independent measure, whatever the mode)


def paint_from_vp(name, me, ca):
    """Fill ca (CORNER, float) from VP; return a per-part report."""
    from mathutils.kdtree import KDTree
    src = VP.get(name)
    allv = [(pn, i) for pn, p in VP.items() for i in range(len(p['pos']))]
    kd = KDTree(len(allv))
    for k, (pn, i) in enumerate(allv):
        kd.insert(Vector(VP[pn]['pos'][i]), k)
    kd.balance()
    # corners of each VP vertex, for the nearest mode
    corners = {}
    for pn, p in VP.items():
        for li, vi in enumerate(p['loopv']):
            corners.setdefault((pn, vi), []).append(li)
    ident = False
    if src and len(src['pos']) == len(me.vertices) and len(src['loopv']) == len(me.loops):
        dev = max((Vector(src['pos'][v.index]) - v.co).length for v in me.vertices)
        same_topo = all(lp.vertex_index == src['loopv'][lp.index] for lp in me.loops)
        ident = same_topo and dev < 1e-3
    nrm = me.corner_normals
    n_near = 0
    dmax = 0.0
    for lp in me.loops:
        co = me.vertices[lp.vertex_index].co
        _, k, d = kd.find(co)
        VP_DIST.append(d)
        if ident:
            rgb = src['rgb'][lp.index]
        else:
            pn, vi = allv[k]
            cl = corners[(pn, vi)]
            q = VP[pn]
            best = max(cl, key=lambda li: Vector(q['nrm'][li]).dot(nrm[lp.index].vector))
            rgb = q['rgb'][best]
            n_near += 1
        ca.data[lp.index].color = (rgb[0], rgb[1], rgb[2], 1.0)
    return {'part': name, 'mode': 'index' if ident else 'nearest', 'corners': len(me.loops), 'nearest_mode_corners': n_near,
            'vp_part_found': bool(src)}


def drop(n):
    n = n.lower()
    return ('lod' in n or n.startswith('ucx_') or n.startswith('loc_') or n.startswith('ubx_') or n.startswith('usp_')
            or 'collision' in n or 'proxy' in n)


def is_vfx(n):
    return n.lower().startswith('mesh_vfx')


bpy.ops.wm.read_homefile(use_empty=True)
ext = os.path.splitext(src)[1].lower()
if ext == '.fbx':
    bpy.ops.import_scene.fbx(filepath=src)
else:
    bpy.ops.import_scene.gltf(filepath=src)
bpy.context.view_layer.update()
dg = bpy.context.evaluated_depsgraph_get()

report = {'paint': bool(PAINT), 'tint': TINT, 'src': src, 'unit_scale': bpy.context.scene.unit_settings.scale_length, 'all': [], 'kept': []}
parts = []  # (name, verts[world], tris list, normals)
for o in list(bpy.data.objects):
    if o.type != 'MESH':
        report['all'].append([o.name, o.type, 'dropped-nonmesh'])
        continue
    if drop(o.name):
        report['all'].append([o.name, 'MESH', 'dropped'])
        continue
    report['all'].append([o.name, 'MESH', 'kept'])
    parts.append(o)

# bake: evaluated mesh into world space on a fresh object
col = bpy.data.collections.new('hullout')
bpy.context.scene.collection.children.link(col)
new_objs = []
for o in parts:
    oe = o.evaluated_get(dg)
    me = bpy.data.meshes.new_from_object(oe)
    me.transform(o.matrix_world)
    me.update()
    for uv in list(me.uv_layers):
        me.uv_layers.remove(uv)
    keep = None
    if PAINT and len(me.color_attributes):
        keep = (me.color_attributes.get('Color') or me.color_attributes[0]).name
    for ca in list(me.color_attributes):
        if ca.name != keep:
            me.color_attributes.remove(ca)
    if PAINT and VP is not None and not is_vfx(o.name):
        for ca in list(me.color_attributes):
            me.color_attributes.remove(ca)
        ca = me.color_attributes.new('Color', 'FLOAT_COLOR', 'CORNER')
        mp = paint_from_vp(o.name, me, ca)
        report.setdefault('paint_from', []).append(mp)
    elif PAINT and TINT and 'hull' in TINT and not is_vfx(o.name):
        for ca in list(me.color_attributes):
            me.color_attributes.remove(ca)
        ca = me.color_attributes.new('Color', 'FLOAT_COLOR', 'CORNER')
        h, d, sh = TINT['hull'], TINT['deck'], float(TINT.get('sharp', 4))
        nrm = me.corner_normals
        for i, cd in enumerate(ca.data):
            k = max(0.0, nrm[i].vector.z) ** sh          # the mesh is in world space here, Z up
            cd.color = (h[0] + (d[0] - h[0]) * k, h[1] + (d[1] - h[1]) * k, h[2] + (d[2] - h[2]) * k, 1.0)
    if PAINT:
        if not len(me.color_attributes):   # a part with no paint: mid grey, so every primitive carries COLOR_0
            ca = me.color_attributes.new('Color', 'FLOAT_COLOR', 'CORNER')
            for d in ca.data:
                d.color = (0.22, 0.22, 0.22, 1.0)
        me.color_attributes.active_color = me.color_attributes[0]
        me.color_attributes.render_color_index = 0
    me.materials.clear()
    nm = o.name
    no = bpy.data.objects.new(nm + '__tmp', me)
    col.objects.link(no)
    new_objs.append((nm, no, me))

# remove originals so names are free, then rename
for o in list(bpy.data.objects):
    if o not in [x[1] for x in new_objs]:
        bpy.data.objects.remove(o, do_unlink=True)
for m in list(bpy.data.meshes):
    if m.users == 0:
        bpy.data.meshes.remove(m)
for nm, no, me in new_objs:
    no.name = nm
    me.name = nm

# hull centre from non-vfx meshes (fallback: all)
hull = [x for x in new_objs if not is_vfx(x[0])] or new_objs
pts = [v.co for _, _, me in hull for v in me.vertices]
mn = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
mx = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
ctr = (mn + mx) / 2
for nm, no, me in new_objs:
    me.transform(__import__('mathutils').Matrix.Translation(-ctr))
    me.update()
    me.calc_loop_triangles()
    ws = [v.co for v in me.vertices]
    report['kept'].append({'name': nm, 'verts': len(me.vertices), 'tris': len(me.loop_triangles),
                           'vfx': is_vfx(nm)})
report['bbox_dims_blender_zup'] = [mx.x - mn.x, mx.y - mn.y, mx.z - mn.z]
report['centre_shift'] = [ctr.x, ctr.y, ctr.z]

if FROM:
    length = max(report['bbox_dims_blender_zup'])
    mean_d = sum(VP_DIST) / len(VP_DIST) if VP_DIST else float('inf')
    max_d = max(VP_DIST) if VP_DIST else float('inf')
    report['paint_match'] = {'hull_length': length, 'mean_dist': mean_d, 'max_dist': max_d,
                             'mean_frac': mean_d / length, 'max_frac': max_d / length,
                             'corners': len(VP_DIST)}
    print('PAINT_MATCH mean %.6f max %.6f of hull length %.3f' % (mean_d / length, max_d / length, length))
    if max_d > 0.05 * length or not VP_DIST:
        with open(rep, 'w', encoding='utf-8') as f:
            json.dump(report, f, indent=1)
        if out != '-' and os.path.exists(out):
            os.remove(out)
        print('PAINT_REFUSED: nearest paint source is over 5 percent of the hull length away')
        sys.exit(3)
if out != '-':
    bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', export_yup=True, export_apply=False,
                              export_materials='NONE', export_texcoords=False, export_normals=True,
                              export_tangents=False, export_attributes=False, export_vertex_color='ACTIVE' if PAINT else 'NONE',
                              export_active_vertex_color_when_no_material=PAINT,
                              export_animations=False, export_skins=False, export_cameras=False,
                              export_lights=False, export_image_format='NONE', use_selection=False)
    report['out'] = out
with open(rep, 'w', encoding='utf-8') as f:
    json.dump(report, f, indent=1)
print('HULL_DONE', rep)
