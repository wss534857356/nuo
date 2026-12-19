#version 300 es
precision highp float;
uniform vec2 resolution;
uniform highp sampler2D atlas;
flat in vec4 shape;
flat in vec4 color;
flat in vec4 params;
flat in vec4 source;
out vec4 pixel;

// A distance in physical pixels keeps the coverage ramp independent of zoom.
float coverage(float distancePx) {
    return clamp(0.5-distancePx, 0.0, 1.0);
}
void main() {
    vec2 p = vec2(gl_FragCoord.x, resolution.y-gl_FragCoord.y);
    if (params.x == 2.0) {
        vec2 uv = (p-shape.xy)/shape.zw;
        if (any(lessThan(uv,vec2(0))) || any(greaterThanEqual(uv,vec2(1)))) discard;
        vec2 pos = clamp(uv*source.zw, vec2(0.5), source.zw-0.5);
        // Atlas contains premultiplied RGBA. No filtering across glyph cells.
        pixel = texture(atlas, (source.xy+pos)/vec2(textureSize(atlas,0))) * vec4(color.rgb,1.0) * color.a;
        return;
    }
    float mask;
    if (params.x == 1.0) {
        vec2 line = shape.zw-shape.xy;
        float t = clamp(dot(p-shape.xy,line)/max(dot(line,line),1e-8),0.0,1.0);
        float d = length(p-shape.xy-t*line);
        mask = min(params.y, coverage(d-0.5*params.y));
    } else {
        vec2 halfSize = shape.zw*0.5;
        float r = min(params.y,min(halfSize.x,halfSize.y));
        vec2 q = abs(p-shape.xy-halfSize)-halfSize+r;
        float d = length(max(q,0.0))+min(max(q.x,q.y),0.0)-r;
        mask = coverage(d);
        if (params.x == 3.0) mask = 1.0 - smoothstep(-params.z,params.z,d);
        else if (params.x == 0.0 && params.z > 0.0) mask -= coverage(d+params.z);
    }
    float alpha = color.a * mask;
    vec3 rgb=color.rgb;
    if (params.x==4.0) {
        uint c=uint(params.z);
        vec3 end=vec3((c>>16)&255u,(c>>8)&255u,c&255u)/255.0;
        rgb=mix(rgb,end,clamp((p.y-shape.y)/shape.w,0.0,1.0));
    }
    pixel = vec4(rgb*alpha, alpha);
}
