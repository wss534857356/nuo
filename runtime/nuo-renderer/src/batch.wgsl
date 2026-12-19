// The instance buffer contains four vec4s in target pixels. Each instance
// draws one four-vertex triangle strip. The host supplies the scissor.
@group(0) @binding(0) var<uniform> resolution: vec4<f32>;
@group(0) @binding(1) var glyph_atlas: texture_2d<f32>;
@group(0) @binding(2) var glyph_sampler: sampler;

struct Quad {
    @builtin(position) position: vec4<f32>,
    @location(0) @interpolate(flat) shape: vec4<f32>,
    @location(1) @interpolate(flat) tint: vec4<f32>,
    @location(2) @interpolate(flat) params: vec4<f32>,
    @location(3) @interpolate(flat) texels: vec4<f32>,
}

@vertex
fn vs(
    @builtin(vertex_index) index: u32,
    @location(0) geometry: vec4<f32>,
    @location(1) tint: vec4<f32>,
    @location(2) style: vec4<f32>,
    @location(3) texels: vec4<f32>,
) -> Quad {
    var lo = geometry.xy;
    var hi = lo + geometry.zw;
    var fringe = 1.0;
    if (style.x == 3.0) {fringe += style.z;}
    if (style.x == 1.0) {
        // A stroke's geometry holds the two endpoints in drawing order.
        lo = min(geometry.xy, geometry.zw);
        hi = max(geometry.xy, geometry.zw);
        fringe += 0.5 * style.y;
    }
    let corner = vec2<f32>(f32(index & 1u), f32(index >> 1u));
    let p = mix(floor(lo - vec2<f32>(fringe)), ceil(hi + vec2<f32>(fringe)), corner);
    // Solid geometry has no atlas coordinates. Use that slot for a clip box.
    let clipped = select(p, clamp(p,texels.xy,max(texels.xy,texels.zw)), style.w == 1.0);
    let ndc = (clipped / resolution.xy) * vec2<f32>(2.0, -2.0) + vec2<f32>(-1.0, 1.0);
    return Quad(vec4<f32>(ndc, 0.0, 1.0), geometry, tint, style, texels);
}

fn coverage(distance_px: f32) -> f32 {
    return clamp(0.5 - distance_px, 0.0, 1.0);
}

@fragment
fn fs(q: Quad) -> @location(0) vec4<f32> {
    // WebGPU fragment coordinates already have the top-left origin of PUI1.
    let p = q.position.xy;
    if (q.params.x == 2.0) {
        if (any(q.shape.zw <= vec2<f32>(0.0)) || any(q.texels.zw < vec2<f32>(1.0))) {
            discard;
        }
        let uv = (p - q.shape.xy) / q.shape.zw;
        if (any(uv < vec2<f32>(0.0)) || any(uv >= vec2<f32>(1.0))) {
            discard;
        }
        // The atlas already stores premultiplied RGBA. Keep the bilinear
        // footprint inside this cell and select an explicit level in the branch.
        let center = vec2<f32>(0.5);
        let local = clamp(uv * q.texels.zw, center, q.texels.zw - center);
        let sample_uv = (q.texels.xy + local) / vec2<f32>(textureDimensions(glyph_atlas, 0));
        return textureSampleLevel(glyph_atlas, glyph_sampler, sample_uv, 0.0) * vec4<f32>(q.tint.rgb,1.0) * q.tint.a;
    }

    var mask: f32;
    if (q.params.x == 1.0) {
        let delta = q.shape.zw - q.shape.xy;
        let v = p - q.shape.xy;
        let t = clamp(dot(v, delta) / max(dot(delta, delta), 1e-8), 0.0, 1.0);
        let d = length(v - t * delta);
        mask = min(q.params.y, coverage(d - 0.5 * q.params.y));
    } else {
        let half_size = q.shape.zw * 0.5;
        let radius = min(q.params.y, min(half_size.x, half_size.y));
        let v = abs(p - q.shape.xy - half_size) - half_size + vec2<f32>(radius);
        let d = length(max(v, vec2<f32>(0.0))) + min(max(v.x, v.y), 0.0) - radius;
        mask = coverage(d);
        if (q.params.x == 3.0) {
            mask = 1.0-smoothstep(-q.params.z,q.params.z,d);
        } else if (q.params.x == 0.0 && q.params.z > 0.0) {
            mask -= coverage(d + q.params.z);
        }
    }
    let alpha = q.tint.a * mask;
    var rgb=q.tint.rgb;
    if (q.params.x == 4.0) {
        let c=u32(q.params.z);
        let bottom=vec3<f32>(vec3<u32>((c>>16u)&255u,(c>>8u)&255u,c&255u))/255.0;
        rgb=mix(rgb,bottom,clamp((p.y-q.shape.y)/q.shape.w,0.0,1.0));
    }
    return vec4<f32>(rgb * alpha, alpha);
}
