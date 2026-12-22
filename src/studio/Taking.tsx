import { useState, useRef, useEffect, useMemo } from "react";
import {
  Aperture,
  Camera,
  SwitchCamera,
  Images,
  ChevronLeft,
  ChevronRight,
  Download,
  Heart,
  Grid3x3,
  X,
  CircleHelp,
  Sun,
  Scan,
  Check,
  CameraOff,
  Aperture as Iris,
  RefreshCw,
  PanelTop,
} from "lucide-react";
import { preparePortrait } from "../portraitClient";
import {
  looks,
  recipes,
  priority,
  brightness,
  observation,
  measure,
  renderPhoto,
  steps,
  trace,
  loadPhoto,
  paint,
  dimensions,
  subjects,
  neutral,
  prefersLarge,
  type Profile,
  type Look,
  type Light,
  type Subject,
} from "./vision";
import { WebPhotos, AiPhoto, type Reference } from "./References";
import { Buddy } from "./buddy";
export type Entry = "quick" | "creative" | "sample" | "file" | "web" | "guide";
type Scene = { img: HTMLImageElement; light: Light; demo: boolean };
type RefImage = Reference & { outline: string };
const sample = "./portrait-example/window-scene.webp";
const tubes = ["本地构图", "网络实拍", "AI 生成"] as const;
type Tube = (typeof tubes)[number];
const isCreative = (how: Entry) => how !== "quick";
function previews(
  source: HTMLImageElement | HTMLVideoElement,
  light: Light,
  size: number,
) {
  return Object.fromEntries(
    looks.map((k) => [
      k,
      renderPhoto(source, k, light, brightness(light), size),
    ]),
  ) as Record<Look, string>;
}
type Props = {
  how: Entry;
  profile: Profile;
  tone: "iris" | "rose" | "aqua";
  update: (p: Profile) => void;
  exit: () => void;
  reference?: Reference;
};
export function Taking({ how, profile, tone, update, exit, reference }: Props) {
  const [creative, setCreative] = useState(isCreative(how));
  const [scene, setScene] = useState<Scene | null>(null);
  const [kind, setKind] = useState<Subject>(
    how === "sample" ? "人像" : profile.subject,
  );
  const [look, setLook] = useState<Look>(
    creative ? priority(profile)[0] : "natural",
  );
  const [view, setView] = useState<Tube>(
    how === "web" ? "网络实拍" : "本地构图",
  );
  const [detail, expand] = useState(false);
  const [large, resize] = useState(prefersLarge(profile));
  const [refImage, showReference] = useState<RefImage | null>(null);
  const [overlay, setOverlay] = useState<"轮廓" | "叠图" | "关闭">("轮廓");
  const [grid, showGrid] = useState(true);
  const [light, setLight] = useState<Light>(neutral);
  const [thumbnails, setThumbnails] = useState<Record<Look, string> | null>(
    null,
  );
  const [ev, offset] = useState<number | null>(null);
  const [msg, note] = useState("");
  const [status, report] = useState<"empty" | "starting" | "live" | "still">(
    "empty",
  );
  const [ratio, setRatio] = useState(0.75);
  const [photo, finish] = useState("");
  const [step, advance] = useState(0);
  const [busy, setBusy] = useState(false);
  const [previewHold, hold] = useState(false);
  const [comparison, compare] = useState(false);
  const [original, keepOriginal] = useState("");
  const media = useRef<HTMLVideoElement>(null),
    output = useRef<HTMLCanvasElement>(null);
  const file = useRef<HTMLInputElement>(null),
    template = useRef<HTMLInputElement>(null);
  const stream = useRef<MediaStream | null>(null),
    sequence = useRef(0),
    loadSeq = useRef(0);
  const facing = useRef<"user" | "environment">("environment");
  const order = useMemo(() => priority(profile), [profile]);
  const measuring = status === "live" ? light : scene?.light || neutral;
  const gain = ev ?? brightness(measuring);
  const cropMeter = scene?.light || neutral;
  const guide = refImage?.plan ?? steps(kind, look, measuring);
  const guideLines =
    refImage?.src.includes("window-portrait.webp") ||
    refImage?.source.includes("教学样片")
      ? [
          "手机与眼睛同高，向右挪一步，让木条离开头顶。",
          "肩膀朝窗，杯子捧到胸前，回头看镜头，轻轻笑一下。",
          "取半身，眼睛靠近上方三分线，留一点窗框。",
          "用 1× 主摄，向前靠近，点眼睛对焦。",
        ]
      : [
          guide.camera,
          guide.pose,
          guide.stop,
          typeof guide.settings === "string"
            ? guide.settings
            : guide.settings.map((t) => t.label + " " + t.value).join(" · "),
        ];
  function stop() {
    setThumbnails(null);
    sequence.current++;
    stream.current?.getTracks().forEach((t) => t.stop());
    if (media.current) media.current.srcObject = null;
    stream.current = null;
  }
  function cancelLoad() {
    loadSeq.current++;
    setBusy(false);
  }
  function getBlank() {
    stop();
    cancelLoad();
    report("empty");
    setScene(null);
    offset(null);
    showReference(null);
    note("");
    finish("");
    hold(false);
    advance(0);
    setView("本地构图");
  }
  async function camera() {
    stop();
    note("");
    report("starting");
    const id = sequence.current;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw Error();
      const tracks = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: facing.current },
          width: { ideal: 1920 },
          height: { ideal: 1440 },
        },
      });
      if (id !== sequence.current || !media.current) {
        tracks.getTracks().forEach((t) => t.stop());
        return;
      }
      stream.current = tracks;
      media.current.srcObject = tracks;
      tracks.getVideoTracks()[0]?.addEventListener("ended", () => {
        if (id === sequence.current) {
          stop();
          report(scene ? "still" : "empty");
          note("相机已断开。可以重新打开或用照片继续。");
        }
      });
      await media.current.play();
      if (id === sequence.current) {
        setLight(measure(media.current));
        report("live");
      }
    } catch (err) {
      if (id !== sequence.current) return;
      stop();
      report(scene ? "still" : "empty");
      note(
        err instanceof Error && err.name === "NotAllowedError"
          ? "没有相机权限，可以在浏览器设置中允许，或使用本机照片。"
          : "相机暂不可用，可以用照片或样片继续。",
      );
    }
  }
  async function useTemplate(r: Reference) {
    const id = ++loadSeq.current;
    setBusy(true);
    note("");
    try {
      const img = await loadPhoto(r.src);
      if (id !== loadSeq.current) return;
      showReference({ ...r, outline: trace(img) });
      setOverlay("轮廓");
      advance(0);
      setCreative(true);
      setView("本地构图");
      if (!scene && status !== "live") {
        report("empty");
        note("轮廓已准备好，请打开相机或选择现场照。");
      }
    } catch {
      if (id === loadSeq.current)
        note("这张图无法读取轮廓，请更换图片或从本机导入。");
    } finally {
      if (id === loadSeq.current) setBusy(false);
    }
  }
  async function photoIn(src: string, demo = false) {
    stop();
    const id = ++loadSeq.current;
    setBusy(true);
    note("");
    try {
      const img = await loadPhoto(src);
      if (id !== loadSeq.current) return;
      hold(false);
      const m = measure(img);
      setLight(m);
      setScene({ img, light: m, demo });
      offset(null);
      report("still");
      setView("本地构图");
      if (demo) setKind("人像");
    } catch (err) {
      if (id === loadSeq.current) {
        report(scene ? "still" : "empty");
        note((err as Error).message);
      }
    } finally {
      if (id === loadSeq.current) setBusy(false);
    }
  }
  async function pick(input: HTMLInputElement, ref = false) {
    const f = input.files?.[0];
    if (!f) return;
    input.value = "";
    const id = ++loadSeq.current;
    setBusy(true);
    try {
      const src = await preparePortrait(f);
      if (id !== loadSeq.current) return;
      if (ref)
        await useTemplate({ src, source: "本机参考", name: "自选参考图" });
      else await photoIn(src);
    } catch (err) {
      if (id === loadSeq.current) {
        setBusy(false);
        note((err as Error).message);
      }
    }
  }
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [scene, refImage, photo, status]);
  useEffect(() => {
    if (how === "file" && navigator.userActivation?.isActive) file.current?.click();
    else if (how === "sample") void photoIn(sample, true);
    else if (reference) void useTemplate(reference);
    else if (how === "creative" || how === "quick") void camera();
    else if (how === "guide")
      void useTemplate({
        src: "./portrait-example/window-portrait.webp",
        source: "教学样片",
        name: "捧杯人像",
      });
    return () => {
      stop();
      loadSeq.current++;
    };
  }, []);
  useEffect(() => {
    function pause() {
      if (document.hidden && stream.current) {
        stop();
        report(scene ? "still" : "empty");
        note("已暂停相机。回来后可重新打开。");
      }
    }
    document.addEventListener("visibilitychange", pause);
    return () => document.removeEventListener("visibilitychange", pause);
  }, [scene]);
  useEffect(() => {
    if (status !== "live" || photo) return;
    let measured = light;
    let running = true,
      last = -1000,
      meterTime = -1000,
      frame = 0;
    function draw(time: number) {
      if (!running) return;
      frame = requestAnimationFrame(draw);
      const v = media.current,
        c = output.current;
      if (!v || !c || v.readyState < 2 || !v.videoWidth || time - last < 65)
        return;
      last = time;
      const [w, h] = dimensions(v),
        scale = Math.min(1, 840 / Math.max(w, h));
      const width = Math.round(w * scale),
        height = Math.round(h * scale);
      if (c.width !== width || c.height !== height) {
        c.width = width;
        c.height = height;
        setRatio(w / h);
      }
      const ctx = c.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;
      if (time - meterTime > 660) {
        meterTime = time;
        measured = measure(v);
        setLight(measured);
        if (!refImage) setThumbnails(previews(v, measured, 160));
      }
      paint(ctx, v, look, scene ? cropMeter : measured, gain);
    }
    frame = requestAnimationFrame(draw);
    return () => {
      running = false;
      cancelAnimationFrame(frame);
    };
  }, [status, photo, look, cropMeter, gain, refImage, scene]);
  const stillPreviews = useMemo(
    () => (scene ? previews(scene.img, scene.light, 560) : null),
    [scene],
  );
  const variants = status === "live" ? thumbnails : stillPreviews;
  const still = useMemo(
    () =>
      scene && status === "still"
        ? renderPhoto(scene.img, look, scene.light, gain, 1240)
        : "",
    [scene, status, look, gain],
  );
  function remember() {
    if (profile.remember)
      update({
        ...profile,
        subject: kind,
        history: [...profile.history.slice(-14), look],
      });
  }
  function toggleLike() {
    update({
      ...profile,
      likes: profile.likes.includes(look)
        ? profile.likes.filter((i) => i !== look)
        : [...profile.likes, look],
    });
  }
  async function shoot() {
    try {
      const src = status === "live" ? media.current : scene?.img;
      if (!src) return;
      if (creative && !scene && !refImage) {
        void photoIn(renderPhoto(src, "natural", neutral, 0));
        return;
      }
      const saved = renderPhoto(src, look, scene ? cropMeter : light, gain);
      const raw =
        status === "live"
          ? renderPhoto(src, "natural", neutral, 0)
          : scene!.img.src;
      const id = sequence.current;
      if (!scene) {
        const img = await loadPhoto(raw);
        if (id !== sequence.current) return;
        setScene({ img, light: measure(img), demo: false });
      }
      keepOriginal(raw);
      remember();
      stop();
      report("still");
      finish(saved);
      note("");
      compare(false);
    } catch (err) {
      note((err as Error).message);
    }
  }
  const heart = (
    <button
      className={"icon " + (profile.likes.includes(look) ? "liked" : "")}
      aria-label="喜欢这个风格"
      aria-pressed={profile.likes.includes(look)}
      onClick={toggleLike}
    >
      <Heart
        size={19}
        fill={profile.likes.includes(look) ? "currentColor" : "none"}
      />
    </button>
  );
  const haveShot = Boolean(scene || status === "live");
  const title = photo
    ? "成片回看"
    : refImage
      ? "轮廓带拍"
      : creative
        ? "创意拍摄"
        : "快速拍照";
  const footer = (
    <>
      {" "}
      <input
        ref={file}
        type="file"
        hidden
        accept="image/*"
        onChange={(e) => pick(e.currentTarget)}
      />
      <input
        ref={template}
        type="file"
        hidden
        accept="image/*"
        onChange={(e) => pick(e.currentTarget, true)}
      />
      <video ref={media} playsInline muted hidden />
    </>
  );
  function back() {
    note("");
    if (photo) {
      finish("");
      return;
    }
    if (refImage && scene) {
      stop();
      report("still");
      showReference(null);
      setView("本地构图");
      advance(0);
      return;
    }
    if (scene) {
      getBlank();
      return;
    }
    if (view === "网络实拍" && how !== "web") {
      setView("本地构图");
      return;
    }
    exit();
  }
  const upload = (
    <button className="soft" onClick={() => file.current?.click()}>
      <Images size={17} />
      选现场照
    </button>
  );
  const demo = (
    <button
      className="link"
      disabled={busy}
      onClick={() => photoIn(sample, true)}
    >
      体验窗边人像样片 <ChevronRight size={16} />
    </button>
  );
  const start = (
    <button
      className="primary"
      disabled={busy || status === "starting"}
      onClick={camera}
    >
      <Camera size={18} />
      {status === "starting" ? "正在连接相机…" : "打开相机"}
    </button>
  );
  const pickWeb = <WebPhotos subject={kind} useRefImage={useTemplate} />;
  const pickRef = (
    <button className="link" onClick={() => template.current?.click()}>
      <Images size={16} />
      导入参考图
    </button>
  );
  const advice = guideLines[step];
  const mode = creative && !refImage && !scene;
  const aspect =
    status === "live"
      ? ratio
      : scene
        ? scene.img.naturalWidth / scene.img.naturalHeight
        : 0.75;
  return (
    <div className="capture">
      {footer}
      <div className="row between bar">
        <button className="icon" onClick={back} aria-label="返回上一步">
          <ChevronLeft />
        </button>
        <strong>{title}</strong>
        <button className="icon" onClick={exit} aria-label="回首页">
          <X />
        </button>
      </div>
      {msg && (
        <p className="note" role="status">
          {msg}
        </p>
      )}
      {busy && <small role="status">正在准备照片…</small>}
      {photo ? (
        <div className="studioGrid">
          <div className="viewfinder">
            <img
              src={comparison ? original : photo}
              alt={comparison ? "原图" : "本次成片"}
            />
            <span className="tag">
              {comparison ? "原图" : recipes[look].name}
            </span>
          </div>
          <section className="stack">
            <h2>{scene?.demo ? "样片练习完成" : "这一张，留住了。"}</h2>
            <p>{observation(measuring)}</p>
            <button
              className="soft"
              aria-pressed={comparison}
              onClick={() => compare(!comparison)}
            >
              {comparison ? "看成片" : "对比原图"}
            </button>
            <a
              className="primary"
              href={photo}
              download={"FRAME-" + Date.now() + ".jpg"}
            >
              <Download size={18} />
              保存 JPEG
            </a>
            <button
              className="soft"
              onClick={() => {
                finish("");
                camera();
              }}
            >
              <RefreshCw size={16} />
              再拍一张
            </button>
            <button className="link" onClick={exit}>
              回到首页
            </button>
            <small>文件仅包含照片，不含取景辅助线。退出前请先保存。</small>
          </section>
        </div>
      ) : !haveShot ? (
        <div className="stack startPane">
          {view === "网络实拍" && !refImage ? (
            <>
              <h2>从一张实拍开始</h2>
              {pickWeb}
              {pickRef}
              <button className="soft" onClick={() => setView("本地构图")}>
                改用自己的现场照
              </button>
            </>
          ) : (
            <>
              <div className="startPicture">
                {refImage ? (
                  <img
                    src={refImage.src}
                    referrerPolicy="no-referrer"
                    alt={refImage.name}
                  />
                ) : status === "starting" ? (
                  <Iris size={65} />
                ) : (
                  <Buddy tone={tone} mood="wink" />
                )}
              </div>
              <h2>
                {refImage
                  ? "跟着这张构图拍"
                  : creative
                    ? "先看看眼前的场景"
                    : "准备好就拍吧"}
              </h2>
              <p>
                {refImage
                  ? "开始取景后可切换轮廓与半透明叠图。"
                  : creative
                    ? "拍一张或选张照片，试试四种拍法。"
                    : "实时看构图、调整色调，然后按下快门。"}
              </p>
              <div className="row actions">
                {start}
                {upload}
              </div>
              {demo}
              {refImage && pickRef}
              <small>
                默认本机处理。选择 AI 生成并同意上传后才会发送现场照。
              </small>
            </>
          )}
        </div>
      ) : (
        <div
          className={
            "studioGrid " + (status === "live" ? "live" : "photoPreview")
          }
        >
          <div className="liveCol stack">
            <div className="viewfinder">
              <div
                className="pixels"
                style={{
                  aspectRatio: String(aspect),
                  width: "min(100%,calc(var(--screenHeight) * " + aspect + "))",
                }}
              >
                {status === "live" ? (
                  <canvas ref={output} aria-label="本机相机实时取景" />
                ) : (
                  <img
                    src={previewHold && scene ? scene.img.src : still}
                    alt="实时构图预览"
                  />
                )}
                {grid && !previewHold && <span className="rules" />}
                {refImage && overlay !== "关闭" && (
                  <img
                    className={"ghost " + (overlay === "叠图" ? "faint" : "")}
                    referrerPolicy="no-referrer"
                    src={overlay === "轮廓" ? refImage.outline : refImage.src}
                    alt="参考辅助线"
                  />
                )}
              </div>
              <span className="tag">
                {status === "live" ? "相机" : scene?.demo ? "样片" : "现场照"} ·{" "}
                {recipes[look].name}
              </span>
              <button
                className="glass"
                aria-pressed={grid}
                aria-label="九宫格"
                onClick={() => showGrid(!grid)}
              >
                <Grid3x3 size={18} />
              </button>
              {status === "live" && (
                <div className="cameraBar">
                  <button
                    className="glass"
                    aria-label="从相册选择"
                    onClick={() => file.current?.click()}
                  >
                    <Images />
                  </button>
                  <button
                    aria-label={mode ? "拍下现场" : "按快门"}
                    className="shutter"
                    disabled={busy}
                    onClick={shoot}
                  >
                    <span />
                  </button>
                  <button
                    aria-label="切换镜头"
                    className="glass"
                    onClick={() => {
                      facing.current =
                        facing.current === "user" ? "environment" : "user";
                      camera();
                    }}
                  >
                    <SwitchCamera />
                  </button>
                </div>
              )}
            </div>
            {status === "live" && (
              <div className="row between">
                <small>
                  {mode ? "拍下现场，查看四种方案" : "按快门后可回看和保存"}
                </small>
                <button
                  className="link"
                  onClick={() => {
                    stop();
                    report(scene ? "still" : "empty");
                  }}
                >
                  <CameraOff size={15} />
                  关闭相机
                </button>
              </div>
            )}
            {scene && !refImage && status === "still" && (
              <div className="row between">
                <button className="link" onClick={() => file.current?.click()}>
                  换张现场照
                </button>
                <button className="link" onClick={() => hold(!previewHold)}>
                  {previewHold ? "看预览" : "看原图"}
                </button>
              </div>
            )}
          </div>
          <section className="stack options">
            {refImage ? (
              <>
                <div className="row refRow">
                  <img src={refImage.src} alt="" referrerPolicy="no-referrer" />
                  <div>
                    <small>{refImage.source}</small>
                    <h3>{refImage.name}</h3>
                    {refImage.href && (
                      <a target="_blank" rel="noreferrer" href={refImage.href}>
                        原作与许可
                      </a>
                    )}
                  </div>
                </div>
                <div className="tabs">
                  {(["轮廓", "叠图", "关闭"] as const).map((o) => (
                    <button
                      key={o}
                      aria-pressed={overlay === o}
                      onClick={() => setOverlay(o)}
                    >
                      {o}
                    </button>
                  ))}
                </div>
                <div className="stack message">
                  <b>
                    {["调整机位", "引导主体", "确定构图", "拍摄参数"][step]} ·{" "}
                    {step + 1}/4
                  </b>
                  <span>{advice}</span>
                  <div className="row between">
                    <button
                      className="link"
                      disabled={step === 0}
                      onClick={() => advance(step - 1)}
                    >
                      上一步
                    </button>
                    <button
                      className="link"
                      onClick={() => advance((step + 1) % 4)}
                    >
                      {step === 3 ? "再看一遍" : "下一步"}{" "}
                      <ChevronRight size={15} />
                    </button>
                  </div>
                </div>
                {status !== "live" && (
                  <button className="primary" onClick={camera}>
                    <Scan size={17} />
                    打开相机跟拍
                  </button>
                )}
              </>
            ) : (
              <>
                <div className="row between">
                  <div className="chips row">
                    {subjects.map((s) => (
                      <button
                        key={s}
                        className={s === kind ? "on" : ""}
                        onClick={() => setKind(s)}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                  {heart}
                </div>
                {!profile.quiet && (
                  <div className="tip">
                    <Buddy
                      tone={tone}
                      mood={measuring.level < 65 ? "think" : "wink"}
                    />
                    <p>{observation(measuring)}</p>
                  </div>
                )}
                {creative && scene && (
                  <div className="tabs">
                    {tubes.map((o) => (
                      <button
                        key={o}
                        aria-pressed={view === o}
                        onClick={() => setView(o)}
                      >
                        {o}
                      </button>
                    ))}
                  </div>
                )}
                {scene && creative && view === "网络实拍" ? (
                  pickWeb
                ) : scene && creative && view === "AI 生成" ? (
                  <AiPhoto
                    photo={scene.img}
                    demo={scene.demo}
                    onUse={useTemplate}
                  />
                ) : (
                  <>
                    {creative && scene && (
                      <div className="row between">
                        <b>选个拍法</b>
                        <button className="link" onClick={() => resize(!large)}>
                          <PanelTop size={16} />
                          {large ? "并排看" : "看大图"}
                        </button>
                      </div>
                    )}
                    {
                      <div
                        className={
                          "looks " + (large && creative ? "biglooks" : "")
                        }
                      >
                        {order.map((k) => (
                          <button
                            key={k}
                            aria-pressed={look === k}
                            onClick={() => {
                              setLook(k);
                              hold(false);
                              offset(null);
                            }}
                          >
                            {variants ? (
                              <img src={variants[k]} alt="" />
                            ) : (
                              <i className={k} />
                            )}
                            <span>
                              {creative ? recipes[k].name : recipes[k].tag}
                            </span>
                          </button>
                        ))}
                      </div>
                    }
                    {creative && scene && (
                      <>
                        <p>
                          <b>{guide.camera}</b> {guide.pose}
                        </p>
                        <button
                          className="primary"
                          disabled={busy}
                          onClick={() => {
                            hold(false);
                            useTemplate({
                              src: still,
                              source: "本地构图",
                              name: recipes[look].name,
                            });
                          }}
                        >
                          <Scan size={18} />
                          跟着这张拍
                        </button>
                      </>
                    )}
                    {mode && (
                      <>
                        <p>
                          点缩略图直接换拍法。按下快门定格现场，再选参考图或跟着轮廓拍。
                        </p>
                        {demo}
                      </>
                    )}
                  </>
                )}
                {creative && view !== "AI 生成" && (
                  <div className="row between">
                    {pickRef}
                    {scene && view === "本地构图" && (
                      <small>本机裁切与调色</small>
                    )}
                  </div>
                )}
              </>
            )}
            {(!creative || view === "本地构图") && (
              <>
                <div className="row field ev">
                  <Sun size={18} />
                  <input
                    aria-label="曝光补偿"
                    type="range"
                    min="-1"
                    max="1"
                    step=".05"
                    value={gain}
                    onChange={(e) => {
                      offset(Number(e.target.value));
                      hold(false);
                    }}
                  />
                  <small>
                    {gain > 0 ? "+" : ""}
                    {gain.toFixed(2)}
                  </small>
                  <button onClick={() => offset(null)}>自动</button>
                </div>
                {scene && status !== "live" && (
                  <button
                    className="soft"
                    disabled={busy}
                    onClick={() => {
                      hold(false);
                      shoot();
                    }}
                  >
                    <Check size={17} />
                    用当前效果出片
                  </button>
                )}
                <button className="link" onClick={() => expand(!detail)}>
                  <CircleHelp size={15} />
                  {detail ? "收起" : "参数与拍摄提示"}
                </button>
                {detail && (
                  <div className="message">
                    <p>{guideLines[3]}</p>
                    <p>{guideLines[2]}</p>
                    <small>
                      曝光、色调和取景在本机图像上调整，不控制镜头硬件。
                    </small>
                  </div>
                )}
              </>
            )}
            {!refImage && (
              <button
                className="link"
                onClick={() => {
                  setCreative(!creative);
                  setView("本地构图");
                  hold(false);
                }}
              >
                <Aperture size={16} />
                {creative ? "切到快速拍照" : "切到创意拍摄"}
              </button>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
