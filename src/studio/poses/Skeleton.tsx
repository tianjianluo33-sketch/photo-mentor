import { useId } from "react";
import { bones, type Target, type Joint } from "./body";

// Same pixel coordinate system, aspect ratio and contain fit as the selected
// reference. Neither the current camera frame nor preview rotation is an input.
export function Skeleton({ target }: { target: Target }) {
  const clip = useId();
  const screen = target.screen;
  if (!screen) return null;
  const { width, height, image, radius } = screen,
    h = image.head;
  return (
    <svg
      className="stickGuide"
      viewBox={"0 0 " + width + " " + height}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label="参考图火柴人对位线"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
    >
      <defs>
        <clipPath id={clip}>
          <rect width={width} height={height} />
        </clipPath>
      </defs>
      <g clipPath={"url(#" + clip + ")"}>
        {bones.map(([a, b]) => {
          const from = image[a],
            to = image[b];
          if (!from || !to) return null;
          return (
            <line
              key={b}
              x1={from[0]}
              y1={from[1]}
              x2={to[0]}
              y2={b === "head" ? to[1] + radius * 1.2 : to[1]}
              strokeWidth={3.3}
              strokeDasharray={
                screen.cropped.includes(a) || screen.cropped.includes(b)
                  ? "5 4"
                  : undefined
              }
              vectorEffect="non-scaling-stroke"
            />
          );
        })}
        {h && (
          <ellipse
            cx={h[0]}
            cy={h[1]}
            rx={radius}
            ry={radius * 1.2}
            strokeWidth={3}
            vectorEffect="non-scaling-stroke"
          />
        )}
        {Object.entries(image).map(
          ([joint, point]) =>
            joint !== "head" &&
            joint !== "hip" &&
            joint !== "neck" &&
            !screen.cropped.includes(joint as Joint) && (
              <circle
                key={joint}
                cx={point[0]}
                cy={point[1]}
                r={Math.min(width, height) * 0.013}
                strokeWidth={1.25}
                fill={joint.endsWith("w") ? "#ff9c50" : "#fff"}
                stroke="#302229"
                vectorEffect="non-scaling-stroke"
              />
            ),
        )}
      </g>
    </svg>
  );
}
