// Coordinates are physical pixels from the upper left. Each pass reads a
// different texture from the one it writes; the retained scene stays intact.
@group(0) @binding(0) var scene: texture_2d<f32>;
@group(0) @binding(1) var linear_sampler: sampler;
@group(0) @binding(2) var blurred_x: texture_2d<f32>;

struct Lens {
    @builtin(position) p: vec4<f32>,
    @location(0) @interpolate(flat) rect: vec4<f32>,
    @location(1) @interpolate(flat) params: vec4<f32>,
    @location(2) @interpolate(flat) tint: vec4<f32>,
    @location(3) @interpolate(flat) optics: vec4<f32>,
    @location(4) @interpolate(flat) secondary: vec4<f32>,
    @location(5) @interpolate(flat) joint: vec4<f32>,
}

@vertex
fn vs(@builtin(vertex_index) i: u32,
      @location(0) rect: vec4<f32>, @location(1) params: vec4<f32>,
      @location(2) tint: vec4<f32>, @location(3) optics: vec4<f32>,
      @location(4) secondary: vec4<f32>, @location(5) joint: vec4<f32>) -> Lens {
    let corner = vec2<f32>(f32((i << 1u) & 2u), f32(i & 2u));
    return Lens(vec4<f32>(corner * 2.0 - 1.0, 0.0, 1.0), rect, params, tint, optics, secondary, joint);
}

// Pair adjacent Gaussian weights into one bilinear fetch on each side.
// At non-integral refracted coordinates this is an approximation.
fn gaussian(tex: texture_2d<f32>, uv: vec2<f32>, step_px: vec2<f32>, sigma: f32) -> vec3<f32> {
    var sum = textureSampleLevel(tex, linear_sampler, uv, 0.0).rgb;
    var weight = 1.0;
    let limit = ceil(3.0 * sigma);
    let k = -0.5 / max(sigma * sigma, 0.0001);
    for (var i = 1.0; i <= limit; i += 2.0) {
        let a = exp(k * i * i);
        let b = select(0.0, exp(k * (i+1.0) * (i+1.0)), i+1.0 <= limit);
        let w = a+b;
        let offset = (i + b/max(w, 1e-12)) * step_px;
        sum += w * (textureSampleLevel(tex, linear_sampler, uv+offset, 0.0).rgb +
                    textureSampleLevel(tex, linear_sampler, uv-offset, 0.0).rgb);
        weight += 2.0*w;
    }
    return sum/weight;
}

@fragment
fn horizontal(l: Lens) -> @location(0) vec4<f32> {
    let px = 1.0 / vec2<f32>(textureDimensions(scene));
    return vec4<f32>(gaussian(scene, l.p.xy*px, vec2<f32>(px.x,0.0), l.params.y), 1.0);
}

fn rounded(p: vec2<f32>, r: vec4<f32>, radius: f32) -> f32 {
    let half_size = 0.5*r.zw;
    let q = abs(p-r.xy-half_size) - half_size + radius;
    return length(max(q,vec2<f32>(0.0))) + min(max(q.x,q.y),0.0) - radius;
}

fn distance_to_lens(l: Lens, p: vec2<f32>) -> f32 {
    let a = rounded(p,l.rect,l.params.x);
    if (l.secondary.z <= 0.0) {return a;}
    let b = rounded(p,l.secondary,l.joint.x);
    let k = l.joint.y;
    let h = max(k-abs(a-b),0.0) / max(0.0001,k);
    return min(a,b) - 0.25*k*h*h;
}

@fragment
fn composite(l: Lens) -> @location(0) vec4<f32> {
    let p = l.p.xy;
    let d = distance_to_lens(l,p);
    let coverage = clamp(0.5-d,0.0,1.0);
    if (coverage <= 0.0) {discard;}
    let px = 1.0 / vec2<f32>(textureDimensions(scene));
    var offset = vec2<f32>(0.0);
    var glint = 0.0;
    var shadow = 0.0;
    if (l.optics.x == 2.0) {
        let dx = vec2<f32>(0.75,0.0);
        let dy = dx.yx;
        let g = vec2<f32>(distance_to_lens(l,p+dx)-distance_to_lens(l,p-dx),
                          distance_to_lens(l,p+dy)-distance_to_lens(l,p-dy));
        // Fade the normal where the two distance gradients cancel. Normalizing
        // tiny differences here would create a seam in the joining surface.
        let n = g / max(0.95,length(g));
        let light = l.optics.yz;
        let dir = light / max(0.001,length(light));
        let press = l.optics.w;
        let band = clamp(0.23*min(l.rect.z,l.rect.w),8.0,52.0);
        let edge = 1.0-smoothstep(0.0,band,-d);
        // A convex rim bends the underlying pattern toward the lens interior.
        offset = -n * l.params.w * edge * (1.0+0.2*press)
                 + light * edge * (1.5+2.0*press) * min(1.0,0.1*l.params.w);
        let facing = dot(n,dir);
        let rim = 1.0-smoothstep(0.3,2.7,abs(d+1.6));
        let arc = pow(max(facing,0.0),4.0);
        let bounce = pow(max(-facing,0.0),6.0);
        glint = rim*(0.22+0.64*arc+0.38*bounce)
              + edge*edge*(0.055+0.24*arc+0.12*bounce+0.09*press);
        shadow = 0.17*edge*(1.0-arc)*(1.0-rim);
    }
    let uv = (p+offset)*px;
    var color: vec3<f32>;
    if (l.params.y > 0.0) {
        color = gaussian(blurred_x,uv,vec2<f32>(0.0,px.y),l.params.y);
    } else {
        color = textureSampleLevel(scene,linear_sampler,uv,0.0).rgb;
    }
    let lum = dot(color,vec3<f32>(0.2126,0.7152,0.0722));
    color = clamp(mix(vec3<f32>(lum),color,l.params.z),vec3<f32>(0.0),vec3<f32>(1.0));
    color = mix(color,l.tint.rgb,l.tint.a);
    color = mix(color*(1.0-shadow),vec3<f32>(1.0),min(glint,1.0));
    return vec4<f32>(color*coverage,coverage);
}
