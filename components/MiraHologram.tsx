"use client";

/**
 * MIRA in person: a 3D figure inside the ring, drawn as a violet hologram.
 * Her mouth follows the sound of her voice, her face follows her state and her acting cues.
 * If the model cannot load, nothing is drawn and the particle core stays as it was.
 */

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { readOrbScreen } from "../lib/orbScreen";
import { getVoiceEnergy } from "../lib/voiceEnergy";
import { speechShape } from "../lib/voicePlayer";
import { currentMood, type Mood } from "../lib/expression";
import type { MiraState } from "./useConversation";

type Face = Record<string, number>;

const both = (name: string, v: number): Face => ({ [`${name}Left`]: v, [`${name}Right`]: v });

const MOOD: Record<Mood, Face> = {
  warm: { ...both("mouthSmile", 0.3), ...both("cheekSquint", 0.12) },
  joy: { ...both("mouthSmile", 0.72), ...both("cheekSquint", 0.5), ...both("eyeSquint", 0.3), browInnerUp: 0.15 },
  soft: { ...both("mouthSmile", 0.22), browInnerUp: 0.3, ...both("eyeSquint", 0.12) },
  sad: { ...both("mouthFrown", 0.22), browInnerUp: 0.6, ...both("eyeSquint", 0.1) },
  surprise: { ...both("eyeWide", 0.55), browInnerUp: 0.6, ...both("browOuterUp", 0.5), ...both("mouthSmile", 0.15) },
  think: { browInnerUp: 0.2, browOuterUpLeft: 0.45, ...both("mouthSmile", 0.1) },
  sly: { mouthSmileLeft: 0.6, mouthSmileRight: 0.25, browOuterUpRight: 0.45, ...both("eyeSquint", 0.25) },
};
const LISTENING: Face = { ...both("mouthSmile", 0.3), browInnerUp: 0.22, ...both("eyeWide", 0.12) };
const THINKING: Face = { ...MOOD.think };

type Part = "skin" | "eyes" | "hair" | "top" | "other";

/** Turns a lit surface into a hologram: violet light, bright edges, fine scan lines, a stage sparkle. */
function hologram(material: THREE.MeshStandardMaterial, part: Part, time: { value: number }, sway: { value: THREE.Vector2 }) {
  material.defines = { ...material.defines, [`PART_${part.toUpperCase()}`]: "" };
  material.customProgramCacheKey = () => `mira-${part}`;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = time;
    shader.uniforms.uSway = sway;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uTime;\nuniform vec2 uSway;\nvarying vec3 vAt;")
      .replace("#include <project_vertex>", `
        #ifdef PART_HAIR
          float loose = smoothstep(1.56, 1.30, transformed.y);
          transformed.x += loose * (uSway.x + sin(uTime * 1.1 + transformed.y * 9.0) * 0.0035);
          transformed.z += loose * (uSway.y + sin(uTime * 0.9 + transformed.x * 14.0) * 0.0025);
        #endif
        vAt = transformed;
        #include <project_vertex>`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>
        uniform float uTime;
        varying vec3 vAt;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }`)
      .replace("#include <map_fragment>", `#include <map_fragment>
        #ifdef PART_HAIR
          float tips = smoothstep(1.56, 1.36, vAt.y);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(2.6, 1.5, 4.2) + vec3(0.05, 0.01, 0.10), tips);
        #endif
        #ifdef PART_TOP
          diffuseColor.rgb = mix(vec3(0.16, 0.08, 0.30), diffuseColor.rgb, 0.12);
        #endif`)
      .replace("#include <opaque_fragment>", `#include <opaque_fragment>
        {
          vec3 c = gl_FragColor.rgb;
          float l = dot(c, vec3(0.3, 0.55, 0.15));
          float facing = clamp(abs(dot(normalize(vNormal), normalize(vViewPosition))), 0.0, 1.0);
          #ifdef PART_SKIN
            c = mix(c, l * vec3(1.10, 0.92, 1.16), 0.16);
          #endif
          #if defined(PART_HAIR) || defined(PART_TOP)
            c = mix(c, l * vec3(1.05, 0.78, 1.5), 0.35);
          #endif
          #ifdef PART_HAIR
            c *= mix(0.4, 1.0, smoothstep(0.1, 0.8, facing)); // keeps the stage lights from bleaching the outline
          #endif
          #ifdef PART_TOP
            vec2 cell = floor(vAt.xy * 420.0);
            float star = hash(cell);
            c += vec3(1.0, 0.82, 1.0) * step(0.90, star) * smoothstep(0.42, 0.15, length(fract(vAt.xy * 420.0) - 0.5)) * pow(max(0.0, sin(uTime * (1.2 + star * 2.0) + star * 90.0)), 8.0) * 0.9;
          #endif
          float edge = pow(1.0 - facing, 3.0);
          #ifdef PART_EYES
            // Two catchlights keep the eyes alive.
            vec3 n = normalize(vNormal);
            c = c * vec3(0.8, 1.1, 1.1) + vec3(1.0, 0.95, 1.0) * (smoothstep(0.984, 0.991, dot(n, normalize(vec3(-0.22, 0.26, 0.92)))) + 0.4 * smoothstep(0.994, 0.997, dot(n, normalize(vec3(0.20, -0.18, 0.95)))));
          #endif
          #ifndef PART_EYES
            c += vec3(0.60, 0.34, 1.0) * edge
            #ifdef PART_HAIR
              * 0.12;
            #else
              * 0.5;
            #endif
          #endif
          float lines = 0.97 + 0.03 * sin(gl_FragCoord.y * 1.6 - uTime * 3.0);
          float sweep = smoothstep(0.988, 1.0, sin(gl_FragCoord.y * 0.006 + uTime * 0.7));
          gl_FragColor.rgb = c * lines + vec3(0.5, 0.35, 0.9) * sweep * 0.08;
        }`);
  };
}

/** Her stage headset: a thin boom from the ear to the corner of the mouth. Sizes in metres, from the head bone. */
function headset(head: THREE.Object3D) {
  const at = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).sub(head.getWorldPosition(new THREE.Vector3()));
  const boom = new THREE.CatmullRomCurve3([at(0.071, 1.590, 0.030), at(0.069, 1.566, 0.052), at(0.055, 1.543, 0.092), at(0.034, 1.534, 0.119)]);
  const metal = new THREE.MeshStandardMaterial({ color: 0xf3e8ff, metalness: 0.5, roughness: 0.25 });
  const tip = new THREE.MeshStandardMaterial({ color: 0x2a1838, roughness: 0.6 });
  const lamp = new THREE.MeshStandardMaterial({ color: 0xf0abfc, emissive: 0xe879f9, emissiveIntensity: 1.6 });
  const mic = new THREE.Mesh(new THREE.CapsuleGeometry(0.0036, 0.007, 6, 14), tip);
  mic.position.copy(boom.getPoint(1));
  mic.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), boom.getTangent(1));
  const light = new THREE.Mesh(new THREE.SphereGeometry(0.0022, 12, 12), lamp);
  light.position.copy(boom.getPoint(0.12));
  head.add(new THREE.Mesh(new THREE.TubeGeometry(boom, 40, 0.0011, 8), metal), mic, light);
}

export default function MiraHologram({ state, onReady }: { state: MiraState; onReady: (ready: boolean) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const stateRef = useRef(state);
  useEffect(() => { stateRef.current = state; }, [state]);

  useEffect(() => {
    const box = host.current;
    if (!box) return;
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); } catch { return; }
    renderer.setPixelRatio(2); // the picture is small, so drawing it finely is cheap and keeps lashes and hair clean
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    box.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(20, 1, 0.1, 10);
    camera.position.set(0, 1.60, 1.24);
    camera.lookAt(0, 1.578, 0.05);
    const light = (colour: number, power: number, x: number, y: number, z: number) => {
      const l = new THREE.DirectionalLight(colour, power);
      l.position.set(x, y, z); l.target.position.set(0, 1.6, 0);
      scene.add(l, l.target);
    };
    scene.add(new THREE.HemisphereLight(0xe9d5ff, 0x3b1d6e, 1.1));
    light(0xfff1f7, 2.1, 0.7, 2.5, 2.2); // soft key, from above
    light(0xc4a5ff, 0.8, -1.4, 1.5, 1.6); // fill
    light(0xa855f7, 3.2, -1.2, 2.2, -1.4); // rims
    light(0xf0abfc, 2.6, 1.3, 1.9, -1.4);

    const time = { value: 0 }, sway = { value: new THREE.Vector2() };
    const slots = new Map<string, [number[], number][]>();
    const bones: Record<string, { bone: THREE.Object3D; rest: THREE.Quaternion }> = {};
    const face: Face = {};
    let model: THREE.Object3D | null = null, gone = false, raf = 0;

    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    loader.load("/mira/hologram.glb", (gltf) => {
      if (gone) return;
      model = gltf.scene;
      model.traverse((o) => {
        if (["Head", "Neck", "Chest", "LeftEye", "RightEye"].includes(o.name)) bones[o.name] = { bone: o, rest: o.quaternion.clone() };
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.frustumCulled = false;
        const m = mesh.material as THREE.MeshStandardMaterial;
        const part = (["skin", "eyes", "top"] as const).find((p) => m.name === p) ?? (m.name.startsWith("hair") ? "hair" : "other");
        // Lashes and brows are finer than a pixel: blend them instead of cutting them out.
        if (m.name === "lashes" || m.name === "brows") { m.transparent = true; m.alphaTest = 0.02; m.depthWrite = false; }
        if (part === "hair") m.alphaToCoverage = true;
        hologram(m, part, time, sway);
        for (const [name, i] of Object.entries(mesh.morphTargetDictionary ?? {})) {
          if (!slots.has(name)) slots.set(name, []);
          slots.get(name)!.push([mesh.morphTargetInfluences!, i]);
        }
      });
      scene.add(model);
      model.updateMatrixWorld(true);
      if (bones.Head) headset(bones.Head.bone);
      onReady(true);
      box.style.opacity = "1";
    }, undefined, (e) => console.warn("[mira] hologram not loaded:", e));

    // Follow the ring: the dial, the window and phones all change its place and size.
    let drawn = 0;
    const place = () => {
      const orb = readOrbScreen();
      if (!orb) return;
      const size = Math.round(orb.r * 2 - 4);
      box.style.transform = `translate(${orb.cx - size / 2}px, ${orb.cy - size / 2}px)`;
      if (size !== drawn) {
        drawn = size;
        box.style.width = box.style.height = `${size}px`;
        renderer.setSize(size, size);
      }
    };
    place();
    const placing = setInterval(place, 400);
    window.addEventListener("resize", place);

    const pointer = { x: 0, y: 0 };
    const onPointer = (e: PointerEvent) => {
      pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
      pointer.y = (e.clientY / window.innerHeight) * 2 - 1;
    };
    window.addEventListener("pointermove", onPointer);

    const euler = new THREE.Euler(), turn = new THREE.Quaternion();
    const pose = { x: 0, y: 0, z: 0, ex: 0, ey: 0 };
    const rotate = (name: string, x: number, y: number, z: number) => {
      const b = bones[name];
      if (b) b.bone.quaternion.copy(b.rest).multiply(turn.setFromEuler(euler.set(x, y, z)));
    };
    let blinkAt = 1.5, glanceAt = 0, gx = 0, gy = 0, nod = 0;
    let last = performance.now();

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!model) return;
      const t = (time.value += dt);
      const s = stateRef.current;

      const speaking = s === "speaking";
      const mood = speaking ? currentMood() : "warm";
      const goal: Face = { ...(s === "listening" ? LISTENING : s === "thinking" ? THINKING : MOOD[mood]) };

      // The mouth: how loud decides how far it opens, how bright the sound is decides its shape.
      let open = 0;
      if (speaking) {
        const heard = speechShape();
        open = heard ? heard.open : getVoiceEnergy("output") * 0.8;
        const bright = heard ? heard.bright : 0.5 + 0.5 * Math.sin(t * 6.3) * Math.sin(t * 2.7);
        goal.jawOpen = open * 0.22;
        goal.aa_02 = open * 0.5 * (1 - Math.abs(bright - 0.45));
        goal.ow_08 = open * 0.8 * Math.max(0, 0.5 - bright) * 2;
        goal.ey_eh_uh_04 = open * 0.6 * Math.max(0, bright - 0.45) * 2;
        for (const side of ["mouthSmileLeft", "mouthSmileRight"]) goal[side] = (goal[side] ?? 0) * (1 - open * 0.35);
      }

      if (t > blinkAt + 0.16) blinkAt = t + (Math.random() < 0.15 ? 0.12 : 2 + Math.random() * 3.5);
      const blink = t > blinkAt ? Math.sin(((t - blinkAt) / 0.16) * Math.PI) : 0;

      for (const name of slots.keys()) {
        if (name.startsWith("eyeBlink")) { face[name] = blink; }
        else {
          const from = face[name] ?? 0, to = goal[name] ?? 0;
          const mouth = /^jawOpen$|_\d\d$/.test(name);
          face[name] = from + (to - from) * (1 - Math.exp(-dt * (mouth ? 24 : 5)));
        }
        for (const [list, i] of slots.get(name)!) list[i] = face[name];
      }

      // Eyes meet the visitor, with small natural glances; the head follows more slowly.
      if (t > glanceAt) { glanceAt = t + 0.8 + Math.random() * 2.4; gx = (Math.random() - 0.5) * 0.09; gy = (Math.random() - 0.5) * 0.05; }
      const away = s === "thinking";
      nod += ((speaking ? open : 0) - nod) * (1 - Math.exp(-dt * 6));
      const aim = {
        x: pointer.y * 0.06 + (away ? -0.07 : 0) + Math.sin(t * 0.7) * 0.012 + nod * 0.05,
        y: pointer.x * 0.16 + (away ? 0.13 : 0) + Math.sin(t * 0.43) * 0.035,
        z: (s === "listening" ? 0.075 : 0) + Math.sin(t * 0.31) * 0.02 + (speaking ? Math.sin(t * 1.3) * 0.018 : 0),
        ex: pointer.y * 0.07 + (away ? -0.2 : gy), ey: pointer.x * 0.12 + (away ? 0.2 : gx),
      };
      const slow = 1 - Math.exp(-dt * 3), quick = 1 - Math.exp(-dt * 18);
      pose.x += (aim.x - pose.x) * slow; pose.y += (aim.y - pose.y) * slow; pose.z += (aim.z - pose.z) * slow;
      pose.ex += (aim.ex - pose.ex) * quick; pose.ey += (aim.ey - pose.ey) * quick;
      // Loose hair trails behind the head.
      sway.value.x += (-pose.y * 0.035 - pose.z * 0.06 - sway.value.x) * (1 - Math.exp(-dt * 2.2));
      sway.value.y += (-pose.x * 0.03 - sway.value.y) * (1 - Math.exp(-dt * 2.2));
      rotate("Neck", pose.x * 0.4, pose.y * 0.4, pose.z * 0.4);
      rotate("Head", pose.x * 0.6, pose.y * 0.6, pose.z * 0.6);
      rotate("Chest", Math.sin(t * 1.5) * 0.008, pose.y * 0.12, 0);
      rotate("LeftEye", pose.ex, pose.ey, 0);
      rotate("RightEye", pose.ex, pose.ey, 0);

      renderer.render(scene, camera);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      gone = true;
      onReady(false);
      cancelAnimationFrame(raf);
      clearInterval(placing);
      window.removeEventListener("resize", place);
      window.removeEventListener("pointermove", onPointer);
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        m.geometry.dispose();
        const mat = m.material as THREE.MeshStandardMaterial;
        mat.map?.dispose(); mat.normalMap?.dispose(); mat.dispose();
      });
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [onReady]);

  return <div ref={host} className="mira-hologram" data-state={state} aria-hidden="true"><i /><i /><i /></div>;
}
