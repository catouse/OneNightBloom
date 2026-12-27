// Half-resolution aperture integration. The signed circle of confusion is
// packed in alpha so the same passes work without floating-point targets.
export const lens = /* glsl */ `
uniform sampler2D beauty, depth;
uniform vec2 viewport, clipping;
uniform float focus, inFocus, aperture, radius;
varying vec2 st;

float distanceAt(vec2 uv) {
  float d = texture2D(depth,uv).x;
  return clipping.x * clipping.y / (clipping.y - d*(clipping.y - clipping.x));
}
float circle(float z) {
  float delta = z - focus;
  float coc = max(0.,abs(delta)-.47*inFocus) / max(z,.35*focus);
  // The distant garden plate is already photographed out of focus.
  return z > clipping.y * .995 ? .42 : sign(delta) * min(1.,coc*aperture);
}
// Apply aerial perspective before aperture integration to avoid stamping
// the original silhouette of a far petal over its softened edge.
vec3 radiance(vec2 uv,float z) {
  vec3 color = texture2D(beauty,uv).rgb;
  return color * (1. - .39 * smoothstep(7.,22.,z-focus) * (1.-step(clipping.y*.995,z)));
}
float random(vec2 p) {
  return fract(52.982 * fract(dot(p, vec2(.06711056,.00583715))));
}
uniform highp sampler2D nearShadow;
uniform mat4 toLight;
uniform float shadowSpan, shadowWeight;
vec3 microShadow(vec2 uv, float z, float seed) {
  if(shadowWeight==0. || abs(z-focus)>.19) return vec3(1.);
  mat2 turn = mat2(-.73737, .67549, -.67549, -.73737);
  vec2 axis=vec2(cos(seed),sin(seed));
  vec4 q = toLight * vec4(uv*2.-1., texture2D(depth, uv).r*2.-1., 1.);
  vec3 v = .5+.5*q.xyz/q.w;
  vec3 border = abs(v-.5);
  float weight = 1.-smoothstep(.4,.49,max(border.x,border.y));
  weight *= smoothstep(.0,.057,v.z)*(1.-smoothstep(.22,.4,v.z));
  if(weight<=0.) return vec3(1.);
  // Light depth spans exactly one centimetre. Widen the penumbra
  // with the gap to the blocker, fading long shadows into the wide map.
  float gap = max(0., v.z-texture2D(nearShadow,v.xy).r);
  float pixel = 1./float(textureSize(nearShadow,0).x);
  float bias = .00041 + .81*pixel*shadowSpan;
  float spread = pixel*1.55 + .119*min(gap,.06)/shadowSpan;
  float sum = 0.;
  for(int i=0; i<8; i++) {
    vec2 point = v.xy + axis * spread * sqrt((float(i)+.5)/8.);
    float d = v.z-texture2D(nearShadow,point).r;
    sum += smoothstep(bias,2.15*bias,d)*(1.-smoothstep(.018,.117,d));
    axis = turn * axis;
  }
  float darkness = sum * weight * shadowWeight * (1.-smoothstep(.09,.19,abs(z-focus))) / 8.;
  return 1. - vec3(.56,.52,.45)*darkness;
}
`

export const prefilter =
  lens +
  /* glsl */ `
void main(){
  vec3 rgb = vec3(0.), foreground = vec3(0.);
  float coverage = 0.;
  vec3 shade = vec3(1.);
  vec4 coc;
  for(int i=0; i<4; i++){
    vec2 pos = st + (vec2(i%2,i/2)-.5)/viewport;
    float z = distanceAt(pos);
    coc[i] = circle(z);
    // Preserve the same contact shadow as the surface leaves focus.
    if(i==0 && shadowWeight>0.) shade=microShadow(pos,z,6.283*random(gl_FragCoord.xy));
    vec3 sampleColor = radiance(pos,z)*shade;
    float w = smoothstep(0.48,2.4,-coc[i]*radius);
    rgb += sampleColor;
    foreground += sampleColor*w;
    coverage += w;
  }
  // Retain thin foreground silhouettes instead of averaging their depths
  // with the background and bringing them spuriously into focus.
  float nearC = min(min(coc.x,coc.y),min(coc.z,coc.w));
  float farC = max(max(coc.x,coc.y),max(coc.z,coc.w));
  // Keep the colour of a near hair out of the far sample and vice versa.
  // A single subpixel strand covers less aperture than a solid foreground.
  bool front = coverage>.35 && -nearC > farC*.34;
  float density=smoothstep(.58,3.8,coverage);
  float c = front ? nearC * mix(.62,1.,density) : farC;
  vec3 layer = front ? foreground/max(.001,coverage) :
    (rgb-foreground)/max(.001,4.-coverage);
  // A lone sliver of bright down contributes only its covered area to
  // the defocused layer, otherwise it blooms like a solid white scale.
  gl_FragColor = vec4(mix(.25*rgb,layer,front?mix(.14,.72,density):.82), .5+.5*c);
}
`

export const iris = /* glsl */ `
uniform sampler2D prepared;
uniform vec2 viewport;
uniform float radius, aperture;
varying vec2 st;
void main() {
  vec4 center = texture2D(prepared,st);
  float c = center.a*2.-1.;
  vec4 front = vec4(0.);
  vec4 back = vec4(center.rgb,1.) * .21;
  vec2 pixel = radius/viewport;
  float penumbra = 1.35/radius;
  // Oblique rays see a clipped entrance pupil. Cat's eyes are tangential
  // at the frame edges and become rounder as the lens stops down.
  vec2 field = (st-.5)*viewport*2./length(viewport);
  float side = length(field);
  vec2 radial = field/max(.0001,side);
  float clip = smoothstep(.16,1.,side)*mix(.16,.37,smoothstep(1.9,3.85,aperture));
  float angle = fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))) * 6.283185;
  vec2 ray = vec2(cos(angle),sin(angle));
  mat2 turn = mat2(-.737369,.675490,-.675490,-.737369);
  // Sample in concentric golden-angle turns. Weight by annular area.
  // Foreground disks can cover a sharp subject, background disks cannot.
  // A small aperture footprint on the sensor needs fewer samples. Keep
  // the denser integration for macro shots and large specular disks.
  int taps = int(clamp(7.+1.38*radius,20.,44.));
  for (int i=0; i<taps; ++i) {
    float r = (float(i)+.5)/float(taps);
    float chord=dot(ray,radial);
    vec2 pupil=ray-radial*chord*clip*(.8+.2*abs(chord));
    vec4 src = texture2D(prepared,st+pixel*pupil*r);
    float s = src.a*2.-1.;
    float accept = smoothstep(r-penumbra,r+penumbra,abs(s));
    float area = 2.*r * accept;
    float nearW = area * smoothstep(.018,.13,-s) / max(s*s,.014);
    float farW = area * smoothstep(r-penumbra,r+penumbra,min(c,s));
    // Pull exposed background into the space behind a blurred foreground edge.
    farW += max(0.,-c-r)*smoothstep(-.11,.01,s);
    // A very small longitudinal colour shift changes sign across focus.
    float fringe = (.5-r*r)*s*.092;
    vec4 sampleColor = vec4(src.rgb*vec3(1.+fringe,1.,1.-fringe),1.);
    back += sampleColor * farW;
    front += sampleColor * nearW;
    ray = turn*ray;
  }
  float coverage = min(front.a/float(taps),1.);
  vec3 color = mix(back.rgb/back.a,front.rgb/max(.001,front.a),coverage);
  gl_FragColor = vec4(color,coverage);
}
`
