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
`

export const prefilter =
  lens +
  /* glsl */ `
void main(){
  vec3 rgb = vec3(0.), foreground = vec3(0.);
  float coverage = 0.;
  vec4 coc;
  for(int i=0; i<4; i++){
    vec2 pos = st + (vec2(i%2,i/2)-.5)/viewport;
    float z = distanceAt(pos);
    coc[i] = circle(z);
    vec3 sampleColor = radiance(pos,z);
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
  float c = front ? nearC * mix(.69,1.,coverage*.25) : farC;
  vec3 layer = front ? foreground/max(.001,coverage) :
    (rgb-foreground)/max(.001,4.-coverage);
  gl_FragColor = vec4(mix(.25*rgb,layer,front?.66:.82), .5+.5*c);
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
