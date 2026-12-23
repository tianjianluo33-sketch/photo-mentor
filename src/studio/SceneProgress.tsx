const stages = {
  prepare: "准备照片",
  analyze: "分析现场，生成三种拍法",
  search: "搜索相似实拍",
  load: "读取候选照片",
  match: "比对构图与光线",
};
export type Stage = keyof typeof stages;

// The active segment represents in-flight work, never estimated elapsed time.
export function SceneProgress({
  stage,
  detail,
}: {
  stage: Stage;
  detail?: string;
}) {
  const steps = Object.keys(stages);
  const current = steps.indexOf(stage);
  return (
    <div className="sceneProgress" role="status">
      <div className="row between">
        <span>{detail || stages[stage]}</span>
        <small>
          {current + 1} / {steps.length}
        </small>
      </div>
      <div aria-hidden="true">
        {steps.map((key, index) => (
          <i
            key={key}
            className={
              index < current ? "done" : index === current ? "current" : ""
            }
          />
        ))}
      </div>
    </div>
  );
}
