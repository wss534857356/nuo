#version 300 es
precision highp float;
layout(location=0) in vec4 geometry;
layout(location=1) in vec4 tint;
layout(location=2) in vec4 style;
layout(location=3) in vec4 texels;
uniform vec2 resolution;
flat out vec4 shape;
flat out vec4 color;
flat out vec4 params;
flat out vec4 source;

void main() {
    shape = geometry;
    params = style;
    color = tint;
    source = texels;
    vec2 lo = geometry.xy;
    vec2 hi = lo + geometry.zw;
    float pad = 1.0;
    if (style.x == 3.0) pad += style.z;
    if (style.x == 1.0) {
        // Line endpoints are screen positions, including for reversed curves.
        lo = min(geometry.xy, geometry.zw);
        hi = max(geometry.xy, geometry.zw);
        pad += 0.5 * style.y;
    }
    vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
    vec2 p = mix(floor(lo-pad), ceil(hi+pad), corner);
    if (style.w == 1.0) p = clamp(p, texels.xy, texels.zw);
    gl_Position = vec4(p/resolution * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
}
