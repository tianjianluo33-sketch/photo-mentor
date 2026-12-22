import { useId } from "react";
export function Buddy({
  mood = "happy",
  tone = "iris",
}: {
  mood?: "think" | "wink" | "happy";
  tone?: "iris" | "rose" | "aqua";
}) {
  const id = useId().replace(/:/g, "");
  const color =
    tone === "rose" ? "#e16ca4" : tone === "aqua" ? "#3883e7" : "#7057ee";
  return (
    <svg className="buddy" viewBox="0 0 124 110" aria-hidden="true">
      <defs>
        <radialGradient id={id + "a"} cx=".38" cy=".2" r=".85">
          <stop stopColor="#fff" />
          <stop offset=".62" stopColor="#f1f0ff" />
          <stop offset="1" stopColor={color} />
        </radialGradient>
        <linearGradient id={id + "b"} x2="0.2" y2=".98">
          <stop stopColor="#adbfff" />
          <stop offset="1" stopColor={color} />
        </linearGradient>
      </defs>
      <ellipse cx="61" cy="99" rx="30" ry="4.5" fill={color} opacity=".11" />
      <g transform={mood === "think" ? "rotate(10 61 55)" : "rotate(-6 61 55)"}>
        <path
          d="M42 35C27 10 42 2 56 26 77-1 87 15 74 32"
          fill={"url(#" + id + "b)"}
        />
        <ellipse fill={color} cx="45" cy="87" rx="10" ry="7" />
        <ellipse fill={color} cx="79" cy="87" rx="10" ry="7" />
        <path
          fill={"url(#" + id + "a)"}
          stroke={color}
          strokeWidth="1"
          d="M20 68C18 45 34 24 61 24S105 45 103 68C101 85 85 91 61 91S22 85 20 68Z"
        />
        <path
          fill={"url(#" + id + "b)"}
          d="M24 55C8 51 3 71 14 75Q21 77 26 69M99 54C109 57 107 35 119 42Q124 60 104 73Z"
        />
        <rect x="30" y="40" width="63" height="35" rx="17.5" fill="#26255a" />
        <g stroke="#fff" strokeWidth="4.7" strokeLinecap="round" fill="none">
          <path d="M47 53v7" />
          {mood === "wink" ? (
            <path d="m77 54-6 4 6 2" />
          ) : (
            <path d="M76 53v7" />
          )}
          <path
            strokeWidth="2.1"
            d={mood === "think" ? "M60 65h4" : "M57 62q4 6 9 0"}
          />
        </g>
        <path
          stroke="#ffb1da"
          strokeWidth="3.5"
          strokeLinecap="round"
          d="M40 64h4m35 0h4"
        />
      </g>
      <path d="M18 14q1 10 10 11-9 1-10 11-1-10-10-11 9-1 10-11" fill={color} />
      <path d="M102 8q0 7 7 8-7 1-7 8-1-7-8-8 7-1 8-8" fill="#ffb350" />
    </svg>
  );
}
