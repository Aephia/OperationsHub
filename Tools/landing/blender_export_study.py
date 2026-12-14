"""Blender adapter for the reviewed HubStudies scenes. Output is the packer's texture-free GLB."""
import json
import sys
from pathlib import Path

import bpy
import numpy as np


def sample(image, uv):
    w, h = image.size
    if image.name not in pixels:
        data = np.empty(w * h * 4, dtype=np.float32)
        image.pixels.foreach_get(data)
        pixels[image.name] = data.reshape(h, w, 4)
    x, y = ((uv % 1) * (w, h)).astype(int).T
    return pixels[image.name][y, x]


def collect(obj):
    # The preview's bevels and weighted normals are for close-ups. Keep the modeled fittings.
    if obj.type == 'CURVE':
        obj.data.resolution_u = 2
        obj.data.bevel_resolution = 1
        obj = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
        mesh = obj.to_mesh()
    else:
        mesh = obj.data.copy()
    mesh.transform(obj.matrix_world)
    mat = mesh.materials[0]
    mesh.calc_loop_triangles()
    tri = np.empty(len(mesh.loop_triangles) * 3, dtype=np.int32)
    mesh.loop_triangles.foreach_get('loops', tri)
    loops = np.empty(len(mesh.loops), dtype=np.int32)
    mesh.loops.foreach_get('vertex_index', loops)
    pos = np.empty(len(mesh.vertices) * 3, dtype=np.float32)
    mesh.vertices.foreach_get('co', pos)
    normals = np.empty(len(loops) * 3, dtype=np.float32)
    mesh.corner_normals.foreach_get('vector', normals)
    rgb = np.tile(np.array(mat.diffuse_color[:3], dtype=np.float32), (len(loops), 1))
    if mat.name.startswith('Source paint'):
        attr = mesh.color_attributes['Color']
        colors = np.empty(len(attr.data) * 4, dtype=np.float32)
        attr.data.foreach_get('color', colors)
        rgb = colors.reshape(-1, 4)[:, :3]
        if attr.domain == 'POINT':
            rgb = rgb[loops]
        if mesh.uv_layers.get('UV1'):
            image = next(n.image for n in mat.node_tree.nodes if n.type == 'TEX_IMAGE' and 'Decal' in n.image.name)
            uv = np.array([v.uv[:] for v in mesh.uv_layers['UV1'].data])
            paint = sample(image, uv)
            rgb = rgb * (1 - paint[:, 3:]) + paint[:, :3] * paint[:, 3:]
    elif obj.name.startswith('Transfer /'):
        # Cut the transfer mesh at the printed pixels. Discard clear backing so it cannot mask the hull.
        image = next(n.image for n in mat.node_tree.nodes if n.type == 'TEX_IMAGE')
        uv = np.array([v.uv[:] for v in mesh.uv_layers.active.data])
        triangles = tri.reshape(-1, 3)
        paint = sample(image, uv[triangles].mean(axis=1))
        keep = paint[:, 3] >= .45
        tri = triangles[keep].ravel()
        bs = mat.node_tree.nodes.get('Principled BSDF')
        if bs.inputs['Base Color'].is_linked:
            # A transfer can share vertices between different printed colours.
            rgb = np.repeat(paint[keep, :3], 3, axis=0)
        else:
            rgb = np.tile(bs.inputs['Base Color'].default_value[:3], (len(tri), 1))
    if not obj.name.startswith('Transfer /'):
        rgb = rgb[tri]
    chunks.append(np.column_stack((pos.reshape(-1, 3)[loops[tri]], normals.reshape(-1, 3)[tri], rgb)))
    if obj.type == 'CURVE':
        obj.to_mesh_clear()
    else:
        bpy.data.meshes.remove(mesh)


src, out, report = sys.argv[sys.argv.index('--') + 1:][:3]
bpy.ops.wm.open_mainfile(filepath=src, load_ui=False, use_scripts=False)
pixels, chunks = {}, []
for ob in list(bpy.context.scene.objects):
    if ob.type in {'MESH', 'CURVE'} and not ob.hide_render:
        collect(ob)
# One draw per ship in the War Room. Preserve sharp normals and paint boundaries.
corners = np.concatenate(chunks).astype(np.float32)
assert np.isfinite(corners).all()
verts, indices = np.unique(corners, axis=0, return_inverse=True)
mesh = bpy.data.meshes.new('Hull')
mesh.from_pydata(verts[:, :3].tolist(), [], indices.reshape(-1, 3).tolist())
mesh.polygons.foreach_set('use_smooth', [True] * len(mesh.polygons))
mesh.normals_split_custom_set_from_vertices(verts[:, 3:6].tolist())
paint = mesh.color_attributes.new(name='Color', type='FLOAT_COLOR', domain='POINT')
paint.data.foreach_set('color', np.column_stack((verts[:, 6:], np.ones(len(verts)))).astype(np.float32).ravel())
bpy.ops.object.select_all(action='DESELECT')
hull = bpy.data.objects.new('StudioHull', mesh)
bpy.context.scene.collection.objects.link(hull)
hull.select_set(True)
bpy.context.view_layer.objects.active = hull
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', use_selection=True, export_yup=True,
                          export_materials='NONE', export_texcoords=False, export_normals=True,
                          export_vertex_color='ACTIVE', export_active_vertex_color_when_no_material=True,
                          export_animations=False, export_skins=False, export_image_format='NONE')
Path(report).write_text(json.dumps({'kept': [{'name': hull.name}]}), encoding='utf8')
