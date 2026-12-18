// One fullscreen triangle. The persistent Rgba8Unorm image and destination
// have the same physical dimensions, so every fragment reads a single texel.
@group(0) @binding(0) var backing: texture_2d<f32>;

@vertex
fn vs(@builtin(vertex_index) index: u32) -> @builtin(position) vec4<f32> {
    let corner = vec2<f32>(f32((index << 1u) & 2u), f32(index & 2u));
    return vec4<f32>(corner * 2.0 - vec2<f32>(1.0), 0.0, 1.0);
}

@fragment
fn fs(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
    return textureLoad(backing, vec2<i32>(position.xy), 0);
}

@fragment
fn fs_srgb(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
    // Undo the target's automatic sRGB encode so the presented RGB bytes
    // match the unorm path. Alpha is never subject to gamma conversion.
    let pixel = textureLoad(backing, vec2<i32>(position.xy), 0);
    let low = pixel.rgb / 12.92;
    let high = pow((pixel.rgb + vec3<f32>(0.055)) / 1.055, vec3<f32>(2.4));
    let rgb = select(high, low, pixel.rgb <= vec3<f32>(0.04045));
    return vec4<f32>(rgb, pixel.a);
}
