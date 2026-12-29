"use client";
import { useEffect, useRef } from "react";
export type Mood = "hi" | "busy" | "yay" | "oops" | "listen" | "talk";
/** A still picture of the light, made by scripts/make/orb.mjs from the shader below. */
import { ORB } from "./orb-still";
export const VERT = "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";
/** Slow currents of violet and blue light inside a glass ball. `e` is how awake it is, `w` how much it turns to amber. */
export const FRAG = `precision highp float;uniform vec2 r;uniform float t,e,w,g;
float h(vec3 p){p=fract(p*.3183+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float n(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z);}
float fb(vec3 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*n(p);p=p*2.03+vec3(1.7,9.2,3.1);a*=.5;}return s;}
void main(){vec2 u=(gl_FragCoord.xy*2.-r)/min(r.x,r.y)*1.42;float d=length(u),R=1.+.012*e*sin(t*2.6);
vec3 vio=mix(vec3(.43,.29,1.),vec3(1.,.52,.16),w),blu=mix(vec3(.16,.45,1.),vec3(1.,.72,.3),w),pal=mix(vec3(.80,.76,1.),vec3(1.,.93,.78),w),deep=mix(vec3(.035,.04,.16),vec3(.17,.07,.05),w);
float halo=exp(-max(d-R,0.)*4.2)*smoothstep(1.42,1.05,d)*(.34+.16*e);vec3 c=mix(blu,vio,.62)*halo;float al=halo;
if(d<R+.01){float z=sqrt(max(R*R-d*d,0.));vec3 q=vec3(u,z);float s=t*(.11+.2*e);vec3 v=q*1.25+vec3(s*.7,-s,s*.4);vec3 k=vec3(fb(v),fb(v+vec3(5.2,1.3,s)),fb(v+vec3(1.7,8.3,-s)));float m=fb(q*1.15+2.6*k+vec3(-s,s*.5,0.));
float a=smoothstep(.33,.7,m),b=smoothstep(.36,.8,k.y+.25*m-.02),l=smoothstep(.62,.84,m*.72+k.x*.42);
vec3 x=deep;x=mix(x,blu*.82,b*.85);x=mix(x,vio*1.04,a*.92);x+=pal*l*(.42+.3*e);
float f=pow(1.-z/R,2.6);x=mix(x,x*.42,smoothstep(.25,1.,1.-z/R)*.62);x+=mix(blu,vio,.5+.5*u.x)*f*.95+pal*pow(f,3.)*.42;
vec2 hl=u-vec2(-.36,.44);x+=vec3(1.)*exp(-dot(hl,hl)*17.)*.30;x+=pal*exp(-pow(length(u-vec2(.05,-.12))-.86,2.)*150.)*smoothstep(-.1,-.9,u.y)*.22;
float ed=smoothstep(R+.01,R-.012,d);c=mix(c,x,ed);al=max(al,ed);}
gl_FragColor=vec4(min(c,vec3(1.)),al);}`;
const TARGET: Record<Mood, [number, number]> = { hi: [0.42, 0], busy: [0.95, 0], yay: [0.55, 0], oops: [0.25, 1], listen: [0.5, 0], talk: [1, 0] };
/** The assistant itself. Large ones move; small ones use the still picture, so a page never runs more than one or two. */
export function Orb({ mood = "hi", size = 96, live }: { mood?: Mood; size?: number; live?: boolean }) {
  const cv = useRef<HTMLCanvasElement>(null), want = useRef(TARGET[mood]), wake = useRef<() => void>(() => {}), moving = live ?? size >= 96; want.current = TARGET[mood];
  useEffect(() => { wake.current(); }, [mood]);
  useEffect(() => {
    const c = cv.current, g = moving && c ? c.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: "low-power" }) : null; if (!c || !g) return;
    const sh = (k: number, s: string) => { const x = g.createShader(k)!; g.shaderSource(x, s); g.compileShader(x); return x; }, pr = g.createProgram()!; g.attachShader(pr, sh(g.VERTEX_SHADER, VERT)); g.attachShader(pr, sh(g.FRAGMENT_SHADER, FRAG)); g.linkProgram(pr); if (!g.getProgramParameter(pr, g.LINK_STATUS)) return; g.useProgram(pr);
    g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer()); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW); const p = g.getAttribLocation(pr, "p"); g.enableVertexAttribArray(p); g.vertexAttribPointer(p, 2, g.FLOAT, false, 0, 0);
    const u = (n: string) => g.getUniformLocation(pr, n), ur = u("r"), ut = u("t"), ue = u("e"), uw = u("w"), px = Math.round(size * Math.min(2, devicePixelRatio || 1)), still = matchMedia("(prefers-reduced-motion: reduce)").matches; c.width = c.height = px; g.viewport(0, 0, px, px);
    let [e, w] = want.current, t = 7, last = 0, f = 0, seen = true, slow = 0, step = 33;
    const draw = () => { g.uniform2f(ur, px, px); g.uniform1f(ut, t); g.uniform1f(ue, e); g.uniform1f(uw, w); g.drawArrays(g.TRIANGLES, 0, 3); };
    const loop = (n: number) => { f = 0; if (!seen || document.hidden) return; f = requestAnimationFrame(loop); if (n - last < step) return; const dt = Math.min(0.1, (n - last) / 1000); slow = last ? slow * 0.9 + (n - last) * 0.1 : 0; if (slow > 90) step = 120; last = n; const [E, W] = want.current; e += (E - e) * Math.min(1, dt * 3); w += (W - w) * Math.min(1, dt * 4); t += dt * (0.8 + e * 1.4); draw(); };
    const start = () => { if (still) { [e, w] = want.current; draw(); } else if (!f) { last = 0; f = requestAnimationFrame(loop); } }; wake.current = start; draw(); c.classList.add("on"); start();
    const io = new IntersectionObserver(([x]) => { seen = x.isIntersecting; if (seen) start(); }), lost = (x: Event) => { x.preventDefault(); c.classList.remove("on"); cancelAnimationFrame(f); f = 0; seen = false; }; io.observe(c); document.addEventListener("visibilitychange", start); c.addEventListener("webglcontextlost", lost);
    return () => { cancelAnimationFrame(f); f = 1; io.disconnect(); document.removeEventListener("visibilitychange", start); wake.current = () => {}; };
  }, [moving, size]);
  return <span className={`orb ${mood}`} style={{ width: size, height: size }} aria-hidden="true"><img src={ORB} alt="" />{moving && <canvas ref={cv} />}</span>;
}
