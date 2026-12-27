// Half-resolution aperture integration. Keep both sides of the focal
// plane through the reduction, even on devices without float targets.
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
layout(location=1) out vec4 nearLayer;
layout(location=2) out vec2 disks;
void main(){
  vec4 back = vec4(0.), front = vec4(0.);
  vec3 shade = vec3(1.);
  disks = vec2(0.);
  for(int i=0; i<4; i++){
    vec2 pos = st + (vec2(i%2,i/2)-.5)/viewport;
    float z = distanceAt(pos);
    float c = circle(z);
    // Preserve the same contact shadow as the surface leaves focus.
    if(i==0 && shadowWeight>0.) shade=microShadow(pos,z,6.283*random(gl_FragCoord.xy));
    vec4 light = vec4(radiance(pos,z)*shade,1.);
    float w = smoothstep(.55,2.15,-c*radius);
    front += light*w;
    back += light*(1.-w);
    disks = max(disks,vec2(-c,c));
  }
  // Premultiplied area survives interpolation. A single strand can never
  // occupy all four pixels or cancel a large disk on the opposite side.
  gl_FragColor = .25*back;
  nearLayer = .25*front;
}
`

export const iris = /* glsl */ `
uniform sampler2D prepared, nearLayer, disks;
uniform vec2 viewport;
uniform float radius, aperture;
varying vec2 st;
void main() {
  vec2 center = texture2D(disks,st).rg;
  // Keep a narrow central ray for tips that fall between the first ring
  // of aperture samples and the optical axis.
  vec4 front = texture2D(nearLayer,st) * .24;
  vec4 back = texture2D(prepared,st) * .16;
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
  int taps = int(clamp(5.+.94*radius,16.,30.));
  for (int i=0; i<taps; ++i) {
    float r = (float(i)+.5)/float(taps);
    float chord=dot(ray,radial);
    vec2 pupil=ray-radial*chord*clip*(.8+.2*abs(chord));
    vec2 uv = st+pixel*pupil*r;
    // Read the two small radii first. Most rays miss at least one layer.
    vec2 s = textureLod(disks,uv,0.).rg;
    float fringe = (.5-r*r)*.092;
    if(s.x>0. && s.x>r-penumbra){
      float area = 2.*r*smoothstep(r-penumbra,r+penumbra,s.x);
      vec4 layer = textureLod(nearLayer,uv,0.);
      layer.rb *= vec2(1.-fringe*s.x,1.+fringe*s.x);
      front += layer * (area/max(s.x*s.x,penumbra*penumbra));
    }
    // Only exposed background can fill the gap behind a foreground edge.
    float farW = 2.*r*smoothstep(r-penumbra,r+penumbra,min(center.y,s.y));
    farW += max(0.,center.x-r);
    if(farW>0.){
      vec4 layer = textureLod(prepared,uv,0.);
      layer.rb *= vec2(1.+fringe*s.y,1.-fringe*s.y);
      back += layer * farW;
    }
    ray = turn*ray;
  }
  float coverage = min(front.a/float(taps),1.);
  vec3 nearColor = front.rgb/max(.00001,front.a);
  vec3 farColor = back.a>.0001 ? back.rgb/back.a : nearColor;
  vec3 color = mix(farColor,nearColor,coverage);
  gl_FragColor = vec4(color,coverage);
}
`
