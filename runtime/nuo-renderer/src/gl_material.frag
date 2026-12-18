#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;

uniform sampler2D scene;
uniform sampler2D blurred_x;
uniform bool horizontal;
// Same 96-byte Layer as material.wgsl: rect, params, tint, optics, secondary, joint.
uniform vec4 layer[6];
out vec4 pixel;

// Combine a pair of adjacent Gaussian weights into one bilinear sample.
vec3 gaussian(sampler2D source, vec2 uv, vec2 step_px, float sigma) {
    vec3 sum = textureLod(source, uv, 0.0).rgb;
    float weight = 1.0;
    float limit = ceil(3.0 * sigma);
    float k = -0.5 / max(sigma * sigma, 0.0001);
    for (float i = 1.0; i <= limit; i += 2.0) {
        float a = exp(k * i * i);
        float b = i+1.0 <= limit ? exp(k * (i+1.0) * (i+1.0)) : 0.0;
        float w = a + b;
        vec2 offset = (i + b/max(w, 1e-12)) * step_px;
        sum += w * (textureLod(source, uv+offset, 0.0).rgb +
                    textureLod(source, uv-offset, 0.0).rgb);
        weight += 2.0 * w;
    }
    return sum / weight;
}

float rounded(vec2 p, vec4 r, float radius) {
    vec2 half_size = 0.5 * r.zw;
    vec2 q = abs(p-r.xy-half_size) - half_size + radius;
    return length(max(q,vec2(0.0))) + min(max(q.x,q.y),0.0) - radius;
}

float distance_to_lens(vec2 p) {
    float a = rounded(p,layer[0],layer[1].x);
    if (layer[4].z <= 0.0) return a;
    float b = rounded(p,layer[4],layer[5].x);
    float k = layer[5].y;
    float h = max(k-abs(a-b),0.0) / max(0.0001,k);
    return min(a,b) - 0.25*k*h*h;
}

void main() {
    vec4 rect = layer[0], params = layer[1], tint = layer[2], optics = layer[3];
    vec2 size = vec2(textureSize(scene,0));
    vec2 px = 1.0 / size;
    if (horizontal) {
        pixel = vec4(gaussian(scene,gl_FragCoord.xy*px,vec2(px.x,0.0),params.y),1.0);
        return;
    }
    // Evaluate the lens in top-left coordinates, then invert just the
    // displacement's y component when sampling the bottom-left GL textures.
    vec2 p = vec2(gl_FragCoord.x,size.y-gl_FragCoord.y);
    float d = distance_to_lens(p);
    float coverage = clamp(0.5-d,0.0,1.0);
    if (coverage <= 0.0) discard;
    vec2 offset = vec2(0.0);
    float glint = 0.0, shadow = 0.0;
    if (optics.x == 2.0) {
        vec2 dx = vec2(0.75,0.0), dy = dx.yx;
        vec2 g = vec2(distance_to_lens(p+dx)-distance_to_lens(p-dx),
                      distance_to_lens(p+dy)-distance_to_lens(p-dy));
        vec2 n = g / max(0.95,length(g));
        vec2 light = optics.yz;
        vec2 dir = light / max(0.001,length(light));
        float press = optics.w;
        float band = clamp(0.23*min(rect.z,rect.w),8.0,52.0);
        float edge = 1.0-smoothstep(0.0,band,-d);
        offset = -n * params.w * edge * (1.0+0.2*press)
               + light * edge * (1.5+2.0*press) * min(1.0,0.1*params.w);
        float facing = dot(n,dir);
        float rim = 1.0-smoothstep(0.3,2.7,abs(d+1.6));
        float arc = pow(max(facing,0.0),4.0);
        float bounce = pow(max(-facing,0.0),6.0);
        glint = rim*(0.22+0.64*arc+0.38*bounce)
              + edge*edge*(0.055+0.24*arc+0.12*bounce+0.09*press);
        shadow = 0.17*edge*(1.0-arc)*(1.0-rim);
    }
    vec2 uv = (gl_FragCoord.xy + offset*vec2(1.0,-1.0))*px;
    vec3 color = params.y > 0.0
        ? gaussian(blurred_x,uv,vec2(0.0,px.y),params.y)
        : textureLod(scene,uv,0.0).rgb;
    float lum = dot(color,vec3(0.2126,0.7152,0.0722));
    color = clamp(mix(vec3(lum),color,params.z),0.0,1.0);
    color = mix(color,tint.rgb,tint.a);
    color = mix(color*(1.0-shadow),vec3(1.0),min(glint,1.0));
    pixel = vec4(color*coverage,coverage);
}
