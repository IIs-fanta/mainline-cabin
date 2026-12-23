import { useId, type ReactNode } from 'react';

/* 十二个原创数字生命体。共用同一套语言：柔软剪影、双点眼睛、左上高光；靠轮廓与色相区分 */
interface Spec { name: string; note: string; c: [string, string]; eye?: string; ex?: number; ey?: number; gap?: number; body: (g: string) => ReactNode }
const SPEC: Record<string, Spec> = {
  nimbus: { name: '云朵', note: '慢悠悠，但一直在飘', c: ['#f3fbff', '#8fc3e8'], ey: 38, body: (g) => <path fill={g} d="M18 50c-7 0-12-5-12-11s4-10 9-11c1-9 8-16 17-16 8 0 14 5 16 12 6 1 10 6 10 12 0 8-5 14-12 14z" /> },
  ember: { name: '火苗', note: '有点子就会亮一下', c: ['#ffd9a0', '#ff7a59'], ey: 42, body: (g) => <path fill={g} d="M33 5c3 9 17 15 17 32 0 12-8 20-18 20s-18-8-18-19c0-8 5-12 8-18 2 3 4 5 6 5 4-5 4-12 5-20z" /> },
  prism: { name: '棱镜', note: '从不同角度看同一件事', c: ['#ffc7f0', '#9a6bff'], ey: 41, body: (g) => <><path fill={g} d="M27 10c2-4 8-4 10 0l20 35c3 5 0 10-5 10H12c-5 0-8-5-5-10z" /><path fill="#fff" opacity=".22" d="M32 7c2 0 4 1 5 3l20 35c3 5 0 10-5 10H40z" /></> },
  jelly: { name: '水母', note: '安静地发着光', c: ['#ffd3e2', '#ff6fa5'], ey: 27, body: (g) => <><path fill={g} d="M10 32C10 17 20 8 32 8s22 9 22 24c0 4-3 5-6 5H16c-3 0-6-1-6-5z" /><path stroke={g} strokeWidth="5" strokeLinecap="round" fill="none" d="M18 40c-3 5 2 8-1 14M28 40c-2 6 2 9 0 17M38 40c2 6-2 9 0 17M47 40c3 5-2 8 1 14" /></> },
  orbit: { name: '行星', note: '按自己的轨道转', c: ['#bcd4ff', '#4d74f0'], ey: 31, body: (g) => <><circle fill={g} cx="32" cy="32" r="19" /><path d="M14 40C4 46 0 50 3 52c5 4 30-4 44-15 11-8 16-16 13-19-2-2-7-1-14 2" fill="none" stroke="#dfe9ff" strokeWidth="3.6" strokeLinecap="round" /></> },
  sprout: { name: '新芽', note: '一点一点长出来', c: ['#dcf7b0', '#4fbf7a'], ey: 43, body: (g) => <><path fill={g} d="M32 26c13 0 20 8 20 17S44 58 32 58s-20-6-20-15 7-17 20-17z" /><path fill={g} d="M31 27C31 14 22 8 10 9c0 11 8 18 21 18zM33 25c0-10 7-17 20-17 0 11-7 17-20 17z" /></> },
  pebble: { name: '叠石', note: '稳稳当当', c: ['#e9e4f4', '#8d86ad'], ey: 44, body: (g) => <><ellipse fill={g} cx="32" cy="45" rx="25" ry="13" /><ellipse fill={g} cx="34" cy="26" rx="16" ry="9" /><ellipse fill={g} cx="30" cy="12.500" rx="9" ry="6" /></> },
  comet: { name: '彗星', note: '说走就走，也会回来', c: ['#c6fff6', '#22b8c9'], ex: -7, ey: 40, body: (g) => <><path fill={g} opacity=".55" d="M58 5C46 8 32 16 22 27l18 19C50 34 56 20 58 5z" /><circle fill={g} cx="25" cy="39" r="18" /></> },
  lantern: { name: '灯笼', note: '夜里最有精神', c: ['#fff3b8', '#f0b429'], ey: 33, body: (g) => <><path stroke="#c9b27a" strokeWidth="3" strokeLinecap="round" fill="none" d="M24 9c0-7 16-7 16 0" /><rect fill={g} x="12" y="11" width="40" height="40" rx="17" /><path stroke={g} strokeWidth="4" strokeLinecap="round" d="M26 55v3M38 55v3" /></> },
  ripple: { name: '涟漪', note: '一圈一圈想清楚', c: ['#a8f5dc', '#1f9e95'], ey: 32, body: (g) => <><circle cx="32" cy="32" r="28" fill="none" stroke={g} strokeWidth="2.500" opacity=".5" /><circle cx="32" cy="32" r="22.500" fill="none" stroke={g} strokeWidth="3.500" opacity=".75" /><circle cx="32" cy="32" r="16" fill={g} /></> },
  moth: { name: '夜蛾', note: '总会找到光', c: ['#fff0dc', '#c99be0'], ey: 33, body: (g) => <><path fill={g} opacity=".8" d="M30 32C22 14 8 10 4 16c-3 6 3 16 10 19-6 3-7 13-1 17 7 4 16-5 17-14zM34 32c8-18 22-22 26-16 3 6-3 16-10 19 6 3 7 13 1 17-7 4-16-5-17-14z" /><rect fill={g} x="21" y="17" width="22" height="36" rx="11" /><path d="M28 18c-1-6-4-9-8-10M36 18c1-6 4-9 8-10" stroke="#e8d3ee" strokeWidth="2.400" strokeLinecap="round" fill="none" /></> },
  tide: { name: '浪花', note: '退一步，再往前', c: ['#cfe9ff', '#2f6fd0'], ex: -9, ey: 42, body: (g) => <path fill={g} d="M5 52c0-26 12-43 32-43 11 0 18 7 18 14 0 6-4 9-8 9-3 0-5-2-5-4-5 0-8 5-3 11 5 5 12 6 20 6 1 8-4 12-11 12H11c-4 0-6-2-6-5z" /> },
};
export const AVATARS = Object.entries(SPEC).map(([id, s]) => ({ id, name: s.name, note: s.note }));

export function Avatar({ id, size = 32, label }: { id: string; size?: number; label?: string }) {
  const uid = useId();
  const s = SPEC[id] ?? SPEC.nimbus!;
  const cx = 32 + (s.ex ?? 0), cy = s.ey ?? 34, gap = s.gap ?? 6.5;
  return (
    <svg className="avatar" width={size} height={size} viewBox="0 0 64 64" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <defs>
        <radialGradient id={uid} gradientUnits="userSpaceOnUse" cx="22" cy="14" r="52"><stop offset="0" stopColor={s.c[0]} /><stop offset="1" stopColor={s.c[1]} /></radialGradient>
      </defs>
      {s.body(`url(#${uid})`)}
      <g className="eyes" fill="#0d1b26">
        <ellipse cx={cx - gap} cy={cy} rx="2.700" ry="3.600" /><ellipse cx={cx + gap} cy={cy} rx="2.700" ry="3.600" />
        <g fill="#fff"><circle cx={cx - gap + 0.9} cy={cy - 1.3} r="1" /><circle cx={cx + gap + 0.9} cy={cy - 1.3} r="1" /></g>
      </g>
    </svg>
  );
}
