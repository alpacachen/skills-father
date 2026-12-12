// Stable marks make similarly named skills and repeated publishers easier to scan.
// The publisher's avatar is separate and always comes from the skill's source.
const shapes = [
  <path d="M2 12a10 10 0 0 1 10-10v10zm10 0a10 10 0 0 1 10-10v10zM2 22a10 10 0 0 1 10-10v10zm10 0a10 10 0 0 1 10-10v10z" />,
  <path fillRule="evenodd" d="M12 1 23 12 12 23 1 12Zm0 5-6 6 6 6 6-6Zm0 3 3 3-3 3-3-3Z" />,
  <path d="M2 4a2 2 0 0 1 2-2h7v9H2Zm11-2h7a2 2 0 0 1 2 2v7h-9zM2 13h9v9H4a2 2 0 0 1-2-2Zm11 0a9 9 0 0 1 9 9h-9Z" />,
  <g stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" fill="none">
    <path d="M3 10c5 0 6-7 11-7m-10 13C11 16 12 6 20 6M9 21c6 0 7-9 12-9" />
  </g>,
  <g>{[0, 90, 180, 270].map((angle) => <path key={angle} transform={`rotate(${angle} 12 12)`} d="M11.4 11.4H6.7a4.7 4.7 0 1 1 4.7-4.7Z" />)}</g>,
  <path d="m1 7 11-5 11 5-11 5Zm0 5 3.4-1.6L12 14l7.6-3.6L23 12l-11 5Zm0 5 3.4-1.6L12 19l7.6-3.6L23 17l-11 5Z" />,
  <g>{[0, 45, 90, 135].map((angle) => <rect key={angle} x="10.25" y="1" width="3.5" height="22" rx="1.75" transform={`rotate(${angle} 12 12)`} />)}</g>,
  <path d="M1 20 8 4h4L5 20Zm6 0 7-16h4l-7 16Zm6 0 7-16h3l-7 16Z" />,
  <path d="M12 2a10 10 0 0 0 0 20V2Zm2 0v9h9A9 9 0 0 0 14 2Zm0 11v9a9 9 0 0 0 9-9Z" />,
  <g>{[0, 90, 180, 270].map((angle) => <path key={angle} transform={`rotate(${angle} 12 12)`} d="M12 12V1q9 0 9 9h-7Z" />)}</g>,
  <path d="M2 2h12l8 8H10Zm0 6 8 8h12v6H10l-8-8Z" />,
  <g>{[0,1,2].map((x) => [0,1,2].map((y) => <circle key={x * 3 + y} cx={5 + x * 7} cy={5 + y * 7} r={x === y ? 1.6 : 3} />))}</g>,
];

function fingerprint(name: string) {
  let hash = 2166136261;
  for (const char of name.toLowerCase()) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return hash >>> 0;
}

const defaultTagColors: Record<string, number> = {
  development: 5, review: 3, design: 4, writing: 2, research: 0, automation: 1,
};

export function TagDot({ id }: { id: string }) {
  return <span className="tag-dot" aria-hidden="true" data-color={defaultTagColors[id] ?? fingerprint(id) % 7} />;
}

export function SkillSymbol({ name }: { name: string }) {
  const hash = fingerprint(name);
  return (
    <span className="skill-symbol" data-color={(hash >>> 8) % 7} aria-hidden="true">
      <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor">{shapes[hash % shapes.length]}</svg>
    </span>
  );
}
