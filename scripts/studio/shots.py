"""Camera set-ups of the start-up film of each enclosure (angles in radians).

`aim` is a point of the case, `rise` and `shift` move it by case heights and widths.
`switch` renders the rocker both ways, `spin` is the number of blade positions.
"""
SHOTS = {
    # Classic: finger on the switch, then the intakes.
    'btc': {'hero': {}, 'a': dict(aim='deck', shift=-.12, yaw=.24, pitch=.09, zoom=2.7, stop=5, near=.0, switch=True),
            'b': dict(aim='intake', rise=.12, yaw=.52, pitch=.06, zoom=2.0, stop=5, near=.0, spin=6)},
    # Eruption: from the mains socket at the floor, upwards.
    'doge': {'hero': {}, 'a': dict(aim='psu', rise=-.3, shift=-.2, yaw=.42, pitch=.04, zoom=2.5, stop=5, near=.0),
             'b': dict(aim='intake', rise=-.06, shift=.2, yaw=.26, pitch=.01, zoom=1.65, stop=5, near=.0, spin=6)},
    # Frost: along the brushed sheet to the light.
    'alph': {'hero': {}, 'a': dict(aim='side', rise=.05, yaw=1.22, pitch=.1, zoom=1.75, stop=5, near=.05),
             'b': dict(aim='psu', shift=-.3, yaw=.5, pitch=.1, zoom=1.7, stop=5, near=.0, spin=6)},
    # Turbine: the supply fans first, then the big rotors.
    'kda': {'hero': {}, 'a': dict(aim='psu', rise=.06, yaw=.3, pitch=.08, zoom=2.1, stop=5, near=.0, spin=5),
            'b': dict(aim='intake', rise=.08, yaw=-.36, pitch=.08, zoom=1.8, stop=5, near=.0, spin=6)},
    # Sync: from above, then face to face, all on one beat.
    'ckb': {'hero': {}, 'a': dict(aim='body', rise=.1, yaw=.24, pitch=.92, zoom=1.35, stop=6, near=.1, switch=True),
            'b': dict(aim='intake', shift=.28, yaw=.06, pitch=.03, zoom=1.6, stop=5, near=.0, spin=6)},
    # Scan: light falling behind the mesh.
    'etc': {'hero': {}, 'a': dict(aim='intake', rise=.24, yaw=.5, pitch=.12, zoom=2.4, stop=5, near=.0, switch=True),
            'b': dict(aim='intake', rise=-.02, yaw=.62, pitch=.05, zoom=1.7, stop=5, near=.0, spin=6)},
    # Spin: the back first, then the face.
    'sc': {'hero': {}, 'a': dict(aim='rear', yaw=3.62, pitch=.16, zoom=1.45, stop=6, near=.0),
           'b': dict(aim='intake', rise=.06, yaw=.4, pitch=.08, zoom=1.8, stop=5, near=.0, spin=6)},
}
