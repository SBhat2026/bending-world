// Post-processing for the two enhanced art styles.
//
//   realistic: HDR scene (4× MSAA) → dual-Kawase bloom → sun shafts →
//              ACES tone map → time-of-day grade → vignette → sRGB
//   animated:  same chain plus ink outlines (from scene depth), comic
//              halftone in the shadows, print misregistration and a punchier
//              grade — paired with toon materials from stylize.js
//
// The scene renders into a half-float target untouched by three's own tone
// mapping (three skips it for render targets), so bloom works on real HDR
// values and the final pass does the tone map once.
(function () {
  const VS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
  const LEVELS = 5;

  const BRIGHT = `
    uniform sampler2D tDiffuse; uniform float threshold; uniform float knee; varying vec2 vUv;
    void main(){
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      float l = max(c.r, max(c.g, c.b));
      float soft = clamp(l - threshold + knee, 0.0, 2.0 * knee);
      soft = soft * soft / (4.0 * knee + 1e-4);
      float w = max(soft, l - threshold) / max(l, 1e-4);
      gl_FragColor = vec4(min(c * w, vec3(24.0)), 1.0);
    }`;
  // dual Kawase (Bjørge 2015): cheap, wide, stable bloom
  const DOWN = `
    uniform sampler2D tDiffuse; uniform vec2 texel; varying vec2 vUv;
    void main(){
      vec3 s = texture2D(tDiffuse, vUv).rgb * 4.0;
      s += texture2D(tDiffuse, vUv - texel).rgb;
      s += texture2D(tDiffuse, vUv + texel).rgb;
      s += texture2D(tDiffuse, vUv + vec2(texel.x, -texel.y)).rgb;
      s += texture2D(tDiffuse, vUv - vec2(texel.x, -texel.y)).rgb;
      gl_FragColor = vec4(s / 8.0, 1.0);
    }`;
  const UP = `
    uniform sampler2D tDiffuse; uniform vec2 texel; uniform float weight; varying vec2 vUv;
    void main(){
      vec2 h = texel * 0.5; vec3 s = vec3(0.0);
      s += texture2D(tDiffuse, vUv + vec2(-h.x * 2.0, 0.0)).rgb;
      s += texture2D(tDiffuse, vUv + vec2(-h.x, h.y)).rgb * 2.0;
      s += texture2D(tDiffuse, vUv + vec2(0.0, h.y * 2.0)).rgb;
      s += texture2D(tDiffuse, vUv + vec2(h.x, h.y)).rgb * 2.0;
      s += texture2D(tDiffuse, vUv + vec2(h.x * 2.0, 0.0)).rgb;
      s += texture2D(tDiffuse, vUv + vec2(h.x, -h.y)).rgb * 2.0;
      s += texture2D(tDiffuse, vUv + vec2(0.0, -h.y * 2.0)).rgb;
      s += texture2D(tDiffuse, vUv + vec2(-h.x, -h.y)).rgb * 2.0;
      gl_FragColor = vec4(s / 12.0 * weight, 1.0);
    }`;
  const FINAL = `
    uniform sampler2D tScene; uniform sampler2D tBloom; uniform sampler2D tShaft; uniform sampler2D tDepth;
    uniform vec2 res; uniform float pr; uniform float time;
    uniform float exposure; uniform float bloomK; uniform float sat; uniform float contrast;
    uniform vec3 gain; uniform vec3 lift; uniform float vignette;
    uniform vec2 sunUv; uniform float sunK; uniform vec3 sunCol;
    uniform float animated; uniform float cameraNear; uniform float cameraFar;
    uniform float inkK; uniform float halftoneK; uniform vec3 inkCol;
    varying vec2 vUv;

    vec3 pfxRRTFit(vec3 v){ vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }
    vec3 aces(vec3 c){
      const mat3 I = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
      const mat3 O = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
      c *= exposure / 0.6; c = I * c; c = pfxRRTFit(c); c = O * c; return clamp(c, 0.0, 1.0);
    }
    vec3 toSRGB(vec3 c){ return mix(c * 12.92, pow(c, vec3(0.41666)) * 1.055 - 0.055, step(0.0031308, c)); }
    float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    float invZ(vec2 uv){
      float d = texture2D(tDepth, uv).x;
      float z = (cameraNear * cameraFar) / (cameraFar - d * (cameraFar - cameraNear));
      return 1.0 / z;     // affine across any plane in screen space
    }

    void main(){
      vec2 uv = vUv;
      vec3 c;
      if (animated > 0.5) {
        // print misregistration: red and blue plates a hair off
        vec2 o = (uv - 0.5) * 2.2 * pr / res;
        c = vec3(texture2D(tScene, uv + o).r, texture2D(tScene, uv).g, texture2D(tScene, uv - o).b);
      } else c = texture2D(tScene, uv).rgb;

      c += texture2D(tBloom, uv).rgb * bloomK;
      // sun shafts: radial blur of the bright pass toward the sun
      if (sunK > 0.001) {
        // short streaks (55% of the way to the sun), interleaved-gradient
        // jitter per pixel so the 40 taps never band into visible slices
        vec2 d = (sunUv - uv) * 0.55 / 40.0;
        vec2 fc = gl_FragCoord.xy + 5.588238 * mod(time * 60.0, 64.0);
        float j = fract(52.9829189 * fract(dot(fc, vec2(0.06711056, 0.00583715))));
        vec2 p = uv + d * j; float decay = 1.0; vec3 acc = vec3(0.0);
        for (int i = 0; i < 40; i++) { acc += texture2D(tShaft, p).rgb * decay; p += d; decay *= 0.955; }
        c += acc / 22.0 * sunK * sunCol;
      }

      c = aces(c);
      // grade
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, sat);
      c = (c - 0.5) * contrast + 0.5;
      c = c * gain + lift * (1.0 - c);
      c = clamp(c, 0.0, 1.0);

      if (animated > 0.5) {
        // ink: Laplacian of inverse depth — zero on any flat surface, spikes
        // on silhouettes and creases
        vec2 px = pr * 1.25 / res;
        float wc = invZ(uv);
        float wl = invZ(uv - vec2(px.x, 0.0)), wr = invZ(uv + vec2(px.x, 0.0));
        float wd = invZ(uv - vec2(0.0, px.y)), wu = invZ(uv + vec2(0.0, px.y));
        float lap = (abs(wl + wr - 2.0 * wc) + abs(wu + wd - 2.0 * wc)) / max(wc, 1e-6);
        float sil = max(max(abs(wl - wc), abs(wr - wc)), max(abs(wu - wc), abs(wd - wc))) / max(wc, 1e-6);
        float edge = max(smoothstep(0.06, 0.16, lap), smoothstep(0.12, 0.3, sil));
        float zc = 1.0 / max(wc, 1e-6);
        edge *= 1.0 - smoothstep(300.0, 1600.0, zc);     // distant lines melt into the haze
        c = mix(c, inkCol, edge * inkK);
        // halftone dots in the shadows, on a 45° screen
        float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
        float dark = 1.0 - smoothstep(0.06, 0.42, lum);
        vec2 q = (uv * res) / (5.5 * pr);
        q = mat2(0.7071, -0.7071, 0.7071, 0.7071) * q;
        vec2 cell = fract(q) - 0.5;
        float dotR = sqrt(dark) * 0.55;
        float dotM = 1.0 - smoothstep(dotR - 0.08, dotR + 0.08, length(cell));
        c = mix(c, c * vec3(0.42, 0.40, 0.62), dotM * dark * halftoneK);
      }

      vec2 v = uv - 0.5;
      c *= 1.0 - vignette * dot(v, v) * 1.6;
      c = toSRGB(clamp(c, 0.0, 1.0));
      c += (hash(uv * res + fract(time)) - 0.5) / 255.0;   // dither away banding
      gl_FragColor = vec4(c, 1.0);
    }`;

  class PostFX {
    constructor(renderer, style) {
      this.r = renderer;
      this.style = style;           // 'realistic' | 'animated'
      const animated = style === 'animated';
      this.paint = style === 'paint';
      const gl2 = renderer.capabilities.isWebGL2;
      this.rt = new THREE.WebGLRenderTarget(4, 4, {
        type: THREE.HalfFloatType, depthBuffer: true,
        samples: (!animated && gl2) ? 4 : 0,
      });
      // An explicit float depth texture: a plain render target only gets a
      // 16-bit depth buffer, and the city stacks lawns, roads and lane paint
      // 2–6 cm apart — at 16 bits they z-fight into stripes. 32F also feeds
      // the animated style's ink outlines.
      this.rt.depthTexture = new THREE.DepthTexture(4, 4);
      this.rt.depthTexture.type = THREE.FloatType;
      this.levels = [];
      for (let i = 0; i < LEVELS; i++)
        this.levels.push(new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false }));
      const sm = (fs, uniforms, extra) => new THREE.ShaderMaterial(Object.assign({
        vertexShader: VS, fragmentShader: fs, uniforms, depthTest: false, depthWrite: false }, extra || {}));
      this.mBright = sm(BRIGHT, { tDiffuse: { value: null }, threshold: { value: 1.0 }, knee: { value: 0.5 } });
      this.mDown = sm(DOWN, { tDiffuse: { value: null }, texel: { value: new THREE.Vector2() } });
      this.mUp = sm(UP, { tDiffuse: { value: null }, texel: { value: new THREE.Vector2() }, weight: { value: 1 } },
        { blending: THREE.AdditiveBlending, transparent: true });
      this.uF = {
        tScene: { value: this.rt.texture }, tBloom: { value: this.levels[0].texture },
        tShaft: { value: this.levels[2].texture }, tDepth: { value: this.rt.depthTexture || null },
        res: { value: new THREE.Vector2(1, 1) }, pr: { value: 1 }, time: { value: 0 },
        exposure: { value: renderer.toneMappingExposure }, bloomK: { value: 0.55 },
        sat: { value: 1.06 }, contrast: { value: 1.05 },
        gain: { value: new THREE.Vector3(1, 1, 1) }, lift: { value: new THREE.Vector3() },
        vignette: { value: 0.32 },
        sunUv: { value: new THREE.Vector2(0.5, 0.5) }, sunK: { value: 0 }, sunCol: { value: new THREE.Color(1, 0.8, 0.6) },
        animated: { value: animated ? 1 : 0 }, cameraNear: { value: 0.3 }, cameraFar: { value: 14000 },
        inkK: { value: 0.92 }, halftoneK: { value: 0.75 }, inkCol: { value: new THREE.Color(0x0d0a1f) },
      };
      this.mFinal = sm(FINAL, this.uF);
      this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mBright);
      this.quad.frustumCulled = false;
      this.qScene = new THREE.Scene(); this.qScene.add(this.quad);
      this.qCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      this._v = new THREE.Vector3(); this._sun = new THREE.Vector3();
      this.w = 0; this.h = 0;
    }

    setSize(w, h) {
      const pr = this.r.getPixelRatio();
      const W = Math.max(4, Math.floor(w * pr)), H = Math.max(4, Math.floor(h * pr));
      if (W === this.w && H === this.h) return;
      this.w = W; this.h = H;
      this.rt.setSize(W, H);
      let lw = W, lh = H;
      for (const L of this.levels) { lw = Math.max(2, lw >> 1); lh = Math.max(2, lh >> 1); L.setSize(lw, lh); }
      this.uF.res.value.set(W, H); this.uF.pr.value = pr;
    }

    _pass(mat, target, clear = true) {
      this.quad.material = mat;
      this.r.setRenderTarget(target);
      const ac = this.r.autoClear;
      this.r.autoClear = clear;
      this.r.render(this.qScene, this.qCam);
      this.r.autoClear = ac;
    }

    // rig: LightingRig (sun direction + time of day drive shafts and grade)
    render(scene, camera, rig) {
      const r = this.r;
      const size = r.getSize(this._v);
      this.setSize(size.x, size.y);
      r.setRenderTarget(this.rt);
      r.render(scene, camera);

      // bloom chain
      const animated = this.style === 'animated';
      this.mBright.uniforms.tDiffuse.value = this.rt.texture;
      this.mBright.uniforms.threshold.value = this.paint ? 0.8 : animated ? 0.9 : 1.1;
      this.mBright.uniforms.knee.value = this.paint ? 0.6 : 0.5;
      this._pass(this.mBright, this.levels[0]);
      for (let i = 1; i < LEVELS; i++) {
        const src = this.levels[i - 1];
        this.mDown.uniforms.tDiffuse.value = src.texture;
        this.mDown.uniforms.texel.value.set(1 / src.width, 1 / src.height);
        this._pass(this.mDown, this.levels[i]);
      }
      for (let i = LEVELS - 2; i >= 0; i--) {
        const src = this.levels[i + 1];
        this.mUp.uniforms.tDiffuse.value = src.texture;
        this.mUp.uniforms.texel.value.set(1 / src.width, 1 / src.height);
        this.mUp.uniforms.weight.value = 0.85;
        this._pass(this.mUp, this.levels[i], false);
      }

      // final
      const u = this.uF;
      u.time.value = performance.now() / 1000;
      u.exposure.value = r.toneMappingExposure;
      u.cameraNear.value = camera.near; u.cameraFar.value = camera.far;
      const t = rig ? rig.t : 0, n = rig ? rig.n : 0;
      // time-of-day grade: crisp noon, warm golden hour, cool blue night
      if (this.paint) {
        // soft storybook grade: airy, saturated, low contrast, generous glow
        u.sat.value = 1.3; u.contrast.value = 1.04; u.bloomK.value = 0.5;
        u.vignette.value = 0.16;
      } else if (animated) {
        u.sat.value = 1.32 - 0.15 * n; u.contrast.value = 1.1; u.bloomK.value = 0.7;
        u.vignette.value = 0.22;
      } else {
        u.sat.value = 1.06 + 0.06 * t - 0.12 * n; u.contrast.value = 1.05 + 0.03 * t; u.bloomK.value = 0.32 + 0.3 * n;
        u.vignette.value = 0.32;
      }
      u.gain.value.set(1 + 0.04 * t * (1 - n), 1, 1 - 0.05 * t * (1 - n) + 0.04 * n);
      u.lift.value.set(0.0, 0.004 * n, 0.018 * n);
      if (this.paint) { u.gain.value.set(1.02, 1.0, 0.98); u.lift.value.set(0.0, 0.008, 0.025); }
      // sun shafts only when the sun is up and roughly ahead
      u.sunK.value = 0;
      if (rig && rig._sunDir && n < 0.6) {
        const d = rig._sunDir;
        const s = this._sun.copy(camera.position).addScaledVector(d, 1000).project(camera);
        const fwd = this._v.set(0, 0, -1).applyQuaternion(camera.quaternion);
        const facing = Math.max(0, fwd.dot(d));
        if (s.z < 1 && facing > 0.05) {
          u.sunUv.value.set(s.x * 0.5 + 0.5, s.y * 0.5 + 0.5);
          const edge = Math.max(Math.abs(s.x), Math.abs(s.y));
          u.sunK.value = Math.pow(facing, 2) * (1 - Math.min(1, Math.max(0, edge - 1) / 0.6)) *
                         (0.35 + 0.65 * t) * (1 - n) * (animated ? 0.8 : 1);
          u.sunCol.value.copy(rig.sun.color);
        }
      }
      this._pass(this.mFinal, null);
    }

    dispose() {
      this.rt.dispose(); for (const L of this.levels) L.dispose();
      for (const m of [this.mBright, this.mDown, this.mUp, this.mFinal]) m.dispose();
    }
  }
  GAME.PostFX = PostFX;
})();
