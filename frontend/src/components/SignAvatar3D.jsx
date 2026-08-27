// src/components/SignAvatar3D.jsx

import { useEffect, useRef, useCallback, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import "./SignAvatar.css";
import { API_BASE } from "../config";

// ─── Layout (identical to SignAvatar.jsx) ─────────────────────────────────────
const N_POSE  = 33;
const N_LHAND = 21;
const N_RHAND = 21;
const POSE_START  = 0;
const LHAND_START = 99;
const RHAND_START = 162;

const POSE_CONNECTIONS = [
  [11,12],[11,13],[13,15],[12,14],[14,16],
  [11,23],[12,24],[23,24],
  [23,25],[25,27],[24,26],[26,28],
];

const HAND_CONNECTIONS = [
  [0,1],[1,2],[2,3],[3,4],         // thumb
  [0,5],[5,6],[6,7],[7,8],         // index
  [0,9],[9,10],[10,11],[11,12],    // middle
  [0,13],[13,14],[14,15],[15,16],  // ring
  [0,17],[17,18],[18,19],[19,20],  // pinky
  [5,9],[9,13],[13,17],            // palm arch
];

const D = {
  bg:        0x080b12,
  bodyColor: 0x7eb3f7,
  armColor:  0x9ac8ff,
  legColor:  0x3c5a82,
  headColor: 0x1a2a40,
  headEdge:  0x7eb3f7,
  lhColor:   0x4dd6c8,
  rhColor:   0xff8c42,
};

const SIGN_FPS      = 20;
const SIGN_INTERVAL = 1000 / SIGN_FPS;
const TRANS_FRAMES  = 14;
const IDLE_FRAMES   = 12;
const BACKEND       = API_BASE;

// ─── Math (identical to SignAvatar.jsx) ───────────────────────────────────────
function smoothstep(t) {
  t = Math.max(0, Math.min(1, t));
  return t * t * (3 - 2 * t);
}
function hermite(p1, p2, m1, m2, t) {
  const t2=t*t, t3=t2*t;
  return (2*t3-3*t2+1)*p1 + (t3-2*t2+t)*m1 + (-2*t3+3*t2)*p2 + (t3-t2)*m2;
}

// ─── Idle pose (unchanged from SignAvatar.jsx) ────────────────────────────────
function makeIdleRow(t) {
  const breathe = Math.sin(t * 0.85) * 0.008;
  const sway    = Math.sin(t * 0.40) * 0.003;
  const s = sway, b = breathe;

  const poseXY = [
    [0.500+s, 0.237-b], [0.513+s, 0.193], [0.524+s, 0.193], [0.536+s, 0.193],
    [0.476+s, 0.198], [0.462+s, 0.201], [0.450+s, 0.206], [0.552+s, 0.215],
    [0.435+s, 0.231], [0.522+s, 0.282], [0.477+s, 0.286],
    [0.649+s, 0.460-b], [0.360+s, 0.468-b],
    [0.755+s, 0.800], [0.235+s, 0.800],
    [0.640+s, 0.680], [0.360+s, 0.680],
    [0.608+s, 0.650], [0.388+s, 0.640],
    [0.590+s, 0.625], [0.400+s, 0.610],
    [0.598+s, 0.630], [0.393+s, 0.615],
    [0.592+s, 1.040], [0.391+s, 1.036],
    [0,0],[0,0],[0,0],[0,0],[0,0],[0,0],[0,0],[0,0],
  ];

  const row = new Float32Array(225);
  let off = POSE_START;
  for (let i = 0; i < N_POSE; i++) {
    const [x, y] = poseXY[i] ?? [0, 0];
    row[off++] = x; row[off++] = y; row[off++] = 0;
  }
  return row;
}

// ─── Missing landmark fill (unchanged) ────────────────────────────────────────
function fillMissing(frames) {
  if (!frames || frames.length === 0) return frames;
  const T = frames.length;
  const out = frames.map(f => new Float32Array(f));
  for (let j = 0; j < 225; j += 3) {
    let t = 0;
    while (t < T) {
      if (out[t][j] === 0 && out[t][j+1] === 0) {
        let runEnd = t + 1;
        while (runEnd < T && out[runEnd][j] === 0 && out[runEnd][j+1] === 0) runEnd++;
        const prevT = t-1, nextT = runEnd;
        const hasPrev = prevT >= 0, hasNext = nextT < T;
        for (let s = t; s < runEnd; s++) {
          if (hasPrev && hasNext) {
            const a = smoothstep((s-prevT)/(nextT-prevT));
            for (let k=0;k<3;k++)
              out[s][j+k] = out[prevT][j+k] + (out[nextT][j+k]-out[prevT][j+k])*a;
          } else if (hasPrev) {
            for (let k=0;k<3;k++) out[s][j+k] = out[prevT][j+k];
          } else if (hasNext) {
            for (let k=0;k<3;k++) out[s][j+k] = out[nextT][j+k];
          }
        }
        t = runEnd;
      } else t++;
    }
  }
  return out;
}

// ─── Transition builder (unchanged) ───────────────────────────────────────────
function buildTransition(from, to, nFrames=TRANS_FRAMES, prev=null, next=null) {
  const out = [];
  for (let i = 0; i < nFrames; i++) {
    const t = (i+1)/nFrames;
    const row = new Float32Array(225);
    for (let j = 0; j < 225; j += 3) {
      for (let k = 0; k < 3; k++) {
        const idx = j+k;
        const p1=from[idx], p2=to[idx];
        const fA = (from[j]===0 && from[j+1]===0);
        const tA = (to[j]===0   && to[j+1]===0);
        if      (fA && tA) row[idx]=0;
        else if (fA)       row[idx] = t>=0.5 ? p2 : 0;
        else if (tA)       row[idx] = t<0.5  ? p1 : 0;
        else {
          const m1 = prev ? 0.5*(p2-prev[idx]) : 0;
          const m2 = next ? 0.5*(next[idx]-p1)  : 0;
          row[idx] = hermite(p1, p2, m1, m2, t);
        }
      }
    }
    out.push(row);
  }
  return out;
}

const SCALE_XY = 1.7;   
const SCALE_Z  = 1.1;   
const CX = 0.5, CY = 0.55; 

function lmVec3(row, base, out) {
  const x = row[base], y = row[base+1], z = row[base+2];
  out.set(
    (x - CX) * SCALE_XY,
    -(y - CY) * SCALE_XY,
    -z * SCALE_Z
  );
  return out;
}
function isMissing(row, base) {
  return row[base] === 0 && row[base+1] === 0;
}

function makeJointSphere(color, radius, scene) {
  const geo = new THREE.SphereGeometry(1, 14, 14);
  const mat = new THREE.MeshStandardMaterial({
    color, roughness: 0.35, metalness: 0.15,
    emissive: color, emissiveIntensity: 0.12,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.scale.setScalar(radius);
  mesh.visible = false;
  scene.add(mesh);
  return mesh;
}

function makeBoneCylinder(color, radius, scene) {
  const geo = new THREE.CylinderGeometry(radius, radius, 1, 10, 1, false);
  const mat = new THREE.MeshStandardMaterial({
    color, roughness: 0.45, metalness: 0.1,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.visible = false;
  scene.add(mesh);
  return mesh;
}

const UP = new THREE.Vector3(0, 1, 0);
function orientBone(mesh, p1, p2, radius) {
  if (!mesh) return;
  const dir = new THREE.Vector3().subVectors(p2, p1);
  const len = dir.length();
  if (len < 1e-5) { mesh.visible = false; return; }
  mesh.visible = true;
  mesh.position.copy(p1).addScaledVector(dir, 0.5);
  mesh.scale.set(radius, len, radius);
  mesh.quaternion.setFromUnitVectors(UP, dir.normalize());
}

function buildRig(scene) {
  const rig = {
    poseJoints: {},   // index -> mesh
    poseBones:  [],   // { a, b, mesh }
    hands: { l: { joints: [], bones: [] }, r: { joints: [], bones: [] } },
    head: null,
  };

  const POSE_JOINT_IDX = [11,12,13,14,15,16,23,24,25,26,27,28];
  const POSE_JOINT_R   = { 11:0.052,12:0.052, 13:0.040,14:0.040, 15:0.046,16:0.046, 23:0.040,24:0.040, 25:0.03,26:0.03,27:0.03,28:0.03 };

  POSE_JOINT_IDX.forEach(i => {
    const color = i >= 25 ? D.legColor : D.bodyColor;
    rig.poseJoints[i] = makeJointSphere(color, POSE_JOINT_R[i] ?? 0.04, scene);
  });

  POSE_CONNECTIONS.forEach(([a,b]) => {
    const isLeg = a >= 23 && b >= 25;
    rig.poseBones.push({
      a, b,
      radius: isLeg ? 0.020 : 0.034,
      mesh: makeBoneCylinder(isLeg ? D.legColor : D.armColor, 1, scene),
    });
  });

  ["l","r"].forEach(side => {
    const color = side === "l" ? D.lhColor : D.rhColor;
    for (let i = 0; i < 21; i++) {
      const r = i === 0 ? 0.028 : (i % 4 === 0 ? 0.015 : 0.019);
      rig.hands[side].joints.push(makeJointSphere(color, r, scene));
    }
    HAND_CONNECTIONS.forEach(() => {
      rig.hands[side].bones.push(makeBoneCylinder(color, 1, scene));
    });
  });

  const headGeo = new THREE.SphereGeometry(1, 20, 20);
  const headMat = new THREE.MeshStandardMaterial({
    color: D.headColor, roughness: 0.55, metalness: 0.05,
    emissive: D.headEdge, emissiveIntensity: 0.06,
  });
  rig.head = new THREE.Mesh(headGeo, headMat);
  rig.head.visible = false;
  scene.add(rig.head);

  const eyeMat = new THREE.MeshStandardMaterial({
    color: 0xeef3fb, roughness: 0.3, metalness: 0.05,
    emissive: 0xeef3fb, emissiveIntensity: 0.15,
  });
  const pupilMat = new THREE.MeshStandardMaterial({
    color: 0x0a0d14, roughness: 0.4,
  });
  const browMat = new THREE.MeshStandardMaterial({
    color: 0x121826, roughness: 0.6,
  });
  const mouthMat = new THREE.MeshStandardMaterial({
    color: 0x3a1f22, roughness: 0.6, emissive: 0x4a1418, emissiveIntensity: 0.08,
  });

  const makeEye = () => {
    const g = new THREE.Group();
    const white = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 12), eyeMat);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 10), pupilMat);
    pupil.scale.setScalar(0.45);
    g.add(white, pupil);
    g.visible = false;
    scene.add(g);
    return { group: g, white, pupil };
  };

  rig.face = {
    leftEye:  makeEye(),
    rightEye: makeEye(),
    leftBrow:  makeBoneCylinder(0x121826, 1, scene),
    rightBrow: makeBoneCylinder(0x121826, 1, scene),
    mouth: new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mouthMat),
  };
  rig.face.leftBrow.material = browMat;
  rig.face.rightBrow.material = browMat;
  rig.face.mouth.visible = false;
  scene.add(rig.face.mouth);

  const tmp1 = new THREE.Vector3();
  const tmp2 = new THREE.Vector3();

  rig.update = (row) => {
    // Pose joints
    for (const i of POSE_JOINT_IDX) {
      const base = POSE_START + i*3;
      const mesh = rig.poseJoints[i];
      if (isMissing(row, base)) { mesh.visible = false; continue; }
      mesh.visible = true;
      lmVec3(row, base, mesh.position);
    }
    // Pose bones
    rig.poseBones.forEach(({ a, b, mesh, radius }) => {
      const ba = POSE_START + a*3, bb = POSE_START + b*3;
      if (isMissing(row, ba) || isMissing(row, bb)) { mesh.visible = false; return; }
      lmVec3(row, ba, tmp1);
      lmVec3(row, bb, tmp2);
      orientBone(mesh, tmp1, tmp2, radius);
    });

    ["l","r"].forEach(side => {
      const HAND_START = side === "l" ? LHAND_START : RHAND_START;
      const poseWristIdx = side === "l" ? 15 : 16;
      const { joints, bones } = rig.hands[side];

      for (let i = 0; i < 21; i++) {
        const base = HAND_START + i*3;
        const mesh = joints[i];
        if (isMissing(row, base)) { mesh.visible = false; continue; }
        mesh.visible = true;
        lmVec3(row, base, mesh.position);
      }

      const handWristBase = HAND_START; // landmark 0
      const poseWristBase = POSE_START + poseWristIdx*3;
      if (!isMissing(row, handWristBase) && !isMissing(row, poseWristBase)) {
        lmVec3(row, poseWristBase, tmp2); // target = arm wrist
        const dx = tmp2.x - joints[0].position.x;
        const dy = tmp2.y - joints[0].position.y;
        const dz = tmp2.z - joints[0].position.z;
        for (let i = 0; i < 21; i++) {
          if (joints[i].visible) {
            joints[i].position.x += dx;
            joints[i].position.y += dy;
            joints[i].position.z += dz;
          }
        }
      }

      HAND_CONNECTIONS.forEach(([a,b], idx) => {
        const mesh = bones[idx];
        const ja = joints[a], jb = joints[b];
        if (!ja.visible || !jb.visible) { mesh.visible = false; return; }
        orientBone(mesh, ja.position, jb.position, 0.014);
      });
    });
    const faceIdx = [0,1,2,3,4,5,6,7,8,9,10];
    let cx=0, cy=0, cz=0, n=0;
    const p = new THREE.Vector3();
    for (const i of faceIdx) {
      const base = POSE_START + i*3;
      if (isMissing(row, base)) continue;
      lmVec3(row, base, p);
      cx += p.x; cy += p.y; cz += p.z; n++;
    }
    if (n >= 3) {
      const lsh = POSE_START + 11*3, rsh = POSE_START + 12*3;
      let headR = 0.16;
      if (!isMissing(row, lsh) && !isMissing(row, rsh)) {
        lmVec3(row, lsh, tmp1); lmVec3(row, rsh, tmp2);
        headR = tmp1.distanceTo(tmp2) * 0.42;
      }
      rig.head.visible = true;
      rig.head.position.set(cx/n, cy/n, cz/n);
      rig.head.scale.setScalar(headR);


      const hx = cx/n, hy = cy/n, hz = cz/n;
      const f = rig.face;

      const eyeR = headR * 0.11;
      [[f.leftEye, -0.36], [f.rightEye, 0.36]].forEach(([eye, sx]) => {
        eye.group.visible = true;
        eye.group.position.set(hx + sx*headR, hy + 0.06*headR, hz + 0.90*headR);
        eye.group.scale.setScalar(eyeR);
        eye.pupil.position.set(0, 0, 0.65); // pupil sits toward camera on the eye's own scale
      });

      const browY = 0.28, browLen = 0.30*headR, browR = 0.020*headR;
      [[f.leftBrow, -0.36, 0.06], [f.rightBrow, 0.36, -0.06]].forEach(([brow, sx, tilt]) => {
        brow.visible = true;
        brow.position.set(hx + sx*headR, hy + browY*headR, hz + 0.92*headR);
        brow.scale.set(browR, browLen, browR);
        brow.quaternion.setFromEuler(new THREE.Euler(0, 0, Math.PI/2 + tilt));
      });

      f.mouth.visible = true;
      f.mouth.position.set(hx, hy - 0.42*headR, hz + 0.88*headR);
      f.mouth.scale.set(0.42*headR, 0.055*headR, 0.03*headR);
    } else {
      rig.head.visible = false;
      rig.face.leftEye.group.visible = false;
      rig.face.rightEye.group.visible = false;
      rig.face.leftBrow.visible = false;
      rig.face.rightBrow.visible = false;
      rig.face.mouth.visible = false;
    }
  };

  rig.dispose = () => {
    const all = [
      ...Object.values(rig.poseJoints),
      ...rig.poseBones.map(b => b.mesh),
      ...rig.hands.l.joints, ...rig.hands.l.bones,
      ...rig.hands.r.joints, ...rig.hands.r.bones,
      rig.head,
      rig.face.leftBrow, rig.face.rightBrow, rig.face.mouth,
    ];
    all.forEach(m => { m.geometry.dispose(); m.material.dispose(); scene.remove(m); });

    [rig.face.leftEye, rig.face.rightEye].forEach(eye => {
      eye.white.geometry.dispose();
      eye.pupil.geometry.dispose();
      scene.remove(eye.group);
    });
    eyeMat.dispose();
    pupilMat.dispose();
  };

  return rig;
}

// ─── SignAvatar3D component ────────────────────────────────────────────────
export function SignAvatar3D({ signQueue = [], wordQueue = [], onWordDone, onCaptionWordDone, active }) {
  const mountRef = useRef(null);
  const threeRef = useRef(null); // { renderer, scene, camera, controls, rig }
  const rafRef   = useRef(null);
  const roRef    = useRef(null);

  const internalQRef = useRef([]);
  const playRef      = useRef(null);
  const idleRef      = useRef(0);
  const lastFrameRef = useRef(null);
  const lastFrameTs  = useRef(0);

  const pushedSignIds = useRef(new Set());
  const pushedWordIds = useRef(new Set());
  const fetchingWords = useRef(new Set());

  const onWordDoneRef        = useRef(onWordDone);
  const onCaptionWordDoneRef = useRef(onCaptionWordDone);
  useEffect(() => { onWordDoneRef.current = onWordDone; },        [onWordDone]);
  useEffect(() => { onCaptionWordDoneRef.current = onCaptionWordDone; }, [onCaptionWordDone]);

  const [currentWord, setCurrentWord] = useState(null);
  const [queueLen,    setQueueLen]    = useState(0);
  const [isFetching,  setIsFetching]  = useState(false);
  const [speed,       setSpeed]       = useState(1.5);
  const speedRef = useRef(1.5);
  useEffect(() => { speedRef.current = speed; }, [speed]);


  const MAX_INTERNAL_QUEUE = 6;

  // ── Three.js scene setup (once) ────────────────────────────────────────────
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(D.bg);
    scene.fog = new THREE.Fog(D.bg, 4, 8);

    const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 50);
    camera.position.set(0, 0.05, 3.6);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    mount.appendChild(renderer.domElement);

    // ── Lighting — this is what actually makes the hand read as 3D ──────────
    const key = new THREE.DirectionalLight(0xfff2e0, 1.4);
    key.position.set(1.6, 2.2, 2.0);
    scene.add(key);

    const fill = new THREE.DirectionalLight(0x7eb3f7, 0.45);
    fill.position.set(-2.0, 0.4, 1.2);
    scene.add(fill);

    const rim = new THREE.PointLight(0xff8c42, 0.6, 8);
    rim.position.set(0, 1.0, -1.5);
    scene.add(rim);

    const ambient = new THREE.AmbientLight(0x304060, 0.55);
    scene.add(ambient);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.enablePan = false;
    controls.minDistance = 2.0;
    controls.maxDistance = 6.0;
    controls.minPolarAngle = Math.PI * 0.25;
    controls.maxPolarAngle = Math.PI * 0.72;
    controls.target.set(0, 0, 0);
    controls.update();

    const rig = buildRig(scene);

    threeRef.current = { renderer, scene, camera, controls, rig };

    const resize = () => {
      const w = mount.clientWidth, h = mount.clientHeight;
      if (w === 0 || h === 0) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const ro = new ResizeObserver(resize);
    ro.observe(mount);
    roRef.current = ro;
    resize();

    return () => {
      ro.disconnect();
      controls.dispose();
      rig.dispose();
      renderer.dispose();
      mount.removeChild(renderer.domElement);
      threeRef.current = null;
    };
  }, []);

  useEffect(() => {
    function loop(ts) {
      rafRef.current = requestAnimationFrame(loop);
      const t3 = threeRef.current;
      if (!t3) return;

      let row;

      if (playRef.current) {
        if (ts - lastFrameTs.current >= SIGN_INTERVAL / speedRef.current) {
          lastFrameTs.current = ts;
          const p = playRef.current;

          if (p.frameIdx < p.frames.length) {
            row = p.frames[p.frameIdx];
            p.frameIdx++;
          } else {
            const next = internalQRef.current[0];
            if (next) {
              internalQRef.current = internalQRef.current.slice(1);
              setQueueLen(internalQRef.current.length);
              const lastF  = p.frames[p.frames.length-1];
              const tF     = Math.max(4, Math.round(TRANS_FRAMES / speedRef.current));
              const trans  = buildTransition(lastF, next.frames[0], tF,
                p.frames[p.frames.length-2]??null, next.frames[1]??null);
              playRef.current = { frames:[...trans,...next.frames], frameIdx:0, word:next.word };
              setCurrentWord(next.word);
              onWordDoneRef.current?.();
              onCaptionWordDoneRef.current?.();
              row = next.frames[0];
            } else {
              const lastF = p.frames[p.frames.length-1];
              const idle  = makeIdleRow(idleRef.current);
              const iF    = Math.max(3, Math.round(IDLE_FRAMES / speedRef.current));
              const trans = buildTransition(lastF, idle, iF);
              playRef.current = { frames:trans, frameIdx:0, word:null, isIdleTrans:true };
              setCurrentWord(null);
              onWordDoneRef.current?.();
              onCaptionWordDoneRef.current?.();
              row = lastF;
            }
          }
        } else {
          row = playRef.current.frames[Math.max(0, playRef.current.frameIdx-1)];
        }

        if (playRef.current?.isIdleTrans &&
            playRef.current.frameIdx >= playRef.current.frames.length) {
          playRef.current = null;
        }
      } else {
        idleRef.current += 0.016;
        row = makeIdleRow(idleRef.current);
      }

      if (row) {
        lastFrameRef.current = row;
        t3.rig.update(row);
      }
      t3.controls.update();
      t3.renderer.render(t3.scene, t3.camera);
    }

    rafRef.current = requestAnimationFrame(loop);
    return () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); };
  }, []);

  // ── Push a signed entry (unchanged logic) ───────────────────────────────────
  const pushSign = useCallback(({ word, frames, id }) => {
    const typed = fillMissing(
      frames.map(f => f instanceof Float32Array ? f : new Float32Array(f))
    );
    if (typed.length === 0) return;

    if (!playRef.current) {
      const idleRow = lastFrameRef.current ?? makeIdleRow(idleRef.current);
      const iF      = Math.max(3, Math.round(IDLE_FRAMES / speedRef.current));
      const trans   = buildTransition(idleRow, typed[0], iF, null, typed[1]??null);
      playRef.current = { frames:[...trans,...typed], frameIdx:0, word };
      setCurrentWord(word);
    } else {
      const grown = [...internalQRef.current, { word, frames: typed, id }];
      internalQRef.current = grown.length > MAX_INTERNAL_QUEUE
        ? grown.slice(grown.length - MAX_INTERNAL_QUEUE)
        : grown;
      setQueueLen(internalQRef.current.length);
    }
  }, []);

  const fetchAndPush = useCallback(async (word, id) => {
    if (fetchingWords.current.has(word)) return;
    fetchingWords.current.add(word);
    setIsFetching(true);
    try {
      const res = await fetch(`${BACKEND}/keypoints/${encodeURIComponent(word)}`);
      if (!res.ok) return;
      const data = await res.json();
      if (data?.frames?.length > 0) pushSign({ word: data.word??word, frames:data.frames, id });
    } catch {
      // Network/parse failure — skip this word silently.
    }
    finally { fetchingWords.current.delete(word); setIsFetching(false); }
  }, [pushSign]);

  useEffect(() => {
    if (!signQueue?.length) return;
    for (const e of signQueue) {
      if (!pushedSignIds.current.has(e.id)) { pushedSignIds.current.add(e.id); pushSign(e); }
    }
  }, [signQueue, pushSign]);

  useEffect(() => {
    if (active) return;
    internalQRef.current = [];
    setQueueLen(0);
    playRef.current = null;
    setCurrentWord(null);
  }, [active]);

  useEffect(() => {
    if (!wordQueue?.length) return;
    for (const e of wordQueue) {
      if (!pushedWordIds.current.has(e.id)) { pushedWordIds.current.add(e.id); fetchAndPush(e.word, e.id); }
    }
  }, [wordQueue, fetchAndPush]);

  return (
    <div className="sign-avatar-wrap">
      <div className="sign-avatar-canvas-wrap" ref={mountRef} />

      <div className="sign-avatar-hud">
        {currentWord ? (
          <>
            <span className="sav-label">Signing</span>
            <span className="sav-word" key={currentWord}>{currentWord}</span>
            {queueLen > 0 && <span className="sav-queue">+{queueLen}</span>}
          </>
        ) : (
          <>
            <span className={`sav-listen-dot ${isFetching ? "sav-listen-dot--active" : ""}`} />
            <span className="sav-idle">Listening…</span>
          </>
        )}
      </div>

      <div className="sav-speed-control">
        <span className="sav-speed-icon">⚡</span>
        <input
          type="range"
          min="0.5"
          max="3"
          step="0.1"
          value={speed}
          onChange={(e) => {
            const v = parseFloat(e.target.value);
            setSpeed(v);
            speedRef.current = v;
          }}
          className="sav-speed-slider"
          title={`Signing speed: ${speed.toFixed(1)}×`}
        />
        <span className="sav-speed-label">{speed.toFixed(1)}×</span>
      </div>

      <div className="sign-avatar-legend">
        <span className="sav-dot" style={{ background: "#7eb3f7" }} />Body
        <span className="sav-dot" style={{ background: "#4dd6c8" }} />L-Hand
        <span className="sav-dot" style={{ background: "#ff8c42" }} />R-Hand
      </div>
    </div>
  );
}