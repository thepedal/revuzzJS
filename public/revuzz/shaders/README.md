# ReVuzz shaders

Copied unchanged from ReVuzz 2.14.4 (`shaders/`), GPL-3.0-or-later like the rest of ReVuzzJS and ReVuzz.
These are the built-in generators and effects, plus the fixed plumbing `composite.frag` and
`present.frag`. The 3D kinds (geometry, light, camera, projector) and `sky.frag`, `sky_ibl.frag` and
`videosource.frag`, which need camera, environment-map or video input, are left out for now.

Treat ReVuzz as the source: change a shader there, then copy it here again.
