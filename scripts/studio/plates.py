"""Path-traced plates of the enclosures (Blender 5.3, `pip install bpy`).

    python plates.py <glb dir> <out dir> <model> [--size 1920x960] [--samples 20] [--only shot,shot]

Every lamp and every LED ring is written as its own linear layer (light groups),
so film.py can switch, tint and animate them without rendering again.
"""
import json, math, sys
import bpy
from mathutils import Vector, Matrix

args = sys.argv[1:]
sys.path.insert(0, __file__.rsplit('/', 1)[0])
flag = lambda n, d=None: args[args.index(n) + 1] if n in args else d
folder, target, model = args[:3]
ON = True
W, H = map(int, flag('--size', '1760x880').split('x'))
LED = '#ffffff'                    # layers are white; film.py tints them
spec = json.load(open(f'{folder}/{model}.json'))
s, floor_y = spec['spec'], spec['floor']
MM = .3 / s['height']                # every case is brought to 300 mm, one room fits all


def linear(code):
    v = [int(code[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return [c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4 for c in v] + [1]


bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
bpy.ops.import_scene.gltf(filepath=f'{folder}/{model}.glb')
root = bpy.data.objects.new('root', None); scene.collection.objects.link(root)
parts = [o for o in scene.objects if o.type == 'MESH']
for o in parts:
    top = o
    while top.parent and top.parent is not root: top = top.parent
    if top is not root: top.parent = root
root.scale = (MM,) * 3
GROUND = -.1604
root.location.z = GROUND - floor_y * MM
bpy.context.view_layer.update()


def node(t, kind, links=None, **props):
    n = t.nodes.new(kind)
    for k, v in props.items(): setattr(n, k, v)
    for k, v in (links or {}).items():
        if isinstance(v, bpy.types.NodeSocket): t.links.new(v, n.inputs[k])
        else: n.inputs[k].default_value = v
    return n


def span(t, v, a, b, c, d): return node(t, 'ShaderNodeMapRange', {0: v, 1: a, 2: b, 3: c, 4: d}).outputs[0]


def clear(m):
    if not m.node_tree: m.use_nodes = True
    t = m.node_tree; t.nodes.clear(); return t


def coat(m, color, metallic, rough, *, life=0, chips=0, corners=1.0, grain=0, size=900, swing=.12, tone=.12, brushed=0, bevel=.45, clear_coat=0, scratches=.0, wear=0, dusty=0):
    """grain: height in mm. brushed: anisotropy along the sheet. bevel: radius in mm."""
    t = clear(m)
    where = node(t, 'ShaderNodeNewGeometry')
    pos = node(t, 'ShaderNodeVectorMath', {0: where.outputs['Position'], 1: (7.31, 5.17, 3.73)}, operation='ADD').outputs[0]
    big = node(t, 'ShaderNodeTexNoise', {'Vector': pos, 'Scale': 9, 'Detail': 5, 'Roughness': .62}).outputs[0]
    fine = node(t, 'ShaderNodeTexNoise', {'Vector': pos, 'Scale': size, 'Detail': 3}).outputs[0]
    c = linear(color)
    lo = [x * (1 - tone) for x in c[:3]] + [1]; hi = [min(1, x * (1 + tone)) for x in c[:3]] + [1]
    base = node(t, 'ShaderNodeMix', {0: span(t, big, .35, .65, 0, 1), 6: lo, 7: hi}, data_type='RGBA').outputs[2]
    r = span(t, big, .32, .68, rough - swing / 2, rough + swing / 2)
    height = fine
    if brushed:
        flat = node(t, 'ShaderNodeMapping', {'Vector': pos, 'Scale': (9, 9, 4300) if brushed > 0 else (4300, 9, 9)}).outputs[0]
        lines = node(t, 'ShaderNodeTexNoise', {'Vector': flat, 'Scale': 1, 'Detail': 4, 'Roughness': .7}).outputs[0]
        r = node(t, 'ShaderNodeMath', {0: r, 1: span(t, lines, .3, .7, -.075, .075)}, operation='ADD').outputs[0]
        height = lines
    if scratches:
        warp = node(t, 'ShaderNodeMapping', {'Vector': pos, 'Rotation': (.4, .9, .7), 'Scale': (5, 260, 5)}).outputs[0]
        cut = node(t, 'ShaderNodeTexNoise', {'Vector': warp, 'Scale': 1, 'Detail': 2}).outputs[0]
        r = node(t, 'ShaderNodeMath', {0: r, 1: span(t, cut, .70, .76, 0, scratches)}, operation='ADD').outputs[0]
    # The bevel shader rounds every edge the model leaves razor sharp.
    soft = node(t, 'ShaderNodeBevel', {'Radius': bevel * MM}, samples=6).outputs[0]
    normal = node(t, 'ShaderNodeBump', {'Height': height, 'Distance': max(grain, 1e-4) * MM, 'Strength': 1, 'Normal': soft}).outputs[0]
    if wear:
        # Paint rubbed off where the bevel turns: compare the rounded normal with the flat one.
        turn = node(t, 'ShaderNodeVectorMath', {0: soft, 1: where.outputs['True Normal']}, operation='DOT_PRODUCT').outputs['Value']
        edge = span(t, node(t, 'ShaderNodeMath', {0: turn, 1: span(t, big, .3, .7, -.05, .05)}, operation='ADD').outputs[0], .93, .80, 0, wear)
        base = node(t, 'ShaderNodeMix', {0: edge, 6: base, 7: (.32, .32, .33, 1)}, data_type='RGBA').outputs[2]
    p = node(t, 'ShaderNodeBsdfPrincipled', {'Base Color': base, 'Metallic': metallic, 'Roughness': r, 'Normal': normal, 'Coat Weight': clear_coat, 'Coat Roughness': .08})
    if dusty:
        # Handling marks and dust from the scan, so a painted panel is never one flat tone.
        g = node(t, 'ShaderNodeVectorMath', {0: where.outputs['True Normal'], 1: where.outputs['True Normal']}, operation='ABSOLUTE').outputs[0]
        nx = node(t, 'ShaderNodeSeparateXYZ', {0: g}); at = node(t, 'ShaderNodeSeparateXYZ', {0: pos})
        side = node(t, 'ShaderNodeCombineXYZ', {0: at.outputs[1], 1: at.outputs[2]}).outputs[0]; front = node(t, 'ShaderNodeCombineXYZ', {0: at.outputs[0], 1: at.outputs[2]}).outputs[0]
        uv = node(t, 'ShaderNodeMix', {0: nx.outputs[0], 4: front, 5: side}, data_type='VECTOR').outputs[1]
        marks = scan(t, 'Metal035_2K_Roughness.jpg', node(t, 'ShaderNodeMapping', {'Vector': uv, 'Scale': (3.1, 3.1, 1)}).outputs[0])
        fluff = node(t, 'ShaderNodeTexNoise', {'Vector': pos, 'Scale': 520, 'Detail': 6, 'Roughness': .8}).outputs[0]
        t.links.new(node(t, 'ShaderNodeMath', {0: r, 1: span(t, marks, .17, .31, .14, -.1)}, operation='ADD').outputs[0], p.inputs['Roughness'])
        veil = node(t, 'ShaderNodeMath', {0: span(t, fluff, .45, .65, .2, 1.6), 1: dusty}, operation='MULTIPLY').outputs[0]
        coated = node(t, 'ShaderNodeMixShader', {0: veil, 1: p.outputs[0], 2: node(t, 'ShaderNodeBsdfDiffuse', {'Color': (.36, .35, .33, 1)}).outputs[0]}).outputs[0]
        node(t, 'ShaderNodeOutputMaterial', {'Surface': lived(t, coated, life, chips, corners) if life else coated}); return
    if brushed:
        p.inputs['Anisotropic'].default_value = .6
        t.links.new(node(t, 'ShaderNodeCombineXYZ', {1: 1.0}).outputs[0], p.inputs['Tangent'])
    node(t, 'ShaderNodeOutputMaterial', {'Surface': lived(t, p.outputs[0], life, chips, corners) if life else p.outputs[0]})


def lived(t, shader, dust=.5, chips=0, corners=1.0):
    """What months on a shelf leave behind: settled dust, lint, thumb marks and, on paint, tiny chips on the edges."""
    M = lambda op, a, b=0: node(t, 'ShaderNodeMath', {0: a, 1: b}, operation=op).outputs[0]
    geo = node(t, 'ShaderNodeNewGeometry'); pos = geo.outputs['Position']
    N = lambda scale, detail=4, rough=.6: node(t, 'ShaderNodeTexNoise', {'Vector': pos, 'Scale': scale, 'Detail': detail, 'Roughness': rough}).outputs[0]
    up = span(t, node(t, 'ShaderNodeSeparateXYZ', {0: geo.outputs['True Normal']}).outputs[2], .2, .9, .16, 1)
    # Dust hides in corners: the occlusion of the last few millimetres finds them.
    nook = span(t, node(t, 'ShaderNodeAmbientOcclusion', {'Distance': .007}, samples=6, only_local=False).outputs['AO'], .35, .85, 1, 0)
    patch = span(t, N(26, 5), .42, .62, .1, 1); fluff = span(t, N(1500, 3, .8), .42, .62, .2, 1)
    cell = node(t, 'ShaderNodeTexVoronoi', {'Vector': pos, 'Scale': 210}); seed = node(t, 'ShaderNodeSeparateColor', {0: cell.outputs['Color']}).outputs
    grain = M('MULTIPLY', M('LESS_THAN', cell.outputs['Distance'], M('MULTIPLY', seed[1], .115)), M('GREATER_THAN', seed[0], .72))
    film = M('ADD', M('MULTIPLY', M('MULTIPLY', patch, fluff), M('MULTIPLY', up, .13)), M('MULTIPLY', M('MULTIPLY', nook, fluff), .42 * corners))
    veil = M('MINIMUM', M('MULTIPLY', M('ADD', film, M('MULTIPLY', grain, .12)), dust), .8)
    out = node(t, 'ShaderNodeMixShader', {0: veil, 1: shader, 2: node(t, 'ShaderNodeBsdfDiffuse', {'Color': (.40, .385, .36, 1)}).outputs[0]}).outputs[0]
    if chips:
        round_ = node(t, 'ShaderNodeBevel', {'Radius': 1.1 * MM}, samples=6).outputs[0]
        turn = node(t, 'ShaderNodeVectorMath', {0: round_, 1: geo.outputs['True Normal']}, operation='DOT_PRODUCT').outputs['Value']
        bare = M('MULTIPLY', span(t, turn, .965, .90, 0, 1), span(t, N(310, 4, .75), .57, .62, 0, chips))
        out = node(t, 'ShaderNodeMixShader', {0: bare, 1: out, 2: node(t, 'ShaderNodeBsdfPrincipled', {'Base Color': (.5, .5, .51, 1), 'Metallic': 1, 'Roughness': .38}).outputs[0]}).outputs[0]
    return out


SCANS = flag('--scans', folder + '/../tex')
images = {}


def scan(t, file, vector, data=True):
    """A photographed surface (CC0: ambientCG Metal009, Metal035; Poly Haven concrete via fitout-assets)."""
    if file not in images:
        images[file] = bpy.data.images.load(f'{SCANS}/{file}'); images[file].colorspace_settings.name = 'Non-Color'
    n = node(t, 'ShaderNodeTexImage', {'Vector': vector}); n.image = images[file]; n.interpolation = 'Cubic'
    return node(t, 'ShaderNodeSeparateColor', {0: n.outputs[0]}).outputs[0]


def handled(m, k=1.0, shift=(0, 0), paint=False):
    """Lays the map of use (marks.py) over a finished sheet: scratches, prints, wiped grease, lint."""
    t = m.node_tree; M = lambda op, a, b: node(t, 'ShaderNodeMath', {0: a, 1: b}, operation=op).outputs[0]
    geo = node(t, 'ShaderNodeNewGeometry'); at = node(t, 'ShaderNodeSeparateXYZ', {0: geo.outputs['Position']}).outputs
    face = node(t, 'ShaderNodeSeparateXYZ', {0: node(t, 'ShaderNodeVectorMath', {0: geo.outputs['True Normal']}, operation='ABSOLUTE').outputs[0]}).outputs
    flat = lambda a, b, dx: node(t, 'ShaderNodeCombineXYZ', {0: M('ADD', at[a], dx + shift[0]), 1: M('ADD', at[b], dx * .7 + shift[1])}).outputs[0]
    pick = node(t, 'ShaderNodeMix', {0: M('GREATER_THAN', face[0], .7), 4: flat(0, 2, .11), 5: flat(1, 2, .31)}, data_type='VECTOR').outputs[1]
    pick = node(t, 'ShaderNodeMix', {0: M('GREATER_THAN', face[2], .7), 4: pick, 5: flat(0, 1, .23)}, data_type='VECTOR').outputs[1]
    if 'marks.png' not in images: images['marks.png'] = bpy.data.images.load(f'{SCANS}/marks.png'); images['marks.png'].colorspace_settings.name = 'Non-Color'
    tex = node(t, 'ShaderNodeTexImage', {'Vector': node(t, 'ShaderNodeMapping', {'Vector': pick, 'Scale': (2, 2, 1)}).outputs[0]}); tex.image = images['marks.png']
    c = node(t, 'ShaderNodeSeparateColor', {0: tex.outputs[0]}).outputs
    p = next(n for n in t.nodes if n.type == 'BSDF_PRINCIPLED')
    of = lambda q: q.links[0].from_socket if q.links else (tuple(q.default_value) if q.type == 'RGBA' else q.default_value)
    rough = of(p.inputs['Roughness'])
    t.links.new(M('ADD', rough, M('ADD', M('MULTIPLY', c[1], .17 * k), M('MULTIPLY', c[0], .22 * k))), p.inputs['Roughness'])
    base = of(p.inputs['Base Color'])
    dim = node(t, 'ShaderNodeMix', {0: M('MULTIPLY', c[1], (.10 if paint else .16) * k), 6: base, 7: (.16, .155, .15, 1)}, data_type='RGBA').outputs[2]
    cut = node(t, 'ShaderNodeMix', {0: M('MULTIPLY', c[0], (.55 if paint else .38) * k), 6: dim, 7: (.42, .42, .43, 1) if paint else (.9, .9, .9, 1)}, data_type='RGBA').outputs[2]
    t.links.new(cut, p.inputs['Base Color'])
    out = next(n for n in t.nodes if n.type == 'OUTPUT_MATERIAL'); last = out.inputs['Surface'].links[0].from_socket
    up = span(t, node(t, 'ShaderNodeSeparateXYZ', {0: geo.outputs['True Normal']}).outputs[2], .2, .9, .22, .8)
    lint = node(t, 'ShaderNodeMixShader', {0: M('MULTIPLY', M('MULTIPLY', c[2], up), k), 1: last, 2: node(t, 'ShaderNodeBsdfDiffuse', {'Color': (.5, .48, .45, 1)}).outputs[0]}).outputs[0]
    t.links.new(lint, out.inputs['Surface'])


def spun(t, axes, tile, turn=0, shift=0):
    """Flat mapping in metres: `axes` are the two world axes that run along the image."""
    xyz = node(t, 'ShaderNodeSeparateXYZ', {0: node(t, 'ShaderNodeNewGeometry').outputs['Position']})
    v = node(t, 'ShaderNodeCombineXYZ', {0: xyz.outputs[axes[0]], 1: xyz.outputs[axes[1]]}).outputs[0]
    return node(t, 'ShaderNodeMapping', {'Vector': v, 'Rotation': (0, 0, turn), 'Scale': (1 / tile, 1 / tile, 1), 'Location': (shift, shift * .7, 0)}).outputs[0]


def sheet_metal(m, color, axes, rough=.33):
    """Brushed sheet: colour, grain and handling marks come from the scan."""
    t = clear(m); M = lambda op, a, b: node(t, 'ShaderNodeMath', {0: a, 1: b}, operation=op).outputs[0]
    v = spun(t, axes, .24, shift=.13)
    tone, grain = scan(t, 'Metal009_2K_Color.jpg', v), scan(t, 'Metal009_2K_Roughness.jpg', v)
    marks = scan(t, 'Metal035_2K_Roughness.jpg', spun(t, axes, .5, 1.1, .4))
    c = linear(color)
    long = [7, 7, 7]; long[axes[1] if axes[0] == 1 and axes[1] == 2 else 0] = 4200
    lines = node(t, 'ShaderNodeTexNoise', {'Vector': node(t, 'ShaderNodeMapping', {'Vector': node(t, 'ShaderNodeNewGeometry').outputs['Position'], 'Scale': tuple(long)}).outputs[0], 'Scale': 1, 'Detail': 4, 'Roughness': .7}).outputs[0]
    k = M('MULTIPLY', span(t, tone, .46, .68, .97, 1.03), span(t, lines, .3, .7, .94, 1.05))
    base = node(t, 'ShaderNodeCombineColor', {i: M('MULTIPLY', k, c[i]) for i in range(3)}).outputs[0]
    r = M('ADD', M('ADD', span(t, grain, .22, .62, rough - .07, rough + .08), span(t, lines, .3, .7, -.03, .035)), span(t, marks, .18, .30, .06 if axes == (1, 2) else .17, -.03 if axes == (1, 2) else -.08))
    here = node(t, 'ShaderNodeNewGeometry').outputs['Position']
    cell = node(t, 'ShaderNodeTexVoronoi', {'Vector': here, 'Scale': 21}); pick = node(t, 'ShaderNodeSeparateColor', {0: cell.outputs['Color']}).outputs
    ridge = node(t, 'ShaderNodeTexWave', {'Vector': node(t, 'ShaderNodeVectorMath', {0: here, 1: cell.outputs['Position']}, operation='SUBTRACT').outputs[0], 'Scale': 210, 'Distortion': 5, 'Detail': 1, 'Detail Scale': .35}, wave_type='RINGS').outputs[1]
    thumb = M('MULTIPLY', M('MULTIPLY', span(t, cell.outputs['Distance'], .10, .21, 1, 0), M('GREATER_THAN', pick[0], .80)), span(t, ridge, .3, .7, .35, 1))
    nick = 0
    for turn_, scale_ in (((.5, .3, .8), (2.2, 330, 30)), ((-.3, .2, -.45), (3.1, 410, 36))):
        way = node(t, 'ShaderNodeMapping', {'Vector': here, 'Rotation': turn_, 'Scale': scale_}).outputs[0]
        one = M('MULTIPLY', span(t, node(t, 'ShaderNodeTexNoise', {'Vector': way, 'Scale': 1, 'Detail': 1}).outputs[0], .735, .76, 0, 1), span(t, node(t, 'ShaderNodeTexNoise', {'Vector': here, 'Scale': 15}).outputs[0], .5, .58, 0, 1))
        nick = M('MAXIMUM', nick, one)
    r = M('ADD', r, M('ADD', M('MULTIPLY', thumb, .16), M('MULTIPLY', nick, 0)))
    soft = node(t, 'ShaderNodeBevel', {'Radius': .5 * MM}, samples=6).outputs[0]
    # Rolled sheet is never flat: a slow wave bends every reflection a little.
    wave = node(t, 'ShaderNodeTexNoise', {'Vector': node(t, 'ShaderNodeNewGeometry').outputs['Position'], 'Scale': 7.5, 'Detail': 1.5}).outputs[0]
    soft = node(t, 'ShaderNodeBump', {'Height': wave, 'Distance': .55 * MM, 'Strength': 1, 'Normal': soft}).outputs[0]
    n = node(t, 'ShaderNodeBump', {'Height': lines, 'Distance': .03 * MM, 'Normal': soft}).outputs[0]
    # Fine dust settles on what faces up, thinner where hands have been.
    face = node(t, 'ShaderNodeSeparateXYZ', {0: node(t, 'ShaderNodeNewGeometry').outputs['True Normal']}).outputs[2]
    fluff = node(t, 'ShaderNodeTexNoise', {'Vector': node(t, 'ShaderNodeNewGeometry').outputs['Position'], 'Scale': 420, 'Detail': 6, 'Roughness': .8}).outputs[0]
    film = M('MULTIPLY', span(t, face, .8, 1, .012, .11), M('MULTIPLY', span(t, fluff, .42, .62, .15, 1), span(t, marks, .18, .30, .4, 1.1)))
    dust = node(t, 'ShaderNodeBsdfDiffuse', {'Color': (.42, .41, .39, 1)})
    p = node(t, 'ShaderNodeBsdfPrincipled', {'Base Color': base, 'Metallic': 1, 'Roughness': r, 'Normal': n, 'Anisotropic': .75})
    t.links.new(node(t, 'ShaderNodeCombineXYZ', {1: 1.0}).outputs[0], p.inputs['Tangent'])
    node(t, 'ShaderNodeOutputMaterial', {'Surface': lived(t, node(t, 'ShaderNodeMixShader', {0: film, 1: p.outputs[0], 2: dust.outputs[0]}).outputs[0], .8, corners=0)})


def emit(m, color, strength, body='#0d0d0e'):
    t = clear(m)
    p = node(t, 'ShaderNodeBsdfPrincipled', {'Base Color': linear(body), 'Roughness': .25, 'Emission Color': linear(color), 'Emission Strength': strength})
    node(t, 'ShaderNodeOutputMaterial', {'Surface': p.outputs[0]})


def glow(m, color, seen, cast, body='#c9ccd2', lens=False):
    """A diffuser: the lens sees a coloured ring, the scene receives its full output."""
    t = clear(m)
    eye = node(t, 'ShaderNodeLightPath').outputs['Is Camera Ray']
    face = node(t, 'ShaderNodeLayerWeight', {'Blend': .5}).outputs['Facing']
    seen = node(t, 'ShaderNodeMath', {0: node(t, 'ShaderNodeMath', {0: span(t, face, 0, .5, 1, 0), 1: 2.4}, operation='POWER').outputs[0], 1: seen}, operation='MULTIPLY').outputs[0] if lens else seen
    if lens: seen = node(t, 'ShaderNodeMath', {0: node(t, 'ShaderNodeMath', {0: seen, 1: 5.5}, operation='MULTIPLY').outputs[0], 1: .5}, operation='ADD').outputs[0]
    power = node(t, 'ShaderNodeMix', {0: eye, 2: cast, 3: seen}).outputs[0]
    p = node(t, 'ShaderNodeBsdfPrincipled', {'Base Color': linear(body), 'Roughness': .25, 'Emission Color': linear(color), 'Emission Strength': power})
    node(t, 'ShaderNodeOutputMaterial', {'Surface': p.outputs[0]})


def diffuser(m, color, seen, cast):
    """Eighteen LEDs behind a milky ring: bright cores, saturated valleys."""
    t = clear(m)
    xyz = node(t, 'ShaderNodeSeparateXYZ', {0: node(t, 'ShaderNodeTexCoord').outputs['Object']})
    turn = node(t, 'ShaderNodeMath', {0: node(t, 'ShaderNodeMath', {0: xyz.outputs[2], 1: xyz.outputs[0]}, operation='ARCTAN2').outputs[0], 1: node(t, 'ShaderNodeMath', {0: node(t, 'ShaderNodeObjectInfo').outputs['Random'], 1: .52}, operation='MULTIPLY').outputs[0]}, operation='ADD').outputs[0]
    wave = node(t, 'ShaderNodeMath', {0: node(t, 'ShaderNodeMath', {0: turn, 1: 12}, operation='MULTIPLY').outputs[0]}, operation='COSINE').outputs[0]
    core = node(t, 'ShaderNodeLayerWeight', {'Blend': .5}).outputs['Facing']
    M2 = lambda op, a, b: node(t, 'ShaderNodeMath', {0: a, 1: b}, operation=op).outputs[0]
    drift = node(t, 'ShaderNodeTexNoise', {'Vector': node(t, 'ShaderNodeVectorMath', {0: node(t, 'ShaderNodeNewGeometry').outputs['Position'], 1: (1, 1, 1)}, operation='ADD').outputs[0], 'Scale': 17, 'Detail': 2}).outputs[0]
    look = node(t, 'ShaderNodeMath', {0: M2('MULTIPLY', M2('ADD', M2('MULTIPLY', M2('POWER', span(t, wave, -1, 1, 0, 1), 4.0), 2.9), .13), span(t, drift, .36, .64, .72, 1.25)), 1: M2('ADD', span(t, core, .1, .62, 1.7, .35), span(t, core, .04, .26, 2.6, 0))}, operation='MULTIPLY').outputs[0]
    eye = node(t, 'ShaderNodeLightPath').outputs['Is Camera Ray']
    # Far mirror rays (the polished floor) see the ring at full output; the cavity around it does not.
    path = node(t, 'ShaderNodeLightPath').outputs
    far = node(t, 'ShaderNodeMath', {0: path['Is Glossy Ray'], 1: span(t, path['Ray Length'], .04, .09, 0, 1)}, operation='MULTIPLY').outputs[0]
    cast = node(t, 'ShaderNodeMix', {0: far, 2: cast, 3: cast * .28}).outputs[0]
    power = node(t, 'ShaderNodeMix', {0: eye, 2: cast, 3: node(t, 'ShaderNodeMath', {0: look, 1: seen}, operation='MULTIPLY').outputs[0]}).outputs[0]
    p = node(t, 'ShaderNodeBsdfPrincipled', {'Base Color': linear('#3a3a3c'), 'Roughness': .3, 'Emission Color': linear(color), 'Emission Strength': power})
    node(t, 'ShaderNodeOutputMaterial', {'Surface': p.outputs[0]})


def smoke(m):
    """Black glass-filled nylon blades: they show as silhouettes and as the streaks of the lamps on their edges."""
    t = clear(m); M = lambda op, a, b=0: node(t, 'ShaderNodeMath', {0: a, 1: b}, operation=op).outputs[0]
    pos = node(t, 'ShaderNodeTexCoord').outputs['Object']
    cloud = node(t, 'ShaderNodeTexNoise', {'Vector': pos, 'Scale': .09, 'Detail': 4}).outputs[0]
    p = node(t, 'ShaderNodeBsdfPrincipled', {'Base Color': (.05, .05, .053, 1), 'Roughness': span(t, cloud, .35, .65, .42, .55), 'Specular IOR Level': .5})
    node(t, 'ShaderNodeOutputMaterial', {'Surface': p.outputs[0]})


def dome(m):
    """Hub cap: satin black, slightly crowned, so the lamps slide over it."""
    t = clear(m); M = lambda op, a, b: node(t, 'ShaderNodeMath', {0: a, 1: b}, operation=op).outputs[0]
    where = node(t, 'ShaderNodeTexCoord').outputs['Object']; xyz = node(t, 'ShaderNodeSeparateXYZ', {0: where})
    rr = M('ADD', M('MULTIPLY', xyz.outputs[0], xyz.outputs[0]), M('MULTIPLY', xyz.outputs[2], xyz.outputs[2]))
    grain = node(t, 'ShaderNodeTexNoise', {'Vector': node(t, 'ShaderNodeNewGeometry').outputs['Position'], 'Scale': 900, 'Detail': 3}).outputs[0]
    n = node(t, 'ShaderNodeBump', {'Height': M('ADD', M('MULTIPLY', rr, -.02), M('MULTIPLY', grain, .05)), 'Distance': MM, 'Strength': 1, 'Normal': node(t, 'ShaderNodeBevel', {'Radius': .7 * MM}, samples=6).outputs[0]}).outputs[0]
    p = node(t, 'ShaderNodeBsdfPrincipled', {'Base Color': linear('#121213'), 'Roughness': .3, 'Normal': n})
    node(t, 'ShaderNodeOutputMaterial', {'Surface': lived(t, p.outputs[0], .8, corners=0)})


def ink(m, gloss=.75):
    """Screen print. The ink is thin: brushing shows through, the lamps slide over it, and it has worn a little."""
    image = next((n.image for n in m.node_tree.nodes if n.type == 'TEX_IMAGE'), None); name = m.name.split('.')[0]
    t = clear(m); M = lambda op, a, b=0: node(t, 'ShaderNodeMath', {0: a, 1: b}, operation=op).outputs[0]
    tex = node(t, 'ShaderNodeTexImage'); tex.image = image; tex.interpolation = 'Cubic'
    here = node(t, 'ShaderNodeNewGeometry').outputs['Position']
    fine = node(t, 'ShaderNodeTexNoise', {'Vector': here, 'Scale': 1500, 'Detail': 3}).outputs[0]
    lines = node(t, 'ShaderNodeTexNoise', {'Vector': node(t, 'ShaderNodeMapping', {'Vector': here, 'Scale': (7, 7, 4200)}).outputs[0], 'Scale': 1, 'Detail': 4, 'Roughness': .7}).outputs[0]
    cloud = node(t, 'ShaderNodeTexNoise', {'Vector': here, 'Scale': 34, 'Detail': 4}).outputs[0]
    value = {'print': .58, 'logo': .10, 'ports': .55, 'rating': .42}.get(name, .6); sat = {'print': .66, 'logo': .5}.get(name, 1)
    tone = M('MULTIPLY', M('MULTIPLY', span(t, cloud, .35, .65, .86, 1.1), span(t, lines, .3, .7, .9, 1.08) if name == 'print' else 1.0), value)
    col = node(t, 'ShaderNodeHueSaturation', {'Saturation': sat, 'Value': tone, 'Color': tex.outputs[0]}).outputs[0]
    rough = {'print': .37, 'logo': .34, 'ports': .55, 'rating': .34}.get(name, .5)
    n = node(t, 'ShaderNodeBump', {'Height': lines if name == 'print' else fine, 'Distance': .02 * MM, 'Strength': 1}).outputs[0]
    edge = node(t, 'ShaderNodeBump', {'Height': tex.outputs[1], 'Distance': .035 * MM, 'Strength': 1, 'Normal': n}).outputs[0]
    p = node(t, 'ShaderNodeBsdfPrincipled', {'Base Color': col, 'Roughness': M('ADD', rough, span(t, cloud, .35, .65, -.05, .07)), 'Specular IOR Level': .5, 'Normal': edge, 'Anisotropic': .5 if name == 'print' else 0})
    if name == 'print': t.links.new(node(t, 'ShaderNodeCombineXYZ', {1: 1.0}).outputs[0], p.inputs['Tangent'])
    worn = M('MULTIPLY', span(t, fine, .25, .36, .55, 1), span(t, lines, .16, .30, .7, 1)) if name in ('print', 'ports') else 1.0
    a = M('MULTIPLY', M('MULTIPLY', tex.outputs[1], worn), .93 if name == 'print' else 1.0)
    mix = node(t, 'ShaderNodeMixShader', {0: a, 1: node(t, 'ShaderNodeBsdfTransparent').outputs[0], 2: p.outputs[0]})
    node(t, 'ShaderNodeOutputMaterial', {'Surface': mix.outputs[0]})


def braid(m):
    """Woven polyester sleeve, mapped along the tube."""
    t = clear(m); M = lambda op, a, b=0: node(t, 'ShaderNodeMath', {0: a, 1: b}, operation=op).outputs[0]
    uv = node(t, 'ShaderNodeSeparateXYZ', {0: node(t, 'ShaderNodeTexCoord').outputs['UV']}).outputs
    a, b = M('MULTIPLY', uv[0], 150.8), M('MULTIPLY', uv[1], 6.2832 * 6)
    one, two = M('SINE', M('ADD', a, b)), M('SINE', M('SUBTRACT', a, b))
    over = M('GREATER_THAN', M('MULTIPLY', M('SINE', a), M('SINE', b)), 0)
    h = node(t, 'ShaderNodeMix', {0: over, 2: M('ABSOLUTE', one), 3: M('ABSOLUTE', two)}).outputs[0]
    k = span(t, h, 0, 1, .006, .05); col = node(t, 'ShaderNodeCombineColor', {0: k, 1: k, 2: k}).outputs[0]
    n = node(t, 'ShaderNodeBump', {'Height': h, 'Distance': .5 * MM, 'Strength': 1}).outputs[0]
    p = node(t, 'ShaderNodeBsdfPrincipled', {'Base Color': col, 'Roughness': .46, 'Normal': n, 'Sheen Weight': .25})
    node(t, 'ShaderNodeOutputMaterial', {'Surface': lived(t, p.outputs[0], .6)})


def perforated(m):
    """Anodised sheet with hexagonal holes; the pattern repeats as in the live model."""
    image = next(n.image for n in m.node_tree.nodes if n.type == 'TEX_IMAGE'); t = clear(m)
    tex = node(t, 'ShaderNodeTexImage', {'Vector': node(t, 'ShaderNodeMapping', {'Vector': node(t, 'ShaderNodeTexCoord').outputs['UV'], 'Scale': (15, 21, 1)}).outputs[0]}); tex.image = image
    n = node(t, 'ShaderNodeBump', {'Height': tex.outputs[1], 'Distance': .5 * MM, 'Strength': 1}).outputs[0]
    p = node(t, 'ShaderNodeBsdfPrincipled', {'Base Color': (.05, .05, .053, 1), 'Metallic': .9, 'Roughness': .38, 'Normal': n})
    solid = span(t, tex.outputs[1], .4, .6, 0, 1)
    node(t, 'ShaderNodeOutputMaterial', {'Surface': node(t, 'ShaderNodeMixShader', {0: solid, 1: node(t, 'ShaderNodeBsdfTransparent').outputs[0], 2: p.outputs[0]}).outputs[0]})


dark = model in ('etc', 'kda')
FINISH = {
    'steel': lambda m: coat(m, '#a9aaac', 1, .38, swing=.3, tone=.3, life=.7),
    'mesh': perforated, 'enamel': lambda m: coat(m, '#7d1a20', 0, .4, swing=.12, bevel=.35, clear_coat=.4, life=.5, corners=0), 'enamelBlue': lambda m: coat(m, '#1f2c62', 0, .4, swing=.12, bevel=.35, clear_coat=.4, life=.5, corners=0),
    'sleeve': braid, 'gold': lambda m: coat(m, '#c79a45', 1, .3),
    'wire': lambda m: coat(m, '#8f8d88', 1, .24, swing=.24, tone=.2, grain=.01, size=500, life=.7, corners=.6),
    'edge': lambda m: coat(m, '#85868a', 1, .28, swing=.14),
    'alloy': lambda m: coat(m, '#4a4a4c' if dark else '#b4b5b7', 1, .36, brushed=1, grain=.012, scratches=.12),
    'lid': lambda m: sheet_metal(m, '#3c3c3e' if dark else '#a8a9ac', (1, 0), .30),
    'brushed': lambda m: sheet_metal(m, '#2a2a2c' if dark else '#b6b7ba', (1, 2), .26),
    'rail': lambda m: coat(m, '#434345' if dark else '#a6a7a9', 1, .32, swing=.14, life=.9),
    'graphite': lambda m: coat(m, '#38393a', .8, .36, grain=.02, size=1500, tone=.12, swing=.2, bevel=.6, scratches=.1, dusty=.03, life=1.35, chips=1.0),
    'polymer': lambda m: coat(m, '#141416', 0, .62, grain=.05, size=1000, tone=.15, swing=.12, bevel=.6, dusty=.014, life=1.4, corners=.35),
    'satin': lambda m: coat(m, '#1c1c1e', 0, .46, grain=.03, size=1700, tone=.08, swing=.1, bevel=1.2, dusty=.014, life=1.5, chips=.5),
    'gloss': dome,
    'rubber': lambda m: coat(m, '#101011', 0, .72, grain=.09, size=520, bevel=1.5, dusty=.008, life=1.1),
    'cave': lambda m: coat(m, '#050506', 0, .95), 'jacket': lambda m: coat(m, '#151516', 0, .42, grain=.01, bevel=.3),
    'socket': lambda m: coat(m, '#060607', 0, .8), 'well': lambda m: coat(m, '#020202', 0, 1),
    'pcb': lambda m: coat(m, '#10131b', 0, .34, clear_coat=.5), 'fins': lambda m: coat(m, '#8d8e91', 1, .38, swing=.16),
    'stripe': lambda m: coat(m, '#8a0f1c', 0, .5, bevel=.3, grain=.01), 'cord': lambda m: coat(m, '#1b2f86', 0, .5, bevel=.3, grain=.01),
    'carbon': smoke,
    'print': ink, 'rating': lambda m: ink(m, gloss=.34), 'logo': ink, 'ports': ink,
    'led': lambda m: emit(m, LED, 0), 'light': lambda m: diffuser(m, LED, .8 if ON else 0, 4.5 if ON else 0),
    'indicator': lambda m: glow(m, '#ff1a2c', 1.9 if ON else 0, 14 if ON else 0, '#30040a', lens=True), 'lamp': lambda m: glow(m, LED, 1.9 if ON else 0, 14 if ON else 0, '#2a2a2c', lens=True),
}
# How much each sheet has been handled: strength, place on the map, painted or bare.
USED = {'lid': (1.7, (.03, .02)), 'brushed': (.75, (.27, .16)), 'alloy': (.8, (.12, .4)), 'graphite': (.8, (.41, .07), True), 'polymer': (.5, (.2, .3), True), 'satin': (.7, (.05, .33), True), 'gloss': (.8, (.36, .12), True)}
# Taller rubber feet: a gap under the case that light can enter.
LIFT = .0075
root.location.z += LIFT
bpy.context.view_layer.update()
for o in parts:
    if o.data.materials and o.data.materials[0].name.split('.')[0] == 'rubber':
        low = min((o.matrix_world @ Vector(c)).z for c in o.bound_box); tall = o.dimensions.z
        if abs(low - LIFT - GROUND) < .002:
            m = o.matrix_world.copy(); k = (tall + LIFT) / tall
            o.matrix_world = Matrix.Translation((0, 0, low - LIFT)) @ Matrix.Scale(k, 4, (0, 0, 1)) @ Matrix.Translation((0, 0, -low)) @ m
bpy.context.view_layer.update()
# Behind the rotors: a dark cavity, so the blades read against it.
cave = bpy.data.materials.new('cave')
for o in parts:
    if o.data.materials and o.data.materials[0].name.split('.')[0] in ('jacket', 'polymer', 'socket', 'rubber'):
        centre_y = sum((o.matrix_world @ Vector(c)).y for c in o.bound_box) / 8
        centre_x = sum((o.matrix_world @ Vector(c)).x for c in o.bound_box) / 8
        if abs(centre_x + s['psu'] / 2 * MM) < s['width'] * MM * .44 and -s['depth'] / 2 * MM + .014 < centre_y < -s['depth'] / 2 * MM + .045 and max(o.dimensions) < .14 and min((o.matrix_world @ Vector(c)).z for c in o.bound_box) > GROUND + .02: o.data = o.data.copy(); o.data.materials[0] = cave; o.visible_camera = False
seen = set()
for o in parts:
    for m in o.data.materials:
        key = m.name.split('.')[0].replace('rocker-', '')
        if m.name in seen: continue
        seen.add(m.name)
        (FINISH.get(key) or (lambda m: coat(m, '#c4081d', 0, .34, bevel=.8)))(m)
        if key in USED: handled(m, *USED[key])

# Rotors turn for real during the open shutter.
scene.render.use_motion_blur = True; scene.render.motion_blur_shutter = .5
bpy.context.preferences.edit.keyframe_new_interpolation_type = 'LINEAR'


def adopt(hub, o):
    keep = o.matrix_world.copy(); o.parent = hub; o.matrix_parent_inverse = hub.matrix_world.inverted(); o.matrix_world = keep


def empty(at):
    e = bpy.data.objects.new('hub', None); scene.collection.objects.link(e); e.location = at; bpy.context.view_layer.update(); return e


kind = lambda o: o.data.materials[0].name.split('.')[0] if o.data.materials else ''
hubs = {}
for o in parts:
    if kind(o) != 'carbon': continue
    k = tuple(round(v, 4) for v in o.matrix_world.translation)
    if k not in hubs: hubs[k] = empty(o.matrix_world.translation)
    adopt(hubs[k], o)
place3 = lambda v: root.matrix_world @ Vector((v[0], -v[2], v[1]))
lever = empty(place3(spec['rocker']))
for o in parts:
    if kind(o).startswith('rocker-'): adopt(lever, o)


# A black drum behind each front rotor: nothing of the inside shows between the blades.
drum = bpy.data.materials.new('drum'); coat(drum, '#5a5a5c', 0, .8)
drums = bpy.data.collections.new('drums')
for (hx, hy, hz), e in hubs.items():
    if hy > 0: continue
    wide = max((Vector(c).length for o in e.children for c in o.bound_box)) * MM * (max(o.matrix_world.to_scale().x for o in e.children) / MM)
    bpy.ops.mesh.primitive_cylinder_add(radius=wide * 1.03, depth=.002, vertices=64, location=(hx, hy + .0240, hz), rotation=(math.pi / 2, 0, 0)); bpy.context.object.data.materials.append(drum); drums.objects.link(bpy.context.object)


core_edge = (s['width'] / 2 - s['psu'] / 2) * MM


def spin(phase, blur, on=True):
    """phase: fraction of one blade pitch, so every rotor closes the loop on the same frame."""
    for i, e in enumerate(hubs.values()):
        e.animation_data_clear(); base = round(e.location.z * 1000) * .0163 + phase * 2 * math.pi / (7 if e.location.x > core_edge else s['blades'])
        for f, a in ((0, base - blur), (2, base + blur)): e.rotation_euler.y = a; e.keyframe_insert('rotation_euler', frame=f)
    lever.rotation_euler.x = 0 if on else .64
    scene.frame_set(1)


# Room: polished concrete, wall washed from the upper right, red line at the skirting.
ground = GROUND
yaw, pitch = s['angle'], .235
aim = Vector((0, 0, -.035 * s['height'] * MM))
toward = Vector((math.sin(yaw) * math.cos(pitch), -math.cos(yaw) * math.cos(pitch), math.sin(pitch)))
level = Vector((toward.x, toward.y, 0)).normalized(); right = Vector((-level.y, level.x, 0))


def place(name, mesh, loc, rot, scale, m):
    o = bpy.data.objects.new(name, mesh); scene.collection.objects.link(o)
    o.location, o.rotation_euler, o.scale = loc, rot, scale
    if m: o.data.materials.append(m)
    return o


def quad(w, h):
    x, y = w / 2, h / 2
    me = bpy.data.meshes.new('q'); me.from_pydata([(-x, -y, 0), (x, -y, 0), (x, y, 0), (-x, y, 0)], [], [(0, 1, 2, 3)]); return me


def concrete(name, dim, polish, sheen, joint, relief, sealed=0):
    """Power-trowelled concrete: nearly flat colour, the character is in the gloss."""
    m = bpy.data.materials.new(name); t = clear(m)
    M = lambda op, a, b: node(t, 'ShaderNodeMath', {0: a, 1: b}, operation=op).outputs[0]
    N = lambda v, scale, detail=6, rough=.6, warp=0: node(t, 'ShaderNodeTexNoise', {'Vector': v, 'Scale': scale, 'Detail': detail, 'Roughness': rough, 'Distortion': warp}).outputs[0]
    pos = node(t, 'ShaderNodeTexCoord').outputs['Object']
    flat = lambda tile, turn, shift: node(t, 'ShaderNodeMapping', {'Vector': pos, 'Rotation': (0, 0, turn), 'Scale': (1 / tile,) * 3, 'Location': (shift, shift * .6, 0)}).outputs[0]
    # Two turns of the same photograph, so the tile never lines up with itself.
    photo = M('MULTIPLY', span(t, scan(t, 'concrete.png', flat(.86, .35, .2)), .18, .62, .58, 1.36), span(t, scan(t, 'concrete.png', flat(.37, 1.9, .6)), .18, .62, .78, 1.18))
    wear = scan(t, 'Metal035_2K_Roughness.jpg', flat(1.7, .8, .3)); damp = scan(t, 'concrete_rough.png', flat(.86, .35, .2))
    big, mid, small = N(pos, .9, 5), N(pos, 5.5, 8, .66, .8), N(pos, 38, 6, .62)
    grit = node(t, 'ShaderNodeTexVoronoi', {'Vector': pos, 'Scale': 150}).outputs['Distance']
    sparse = N(pos, 21, 2)
    specks = M('MULTIPLY', span(t, grit, .10, .20, 1, 0), span(t, sparse, .49, .60, 0, 1))
    # Hairline cracks: edges of a few large, warped cells, broken up by noise.
    bend = node(t, 'ShaderNodeVectorMath', {0: pos, 1: node(t, 'ShaderNodeVectorMath', {0: node(t, 'ShaderNodeTexNoise', {'Vector': pos, 'Scale': 3, 'Detail': 7}).outputs[1], 1: (.35, .35, .35)}, operation='MULTIPLY').outputs[0]}, operation='ADD').outputs[0]
    net = node(t, 'ShaderNodeTexVoronoi', {'Vector': bend, 'Scale': 1.15}, feature='DISTANCE_TO_EDGE').outputs['Distance']
    cracks = M('MULTIPLY', span(t, M('DIVIDE', net, span(t, N(pos, 26, 4, .7), .36, .66, .15, 2.2)), .0004, .0016, 1, 0), span(t, N(pos, 1.7, 3), .66, .72, 0, 1))
    swirl = None
    for k, (cx, cy) in enumerate(((3.1, -2.2), (-2.6, -3.4), (.8, 4.1))):
        d = node(t, 'ShaderNodeVectorMath', {0: pos, 1: (cx, cy, 0)}, operation='DISTANCE').outputs['Value']
        v = node(t, 'ShaderNodeCombineXYZ', {0: M('MULTIPLY', d, 160), 1: node(t, 'ShaderNodeTexNoise', {'Vector': pos, 'Scale': .7}).outputs[0], 2: k * 9.0}).outputs[0]
        one = M('MULTIPLY', span(t, N(v, 1, 1), .69, .74, 0, 1), span(t, N(pos, 2.3 + k, 3), .52, .6, 0, 1))
        swirl = one if swirl is None else M('MAXIMUM', swirl, one)
    xyz = node(t, 'ShaderNodeSeparateXYZ', {0: pos})
    rule = lambda axis, off, step, width: span(t, M('PINGPONG', M('ADD', xyz.outputs[axis], off), step), width, width * 1.9, 1, 0)
    gap = M('MAXIMUM', rule(0, joint, 1.35, .0016), rule(1, joint * .6, 1.1, .0014))
    shade = M('MULTIPLY', span(t, big, .36, .64, .9, 1.1), photo)
    for mask, to in ((specks, .5), (cracks, .25), (gap, .06)): shade = M('MULTIPLY', shade, span(t, mask, 0, 1, 1, to))
    # Sand and cement at the size of a pixel or two: this is what a lens finds in the foreground.
    shade = M('MULTIPLY', shade, M('MULTIPLY', span(t, N(pos, 330, 4, .75), .34, .66, .80, 1.2), span(t, N(pos, 1300, 2, .7), .3, .7, .86, 1.14)))
    grey = M('MULTIPLY', shade, dim)
    col = node(t, 'ShaderNodeCombineColor', {0: grey, 1: grey, 2: M('MULTIPLY', grey, 1.03)}).outputs[0]
    worn = M('ADD', M('MULTIPLY', span(t, mid, .38, .62, 0, 1), .18), M('ADD', M('MULTIPLY', span(t, big, .4, .6, 0, 1), .3), M('MULTIPLY', span(t, N(pos, 60, 6, .7), .35, .65, 0, 1), .5)))
    worn = M('ADD', M('MULTIPLY', worn, .3), M('ADD', M('MULTIPLY', span(t, wear, .18, .30, 1, 0), .4), M('MULTIPLY', span(t, damp, .5, .85, 0, 1), .3)))
    r = M('ADD', M('ADD', M('MULTIPLY', worn, sheen), polish), M('ADD', M('MULTIPLY', span(t, small, .3, .7, 0, 1), sheen * .3), M('MULTIPLY', M('MAXIMUM', M('MAXIMUM', M('MAXIMUM', cracks, gap), specks), M('MULTIPLY', swirl, .15)), .5)))
    h = M('SUBTRACT', M('MULTIPLY', photo, .3), M('ADD', M('ADD', gap, cracks), M('MULTIPLY', specks, .4)))
    n = node(t, 'ShaderNodeBump', {'Height': h, 'Distance': relief, 'Strength': .5}).outputs[0]
    wave = node(t, 'ShaderNodeBump', {'Height': N(pos, 4.2, 3, .5), 'Distance': .0005, 'Strength': .3, 'Normal': n}).outputs[0]
    p = node(t, 'ShaderNodeBsdfPrincipled', {'Base Color': col, 'Roughness': r, 'Normal': wave})
    if sealed:
        # A resin seal over the slab, walked on: it mirrors the room where it is intact and turns dull where it is worn.
        film = node(t, 'ShaderNodeBump', {'Height': M('ADD', N(pos, 5, 4, .55), M('MULTIPLY', small, .05)), 'Distance': .0011, 'Strength': .5}).outputs[0]
        p.inputs['Coat Weight'].default_value = sealed; p.inputs['Coat IOR'].default_value = 1.5
        t.links.new(M('ADD', M('MULTIPLY', worn, .2), M('ADD', .085, M('MULTIPLY', specks, .3))), p.inputs['Coat Roughness']); t.links.new(film, p.inputs['Coat Normal'])
    node(t, 'ShaderNodeOutputMaterial', {'Surface': p.outputs[0]}); return m


turn = math.atan2(right.y, right.x)
place('floor', quad(14, 14), (0, 0, ground), (0, 0, turn), (1, 1, 1), concrete('floor', .105, .16, .26, .72, .0011, sealed=.85))
wall = -level * 1.5
place('wall', quad(14, 4), wall + Vector((0, 0, ground + 2)), (math.pi / 2, 0, turn), (1, 1, 1), concrete('wall', .16, .5, .2, .55, .0012))
line = bpy.data.materials.new('line'); glow(line, '#f32135', 1.1, 30, '#200307')
t = line.node_tree; body = next(n for n in t.nodes if n.type == 'BSDF_PRINCIPLED'); power = body.inputs['Emission Strength'].links[0].from_socket
along = node(t, 'ShaderNodeSeparateXYZ', {0: node(t, 'ShaderNodeTexCoord').outputs['Object']}).outputs[0]
t.links.new(node(t, 'ShaderNodeMath', {0: power, 1: span(t, along, -.9, .5, .04, 1)}, operation='MULTIPLY').outputs[0], body.inputs['Emission Strength'])
place('line', quad(14, .006), wall + level * .010 + Vector((0, 0, ground + .010)), (math.pi / 2, 0, turn), (1, 1, 1), line)


def area(loc, size, watts, look=Vector((0, 0, 0)), color=(1, 1, 1), hidden=True, only=True):
    L = bpy.data.lights.new('a', 'AREA'); L.shape = 'RECTANGLE'; L.size, L.size_y = size; L.energy = watts; L.color = color
    o = bpy.data.objects.new('a', L); scene.collection.objects.link(o); o.location = loc
    o.rotation_euler = (look - loc).to_track_quat('-Z', 'Y').to_euler(); o.visible_camera = not hidden
    if only:
        # Flags and barn doors: this lamp reaches the product, not the room.
        o.light_linking.receiver_collection = stage
    return o


up = Vector((0, 0, 1))
stage = bpy.data.collections.new('stage')
for o in parts: stage.objects.link(o)
area(level * .95 - right * .95 + up * .8, (.55, 1.1), 26)                    # key, front left
# Where the hero camera sees each sheet mirrored: put a card there, off centre, so it fades across.
sheet = Vector((toward.x, -toward.y, -toward.z)); lids = Vector((-toward.x, -toward.y, toward.z))
area(sheet * 1.15 + Vector((-.1, .30, .11)), (.85, .7), 9.5, Vector((s['width'] * MM / 2, 0, 0)))    # printed side
area(Vector((toward.x, -toward.y, toward.z)) * 1.25 + Vector((-.05, .1, .12)), (.7, .45), 1.7, Vector((s['width'] * MM / 2, 0, 0)))    # what the floor sees in the printed side
area(lids * 1.2 + up * .34, (.55, .4), 2.6, Vector((0, 0, .14)))              # lid
house = area(level * 1.0 - right * 1.15 + up * 1.25, (.32, .32), 25, Vector((0, 0, GROUND)), only=False)   # the key on the room: one clear shadow, to the right
area(right * 1.25 + level * .85 + up * .45, (.6, 1.4), 14)                   # soft fill from the right
area(-level * .7 + right * .75 + up * 1.2, (.8, .6), 17, only=False)         # room lamp, upper right behind
edgy = bpy.data.collections.new('edgy')
for o in parts:
    if o.data.materials and o.data.materials[0].name.split('.')[0] in ('graphite', 'edge', 'steel', 'rail', 'rubber', 'lid'): edgy.objects.link(o)
area(-level * .75 + right * .95 + up * .02, (.05, .7), 1.3, color=linear('#f32135')[:3]).light_linking.receiver_collection = edgy    # skirting line on the rear edges
area(level * 1.4 - up * .02, (1.4, 1.0), 14)                                  # weak front fill: edges of the black mouldings
area(-level * .45 - right * .95 + up * .3, (.07, .9), 7)                     # rim on the dark side
rail_m = bpy.data.materials.new('profile'); coat(rail_m, '#3a3a3c', 1, .35)
for z, h in ((.0035, .007), (.0165, .007)):
    bpy.ops.mesh.primitive_cube_add(size=1); b0 = bpy.context.object; b0.scale = (14, .016, h); b0.rotation_euler.z = turn
    b0.location = wall + level * .008 + up * (GROUND + z); b0.data.materials.append(rail_m)
for reach, watts, side in ((.012, 1.0, 1), (.03, .45, 1)):                     # the strip grazes the wall right above it
    wash = area(wall + level * reach + right * .3 + up * (GROUND + .026), (5.4, .012), watts, wall + right * .3 + up * (GROUND + .5), linear('#f32135')[:3], only=False)
    wash.visible_glossy = False

# Set dressing: the machine is plugged in, somewhere.
def solid(name, color, rough, metallic=0, **kw):
    m = bpy.data.materials.new(name); coat(m, color, metallic, rough, **kw); return m


def cable(points, radius, m):
    cu = bpy.data.curves.new('cable', 'CURVE'); cu.dimensions = '3D'; cu.bevel_depth = radius; cu.bevel_resolution = 5; cu.resolution_u = 24; cu.use_fill_caps = True
    sp = cu.splines.new('NURBS'); sp.points.add(len(points) - 1); sp.use_endpoint_u = True; sp.order_u = 4
    for p, v in zip(sp.points, points): p.co = (*v, 1)
    o = bpy.data.objects.new('cable', cu); scene.collection.objects.link(o); cu.materials.append(m); return o


def block(loc, size, m, bevel=.004):
    bpy.ops.mesh.primitive_cube_add(size=1); o = bpy.context.object; o.scale = size; bpy.ops.object.transform_apply(scale=True)
    b = o.modifiers.new('b', 'BEVEL'); b.width = bevel; b.segments = 3
    o.location = loc; o.rotation_euler.z = turn; o.data.materials.append(m); return o


cord_m, box_m, pipe_m = solid('mains', '#121213', .5, grain=.03), solid('outlet', '#6b6c6e', .55, grain=.05), solid('conduit', '#8c8d90', .42, 1)
tail = Vector(((s['psu'] / 2 + s['width'] * .2) * MM, (s['depth'] / 2 - 4) * MM, GROUND + .055))
plug = wall + right * .60 + level * .045 + up * (GROUND + .165)
low = GROUND + .0042
flat3 = lambda a, b: Vector((*(level * a + right * b).xy, low))
cable([tail, tail + Vector((.004, .045, .002)), tail + Vector((.03, .10, -.02)), Vector((tail.x + .09, tail.y + .125, low)), flat3(-.40, .40), flat3(-.54, .52), flat3(-.86, .585), flat3(-1.10, .58), flat3(-1.38, .59), wall + right * .60 + level * .075 + up * (GROUND + .08), plug + level * .02 + up * -.05, plug], .0040, cord_m)
gold = [o.matrix_world @ Vector(c) for o in parts if kind(o) == 'gold' for c in o.bound_box]
if gold:
    # A patch lead in the jack: a machine that runs is a machine that is plugged into the network.
    jack = sum(gold, Vector()) / len(gold); face = min(v.y for v in gold)
    # Everything below is in units of the jack (its eight contacts span 11.3 of them).
    k = (max(v.x for v in gold) - min(v.x for v in gold)) / 11.3; mid = jack.z + 2.75 * k
    lead, boot = solid('lead', '#77797c', .5, grain=.02, life=.6, corners=0), solid('boot', '#4c4e52', .5, grain=.03, life=.6, corners=0)
    clear_m = bpy.data.materials.new('clear'); t = clear(clear_m)
    node(t, 'ShaderNodeOutputMaterial', {'Surface': node(t, 'ShaderNodeBsdfPrincipled', {'Base Color': (.9, .92, .93, 1), 'Roughness': .12, 'IOR': 1.58, 'Transmission Weight': .82}).outputs[0]})

    def brick(at, size, m, bevel, turn_=0):
        bpy.ops.mesh.primitive_cube_add(size=1); q = bpy.context.object; q.scale = [v * k for v in size]; bpy.ops.object.transform_apply(scale=True)
        w_ = q.modifiers.new('b', 'BEVEL'); w_.width = bevel * k; w_.segments = 3; q.location = (jack.x + at[0] * k, face + at[1] * k, mid + at[2] * k); q.rotation_euler.x = turn_; q.data.materials.append(m); return q

    brick((0, -3.5, -.2), (15.6, 17, 10.2), clear_m, .5)                       # polycarbonate shell, half of it outside
    for n in range(8): brick((-5.25 + n * 1.5, -8.5, -.8), (.95, 8, .95), solid(f'pair{n}', ('#c8762c', '#d8d2c6', '#2c7a3c', '#3a5fa8', '#d8d2c6', '#2f6b35', '#8a5a34', '#d8d2c6')[n], .5), .3)
    brick((0, -6, 6.6), (6, 17, 1.1), clear_m, .3, -.16)                       # latch
    brick((0, -17, -.2), (14.6, 12, 10.6), boot, 1.6)
    for n in range(4): brick((0, -25.5 - n * 2.6, -.2), (11 - n * 1.0, 1.7, 8.6 - n * .75), boot, .7)
    brick((0, -29, -.2), (6.8, 12, 5.8), boot, 1.4)
    left = -(s['width'] / 2 + s['psu'] / 2) * MM; low2 = GROUND + .0030
    nose = face - 32 * k; mid -= .2 * k
    cable([(jack.x, nose, mid), (jack.x, nose - .012, mid), (jack.x - .006, nose - .030, mid - .003), (jack.x - .030, nose - .036, mid - .016), (left - .020, nose - .020, mid - .055), (left - .040, face - .024, mid - .12),
(left - .052, face - .018, GROUND + .10), (left - .060, face - .010, GROUND + .035), (left - .078, face + .006, low2), (left - .112, face + .020, low2), (left - .150, face + .052, low2),
           (left - .168, face + .105, low2), (left - .158, face + .165, low2), (left - .166, face + .215, low2), (left - .140, face + .30, low2), (left - .13, face + .42, low2), (left - .20, face + .60, low2), (left - .34, face + .80, low2)], .0031, lead)
block(wall + right * .60 + level * .022 + up * (GROUND + .185), (.085, .044, .13), box_m)
block(plug + level * .012, (.045, .05, .045), cord_m)
for dx in (0, .055):
    bpy.ops.mesh.primitive_cylinder_add(radius=.011, depth=2.4, vertices=32); q = bpy.context.object; q.location = wall + right * (.585 + dx * .55) + level * .02 + up * (GROUND + .25 + 1.2); q.data.materials.append(pipe_m)
for h in (.42, .95): block(wall + right * .60 + level * .02 + up * (GROUND + h), (.09, .03, .022), pipe_m, .002)
for i in range(-3, 5): block(wall + right * (i * .62 + .17) + level * .012 + up * (GROUND + .010), (.011, .022, .024), cord_m, .002)
# Where the rubber meets the floor almost no light gets in, and dust gathers around it.
def halo(o):
    q = [o.matrix_world @ Vector(c) for c in o.bound_box]; xs, ys = [v.x for v in q], [v.y for v in q]
    m = bpy.data.materials.new('contact'); t = clear(m); pad = .009
    w, d = max(xs) - min(xs), max(ys) - min(ys)
    p = node(t, 'ShaderNodeSeparateXYZ', {0: node(t, 'ShaderNodeTexCoord').outputs['Object']}); M = lambda op, a, b=0: node(t, 'ShaderNodeMath', {0: a, 1: b}, operation=op).outputs[0]
    ex, ey = [M('MAXIMUM', M('SUBTRACT', M('ABSOLUTE', p.outputs[i]), v / 2 - .001), 0) for i, v in enumerate((w, d))]
    far = M('SQRT', M('ADD', M('MULTIPLY', ex, ex), M('MULTIPLY', ey, ey)))
    k = M('POWER', span(t, far, 0, pad, 1, 0), 2.6)
    node(t, 'ShaderNodeOutputMaterial', {'Surface': node(t, 'ShaderNodeMixShader', {0: M('MULTIPLY', k, .93), 1: node(t, 'ShaderNodeBsdfTransparent').outputs[0], 2: node(t, 'ShaderNodeBsdfDiffuse', {'Color': (.003, .003, .003, 1)}).outputs[0]}).outputs[0]})
    place('contact', quad(w + pad * 2, d + pad * 2), ((max(xs) + min(xs)) / 2, (max(ys) + min(ys)) / 2, GROUND + .00025), (0, 0, 0), (1, 1, 1), m)


for o in list(parts):
    if o.data.materials and o.data.materials[0].name.split('.')[0] == 'rubber' and min((o.matrix_world @ Vector(c)).z for c in o.bound_box) < GROUND + .002: halo(o)
# Grit on the concrete.
import random
random.seed(8); grit_m = solid('grit', '#8a8987', .9)
bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=1); stone = bpy.context.object; stone.data.materials.append(grit_m); stone.location.z = -9
for i in range(150):
    g = bpy.data.objects.new('grit', stone.data); scene.collection.objects.link(g); z = .0004 + random.random() ** 6 * .0009
    g.location = level * random.uniform(-1.1, 1.0) + right * random.uniform(-1.1, 1.1) + up * (GROUND + z * .5); g.scale = (z * random.uniform(.8, 2), z * random.uniform(.8, 1.6), z); g.rotation_euler.z = random.random() * 6
beam = bpy.data.lights.new('beam', 'SPOT'); beam.energy = 170; beam.spot_size = .55; beam.spot_blend = 1; beam.shadow_soft_size = .5; beam.use_shadow = False
b = bpy.data.objects.new('beam', beam); scene.collection.objects.link(b)
b.location = wall + level * .42 + right * 1.75 + up * 1.75; b.rotation_euler = (wall + right * .5 + up * .05 - b.location).to_track_quat('-Z', 'Y').to_euler()
world = bpy.data.worlds.new('w'); scene.world = world
t = clear(world) if not world.node_tree else world.node_tree; t.nodes.clear()
# The metal needs a real place to mirror: a photographed corridor (Poly Haven, CC0), greyed and unseen by the lens.
around = node(t, 'ShaderNodeMapping', {'Vector': node(t, 'ShaderNodeTexCoord').outputs['Generated'], 'Rotation': (0, 0, float(flag('--turn', 1.2)))}, vector_type='POINT').outputs[0]
sky = node(t, 'ShaderNodeTexEnvironment', {'Vector': around}); sky.image = bpy.data.images.load(f'{SCANS}/large_corridor_1k.hdr')
grey = node(t, 'ShaderNodeHueSaturation', {'Saturation': .25, 'Color': sky.outputs[0]}).outputs[0]
ray = node(t, 'ShaderNodeLightPath').outputs
power = node(t, 'ShaderNodeMath', {0: ray['Is Glossy Ray'], 1: float(flag('--env', 1.1))}, operation='MULTIPLY').outputs[0]
power = node(t, 'ShaderNodeMath', {0: power, 1: .01}, operation='ADD').outputs[0]
node(t, 'ShaderNodeOutputWorld', {'Surface': node(t, 'ShaderNodeBackground', {'Color': grey, 'Strength': power}).outputs[0]})

# One light group per LED ring, bottom to top, then the supply fans top to bottom.
layer = scene.view_layers[0]; layer.name = 'L'
rings = [o for o in parts if kind(o) == 'light']
core_x = (s['width'] / 2 - s['psu'] / 2) * MM
big = sorted({round(o.matrix_world.translation.z, 3) for o in rings if o.matrix_world.translation.x < core_x})
small = sorted({round(o.matrix_world.translation.z, 3) for o in rings if o.matrix_world.translation.x >= core_x}, reverse=True)
groups = ['base'] + [f'r{i}' for i in range(len(big) + len(small))] + ['link', 'run']
for g in groups: layer.lightgroups.add(name=g)
centre = {}
for o in scene.objects: 
    if o.type == 'LIGHT': o.lightgroup = 'base'
world.lightgroup = 'base'
for o in parts:
    k = kind(o); at = o.matrix_world.translation
    if k == 'light':
        side = at.x >= core_x
        g = f'r{len(big) + small.index(round(at.z, 3))}' if side else f'r{big.index(round(at.z, 3))}'
        o.lightgroup = g
        if at.y < 0: centre[g] = (at.copy(), 52.5 * MM * ((s['psu'] - 8) / 124 if side else min(s['width'] - 3, (s['height'] - s['cap'] - 4) / s['fans'] - 1) / 124))
    elif k == 'indicator': o.lightgroup = 'link'
    elif k == 'lamp': o.lightgroup = 'run'
    else: o.lightgroup = 'base'
bpy.data.objects['line'].lightgroup = 'base'
# What each ring throws into the room, from its own place in the case.
room, blades, frames = [bpy.data.collections.new(n) for n in ('room', 'blades', 'frames')]
for o in scene.objects:
    if o.type in ('MESH', 'CURVE') and (o not in parts or kind(o) == 'rubber'): room.objects.link(o)
for o in parts:
    if kind(o) == 'carbon': blades.objects.link(o)
    if kind(o) in ('polymer', 'wire', 'steel', 'rubber'): frames.objects.link(o)
for g, (c, rad) in centre.items():
    L = bpy.data.lights.new('throw', 'POINT'); L.shadow_soft_size = rad * 1.0; L.energy = .42 * (rad / .053) ** 2
    t = bpy.data.objects.new('throw', L); scene.collection.objects.link(t); t.location = c + Vector((0, -rad * .5, 0))
    t.visible_camera = t.visible_glossy = False; t.lightgroup = g
    t.light_linking.receiver_collection = room
    L = bpy.data.lights.new('halo', 'POINT'); L.shadow_soft_size = .004; L.energy = .24 * (rad / .053) ** 2; L.use_shadow = False
    t = bpy.data.objects.new('halo', L); scene.collection.objects.link(t); t.location = c + Vector((0, -.012, 0))
    t.visible_camera = t.visible_glossy = False; t.lightgroup = g; t.light_linking.receiver_collection = frames
    L = bpy.data.lights.new('back', 'AREA'); L.shape = 'DISK'; L.size = rad * .9; L.energy = float(flag('--back', .16)) * (rad / .053) ** 2
    t = bpy.data.objects.new('back', L); scene.collection.objects.link(t); at = min((Vector(h) for h in hubs), key=lambda h: (h - c).length); t.location = at + Vector((0, .0105, 0)); t.rotation_euler = (math.pi / 2, 0, 0)
    t.visible_camera = t.visible_glossy = False; t.lightgroup = g; t.light_linking.receiver_collection = drums

cam = bpy.data.cameras.new('c'); cam.sensor_fit = 'VERTICAL'; cam.angle_y = math.radians(21); cam.dof.use_dof = True
eye = bpy.data.objects.new('c', cam); scene.collection.objects.link(eye); scene.camera = eye
REACH = 1.41
front_y, core = s['depth'] / 2, -s['psu'] / 2
SPOT = {'body': (0, -.035 * s['height'], 0), 'deck': (core, s['height'] / 2 - s['cap'] / 2, front_y - s['offset']), 'intake': (core, 0, front_y),
        'psu': (s['width'] / 2 + 4, 0, front_y - s['offset']), 'side': ((s['width'] + s['psu']) / 2, 0, 0), 'rear': (0, 0, -front_y)}


def look(shot):
    x, y, z = SPOT[shot.get('aim', 'body')]
    at = Vector(((x + shot.get('shift', 0) * s['width']) * MM, -z * MM, (y + shot.get('rise', 0) * s['height']) * MM + root.location.z))
    if shot.get('aim', 'body') == 'body' and 'rise' not in shot: at = Vector((0, 0, -.0105))
    ya, pi = shot.get('yaw', s['angle']), shot.get('pitch', .235)
    d = Vector((math.sin(ya) * math.cos(pi), -math.cos(ya) * math.cos(pi), math.sin(pi)))
    eye.location = at + d * REACH / shot.get('zoom', 1); eye.rotation_euler = d.to_track_quat('Z', 'Y').to_euler()
    cam.shift_x = -shot.get('side', .12) * W / H; cam.shift_y = shot.get('lift', -.025 if shot.get('aim', 'body') == 'body' else 0)
    cam.dof.focus_distance = (REACH / shot.get('zoom', 1)) - shot.get('near', .13); cam.dof.aperture_fstop = shot.get('stop', 6.3)


r = scene.render
r.resolution_x, r.resolution_y, r.resolution_percentage = W, H, 100
r.use_persistent_data = True
cy = scene.cycles
cy.samples = int(flag('--samples', 64)); cy.use_adaptive_sampling = True; cy.adaptive_threshold = .03
cy.use_denoising = False; layer.cycles.denoising_store_passes = True
cy.sample_clamp_indirect = 5; cy.max_bounces = 7; cy.diffuse_bounces = 3; cy.glossy_bounces = 4; cy.transparent_max_bounces = 12

# Denoise every light group on its own, guided by the same albedo and normal.
import os, glob, numpy as np, OpenEXR
os.makedirs(target, exist_ok=True)
comp = bpy.data.node_groups.new('comp', 'CompositorNodeTree'); scene.compositing_node_group = comp
r.compositor_device = 'CPU'
source = comp.nodes.new('CompositorNodeRLayers')
sink = comp.nodes.new('CompositorNodeOutputFile'); sink.directory = target; sink.file_name = 'raw'
sink.format.media_type = 'MULTI_LAYER_IMAGE'; sink.format.color_depth = '16'; sink.format.exr_codec = 'ZIP'
for g in groups:
    dn = comp.nodes.new('CompositorNodeDenoise')
    comp.links.new(source.outputs[f'Combined_{g}'], dn.inputs['Image'])
    comp.links.new(source.outputs['Denoising Albedo'], dn.inputs['Albedo']); comp.links.new(source.outputs['Denoising Normal'], dn.inputs['Normal'])
    sink.file_output_items.new('RGBA', g); comp.links.new(dn.outputs[0], sink.inputs[g])
CUT = '--cut' in args
if CUT:
    # Product cut-outs for cards and lists: the room still lights the case, the lens does not see it.
    r.film_transparent = True; r.resolution_x = r.resolution_y = W = H = int(flag('--cut'))
    for o in scene.objects:
        if o.type in ('MESH', 'CURVE') and o not in parts: o.visible_camera = o.name.startswith('Cylinder') and drum.name in [m.name for m in o.data.materials]
    sink.file_output_items.new('RGBA', 'alpha'); comp.links.new(source.outputs['Alpha'], sink.inputs['alpha'])
import time
from bpy_extras.object_utils import world_to_camera_view as project


def shoot(name, shot, phase=0, blur=.0, on=True, crop=None):
    out = f'{target}/{name}.npz'
    if os.path.exists(out): return
    t0 = time.time(); look(shot); spin(phase, blur, on)
    r.use_border = r.use_crop_to_border = bool(crop)
    if crop: r.border_min_x, r.border_min_y, r.border_max_x, r.border_max_y = crop
    for f in glob.glob(f'{target}/raw*'): os.remove(f)
    bpy.ops.render.render()
    file = glob.glob(f'{target}/raw*')[0]
    with OpenEXR.File(file) as exr:
        data = {p.name(): p.channels[p.name()].pixels[..., :3].astype('float16') for p in exr.parts}
    pos = {}
    for g, (c, rad) in centre.items():
        a = project(scene, eye, c); b = project(scene, eye, c + Vector((rad, 0, 0))); u = project(scene, eye, c + Vector((0, 0, rad)))
        pos[g] = [a.x, 1 - a.y, b.x - a.x, a.y - b.y, u.x - a.x, a.y - u.y]
    meta = {'crop': crop, 'rings': pos, 'size': [W, H]}
    np.savez_compressed(out, meta=json.dumps(meta), **data)
    print(f'{model} {name} {time.time() - t0:.0f}s', flush=True)


def fans_box(shot, names, pad=1.18):
    """Smallest border that holds the given rings, as Blender border (origin bottom left)."""
    look(shot); bpy.context.view_layer.update(); xs, ys = [], []
    for g in names:
        c, rad = centre[g]
        for i in range(24):
            q = project(scene, eye, c + Vector((math.cos(i * .2618), 0, math.sin(i * .2618))) * rad * pad); xs.append(q.x); ys.append(q.y)
    lo = lambda v: max(0, min(v)); hi = lambda v: min(1, max(v))
    return [math.floor(lo(xs) * W) / W, math.floor(lo(ys) * H) / H, math.ceil(hi(xs) * W) / W, math.ceil(hi(ys) * H) / H]


from shots import SHOTS
if '--crop' in args:
    shoot('crop', SHOTS[model]['hero'], phase=.2, blur=float(flag('--blur', .12)), crop=list(map(float, flag('--crop').split(',')))); raise SystemExit
if CUT:
    turn_ = SHOTS[model]['hero'].get('yaw', s['angle']); wide = (abs(math.sin(turn_)) * s['depth'] + abs(math.cos(turn_)) * (s['width'] + s['psu'] + 8)) * MM; high = .3 * 1.03 + .235 * (abs(math.cos(turn_)) * s['depth'] + abs(math.sin(turn_)) * s['width']) * MM
    shoot('cut', {'side': 0, 'lift': .0, 'zoom': 2 * REACH * math.tan(cam.angle_y / 2) / (max(wide, high) * 1.2), 'stop': 11}, phase=.4, blur=.3); raise SystemExit
only = flag('--only', '').split(',') if '--only' in args else None
pitch_angle = 2 * math.pi / s['blades']
for name, shot in SHOTS[model].items():
    if only and name not in only: continue
    faces = shot.get('faces', list(centre))
    if name == 'hero':
        shoot('hero', shot); box = fans_box(shot, list(centre))
        for i in range(int(flag('--phases', 8))): shoot(f'hero_spin{i}', shot, phase=i / int(flag('--phases', 8)), blur=float(flag('--blur', .24)), crop=box)
        continue
    shoot(name + '_off', shot, on=False)
    if shot.get('switch'): shoot(name, shot, on=True)
    if shot.get('spin'):
        box = fans_box(shot, faces)
        for i in range(shot['spin']): shoot(f'{name}_slow{i}', shot, phase=(i + 1) / shot['spin'], blur=.05, crop=box)
        for i in range(2): shoot(f'{name}_fast{i}', shot, phase=1.1 + i * 2.17, blur=.3, crop=box)
