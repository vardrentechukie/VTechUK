/** A site as an officer walks it: buildings, fence, and tonight's patrol, part done. Decoration, so it is hidden from screen readers. */
const done: [number, number][] = [[112, 596], [112, 420], [300, 420], [300, 236]], ahead: [number, number][] = [[494, 236], [494, 470]];
export function SitePlan() {
  return <svg className="plan" viewBox="0 0 600 760" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false" fill="none">
    <g stroke="#2b2d36" strokeWidth="1.5">
      <path d="M-40 676H640M-40 724H640" /><path d="M-40 700H640" strokeDasharray="18 14" />
      <path d="M60 640V84a16 16 0 0 1 16-16H540a16 16 0 0 1 16 16V640H160M60 640H96" strokeDasharray="2 7" strokeLinecap="round" stroke="#4a4d5a" strokeWidth="2.5" />
    </g>
    <g fill="#1c1e25" stroke="#393c47" strokeWidth="1.5">
      <path d="M146 110H262V384H146Z" /><path d="M338 110H456V196H338Z" /><path d="M338 276H456V508H338Z" /><path d="M150 458H262V552H150Z" /><path d="M356 556H520V604H356Z" />
    </g>
    <g stroke="#393c47" strokeWidth="1.5">
      <path d="M146 178H262M146 246H262M146 314H262M204 110V178M338 334H456M338 392H456M338 450H456M396 110V196M206 458V552" />
      <path d="M384 556V604M412 556V604M440 556V604M468 556V604M494 556V604" />
    </g>
    <path d="M300 236H494V470" stroke="#6b6e7d" strokeWidth="3" strokeDasharray="1 9" strokeLinecap="round" />
    <path d="M112 676V436a16 16 0 0 1 16-16H284a16 16 0 0 0 16-16V236" stroke="var(--vardren-yellow)" strokeWidth="4" strokeLinecap="round" />
    {done.slice(0, 3).map(([x, y]) => <g key={`${x}-${y}`} transform={`translate(${x} ${y})`}><circle r="13" fill="var(--vardren-yellow)" stroke="var(--ink)" strokeWidth="5" /><path d="m-4.6.3 3.2 3.2 6-6.6" stroke="#000" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></g>)}
    {ahead.map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r="9" fill="var(--ink)" stroke="#8a8d9c" strokeWidth="2.5" />)}
    <g transform="translate(300 236)"><circle r="30" fill="var(--pastel-lavender)" opacity="0.2" /><circle r="11" fill="var(--pastel-lavender)" stroke="var(--ink)" strokeWidth="4" /></g>
  </svg>;
}
