import {
  AmbientLight,
  CylinderGeometry,
  DirectionalLight,
  Group,
  Mesh,
  MeshStandardMaterial,
  OrthographicCamera,
  Scene,
  SphereGeometry,
  Vector3,
  WebGLRenderer,
} from "three";
import {
  atStep,
  bones,
  degrees,
  type Body,
  type Joint,
  type Target,
  type V,
} from "./body";

export type View = {
  yaw: number;
  pitch: number;
  zoom: number;
  mirror: boolean;
  highlight?: Joint[];
  armTimes?: { l: number; r: number };
};
const vec = (v: V) => new Vector3(...v);
const vertical = new Vector3(0, 1, 0),
  forward = new Vector3(0, 0, 1);
const limb = (joint: Joint) =>
  joint === "hip" ? 5.2 : joint === "head" ? 3 : joint.endsWith("w") ? 3.1 : 4;

function frame(target: Target) {
  // Keep the camera fixed during the whole movement. A cropped portrait
  // with raised hands has a much shorter end pose than its starting pose.
  const points = Array.from({ length: 13 }, (_, i) =>
    Object.values(atStep(target, i / 4).body),
  ).flat();
  const top = Math.max(...points.map((p) => p[1])) + 12;
  const low = Math.min(...points.map((p) => p[1])) - 6;
  const radius = Math.max(...points.map((p) => Math.hypot(p[0], p[2]))) + 6;
  return {
    middle: (top + low) / 2,
    height: top - low,
    width: Math.max(84, radius * 2),
  };
}

export function makeRenderer(
  canvas: HTMLCanvasElement,
  target: Target,
  heightCm?: number,
) {
  const bounds = heightCm
    ? { middle: 0, height: heightCm, width: 0 }
    : frame(target);
  const config = {
    alpha: true,
    antialias: true,
    powerPreference: "low-power" as const,
  };
  const gl = canvas.getContext(
    "webgl2",
    config,
  ) as WebGL2RenderingContext | null;
  if (!gl) {
    if (heightCm) throw Error("使用对位线");
    return projected(canvas, target, bounds);
  }
  const renderer = new WebGLRenderer({ canvas, context: gl, ...config });
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 1000);
  camera.position.z = 400;
  const scene = new Scene(),
    orbit = new Group(),
    actor = new Group();
  scene.add(orbit);
  orbit.add(actor);
  actor.position.y = -bounds.middle;
  const lamp = new DirectionalLight(0xfff6e9, 2.7),
    rim = new DirectionalLight(0xe4ecff, 2.6);
  lamp.position.set(-2, 4, 3);
  rim.position.set(2, 3, -2);
  scene.add(lamp, rim, new AmbientLight(0xffffff, 1.35));
  const sphere = new SphereGeometry(1, 24, 16);
  const rod = new CylinderGeometry(0.91, 1, 1, 16);
  const graphite = new MeshStandardMaterial({
    color: 0x414550,
    roughness: 0.58,
  });
  const white = new MeshStandardMaterial({ color: 0xfff7e8, roughness: 0.65 });
  const hot = new MeshStandardMaterial({ color: 0xff812d, roughness: 0.5 });
  const limbs = new Map<Joint, Mesh>();
  const joints = new Map<Joint, Mesh>();
  const create = (
    geometry: typeof sphere | typeof rod,
    parent: Group | Mesh = actor,
  ) => {
    const mesh = new Mesh(geometry, graphite);
    parent.add(mesh);
    return mesh;
  };
  for (const [from, to] of bones) {
    if (!target.body[from] || !target.body[to]) continue;
    limbs.set(to, create(rod));
    joints.set(to, create(sphere));
  }
  joints.set("neck", create(sphere));
  const eyes: Mesh[] = [];
  const head = joints.get("head");
  if (head && target.facing) {
    for (const s of [-1, 1]) {
      const eye = create(sphere, head);
      eye.scale.set(0.09, 0.13, 0.07);
      eye.position.set(s * 0.33, 0.08, 0.932);
      eyes.push(eye);
    }
  }
  let width = 0,
    height = 0;
  function draw(t: number, view: View, night: boolean) {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    if (width !== w || height !== h) {
      width = w;
      height = h;
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      renderer.setSize(w, h, false);
    }
    const { body, facing } = heightCm
      ? target
      : atStep(target, t, view.armTimes);
    const base = night ? white : graphite;
    const extent = heightCm
      ? heightCm / 2
      : (Math.max(bounds.height, (bounds.width * h) / w) * 0.56) / view.zoom;
    camera.top = extent;
    camera.bottom = -extent;
    camera.left = (-extent * w) / h;
    camera.right = -camera.left;
    camera.updateProjectionMatrix();
    orbit.rotation.set(view.pitch * degrees, -view.yaw * degrees, 0, "XYZ");
    actor.scale.x = view.mirror ? -1 : 1;
    for (const [from, to, , , step] of bones) {
      const link = limbs.get(to);
      if (!link) continue;
      const a = body[from],
        b = body[to];
      link.visible = !!a && !!b;
      if (!a || !b) continue;
      const v = vec(b).sub(vec(a));
      link.position.copy(vec(a).addScaledVector(v, 0.5));
      const thickness = limb(to) * (heightCm ? 0.72 : 1);
      link.scale.set(thickness, v.length(), thickness);
      link.quaternion.setFromUnitVectors(vertical, v.normalize());
      link.material = view.highlight?.includes(to) ? hot : base;
      const ball = joints.get(to)!;
      ball.material = (
        view.highlight
          ? view.highlight.includes(to)
          : heightCm
            ? to.endsWith("w")
            : step === Math.min(2, Math.floor(t)) && to !== "head"
      )
        ? hot
        : base;
    }
    for (const [id, mesh] of joints) {
      const point = body[id];
      mesh.visible = !!point;
      if (!point) continue;
      mesh.position.set(...point);
      if (id === "neck") mesh.material = base;
      if (id === "head") {
        mesh.scale.set(9.1, 11.7, 9.2);
        if (facing) mesh.quaternion.setFromUnitVectors(forward, vec(facing));
      } else if (id === "la" || id === "ra") {
        mesh.scale.set(4.4, 3.8, 10);
        mesh.position.z += 4.4;
      } else
        mesh.scale.setScalar(
          (limb(id) + 1) * (heightCm && !id.endsWith("w") ? 0.8 : 1),
        );
    }
    eyes.forEach((eye) => (eye.material = night ? graphite : white));
    renderer.render(scene, camera);
  }
  return {
    draw,
    dispose() {
      for (const resource of [rod, sphere, graphite, white, hot])
        resource.dispose();
      renderer.dispose();
    },
  };
}

// Devices without WebGL2 still get the same rotatable joint positions.
function projected(
  canvas: HTMLCanvasElement,
  target: Target,
  bounds: ReturnType<typeof frame>,
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw Error("无法打开动作演示");
  return {
    dispose() {},
    draw(t: number, view: View, night: boolean) {
      const w = canvas.clientWidth * 2,
        h = canvas.clientHeight * 2;
      if (!w || !h) return;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const s =
        Math.min(w / bounds.width, h / bounds.height) * 0.89 * view.zoom;
      const { body } = atStep(target, t, view.armTimes),
        map: Body = {};
      for (const [id, p] of Object.entries(body)) {
        const v = vec(p);
        v.y -= bounds.middle;
        if (view.mirror) v.x *= -1;
        v.applyAxisAngle(vertical, -view.yaw * degrees).applyAxisAngle(
          new Vector3(1, 0, 0),
          view.pitch * degrees,
        );
        map[id as Joint] = [w / 2 + v.x * s, h / 2 - v.y * s, v.z];
      }
      ctx.clearRect(0, 0, w, h);
      ctx.lineCap = "round";
      const base = night ? "#faf3ec" : "#383c4a";
      for (const [from, to, , , step] of bones) {
        const a = map[from],
          b = map[to];
        if (!a || !b) continue;
        ctx.strokeStyle = view.highlight?.includes(to) ? "#fe8734" : base;
        ctx.lineWidth = s * limb(to) * 2;
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
        ctx.stroke();
        ctx.beginPath();
        ctx.fillStyle =
          !view.highlight &&
          step === Math.min(2, Math.floor(t)) &&
          to !== "head"
            ? "#fe8734"
            : ctx.strokeStyle;
        ctx.arc(b[0], b[1], (to === "head" ? 10 : 4.5) * s, 0, Math.PI * 2);
        ctx.fill();
      }
    },
  };
}
