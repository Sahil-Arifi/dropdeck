import { useLayoutEffect, useRef } from "react";
import { Vector3 } from "three/src/math/Vector3.js";
import "./shuffle.css";

const x = new Vector3(1, 0, 0);
const y = new Vector3(0, 1, 0);
const z = new Vector3(0, 0, 1);
const faces = [
  [x, z], // top
  [x.clone().negate(), y], // back
  [z.clone().negate(), y], // right
  [z, y], // left
  [x, y], // front
  [x, z.clone().negate()], // bottom
];

function pips(count: number) {
  const points = count % 2 ? [[0, 0]] : [];
  if (count >= 2) points.push([-0.5, -0.5], [0.5, 0.5]);
  if (count >= 4) points.push([0.5, -0.5], [-0.5, 0.5]);
  if (count === 6) points.push([-0.5, 0], [0.5, 0]);
  return points.map(([cx, cy], i) => <circle key={i} cx={cx} cy={cy} r={0.15} />);
}

// Project each face and its pips together using its two rotated local axes.
function project(cube: SVGGElement, angle: number, lift: number) {
  const rotate = (axis: Vector3) =>
    axis
      .clone()
      .applyAxisAngle(y, angle - 0.53)
      .applyAxisAngle(x, -0.44 + lift * 0.3);
  faces.forEach(([right, down], i) => {
    const face = cube.children[i];
    const a = rotate(right),
      b = rotate(down);
    const n = new Vector3().crossVectors(a, b);
    if (n.z <= 0.001) {
      face.setAttribute("display", "none");
      return;
    }
    face.removeAttribute("display");
    face.setAttribute("opacity", String(Math.min(1, 0.58 + n.z * 0.48 - n.y * 0.22)));
    face.setAttribute("transform", `matrix(${a.x} ${a.y} ${b.x} ${b.y} ${n.x} ${n.y})`);
  });
  cube.setAttribute("transform", `translate(20 ${16 - 2 * lift}) scale(7)`);
}

export function Shuffle({ onPick }: { onPick: () => void }) {
  const cube = useRef<SVGGElement>(null);
  const frame = useRef(0);
  const angle = useRef(0);
  useLayoutEffect(() => {
    project(cube.current!, 0, 0);
    return () => cancelAnimationFrame(frame.current);
  }, []);

  function roll() {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (reduced.matches || frame.current) return;
    const start = performance.now();
    const from = angle.current;
    const tick = (now: number) => {
      if (!cube.current) return;
      const t = reduced.matches ? 1 : Math.max(0, Math.min(1, (now - start) / 490));
      const progress = 1 - (1 - t) ** 3;
      angle.current = from + Math.PI * 1.5 * progress;
      project(cube.current, angle.current, Math.sin(Math.PI * t));
      frame.current = t === 1 ? 0 : requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  }
  return (
    <button
      className="shuffleGame"
      type="button"
      title="Pick a random free game"
      aria-label="Pick a random free game"
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") roll();
      }}
      onFocus={(event) => {
        if (event.currentTarget.matches(":focus-visible")) roll();
      }}
      onClick={() => {
        roll();
        onPick();
      }}
    >
      <svg aria-hidden="true" width="40" height="32" viewBox="0 0 40 32">
        <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M2 7h2c3 0 4.5 2.5 6.5 5M29.5 20c2 2.5 3.5 5 6.5 5h2m-3.5-3.5L38 25l-3.5 3.5" />
          <path d="M2 25h2c3 0 4.5-2.5 6.5-5M29.5 12C31.5 9.5 33 7 36 7h2m-3.5-3.5L38 7l-3.5 3.5" />
        </g>
        <g className="shuffleDie" ref={cube} fill="var(--bg)">
          {faces.map((_, i) => (
            <g key={i}>
              <rect x="-1" y="-1" width="2" height="2" rx=".2" fill="currentColor" />
              {pips(i + 1)}
            </g>
          ))}
        </g>
      </svg>
    </button>
  );
}
