const shapes = {
  dig: (
    <g transform="rotate(47 12 12)">
      <path fill="#9496b4" d="M4 5h16l-8 18z" />
      <path stroke="#fff4db" strokeWidth="2" d="M6 9l12-3M8 13l8-2m-6 6 4-1" />
      <path fill="#ffc636" d="M4 2h16v4H4z" />
    </g>
  ),
  workshop: <path fill="#cccfe8" d="M15 2h4l-4 4 3 3 4-4v5l-4 4-4-1-9 10-4-4 10-9-1-4z" />,
  world: (
    <g strokeWidth="1.6" fill="none" stroke="currentColor">
      <circle cx="12" cy="12" r="10" />
      <ellipse cx="12" cy="12" rx="5" ry="10" />
      <path d="M2 12h20M4 6h16M4 18h16" />
    </g>
  ),
  ore: (
    <g stroke="none">
      <path fill="#b25604" d="M2 11h4V6h4V3h9v4h3v11h-4v3H4v-3H2z" />
      <path fill="#ffad00" d="M2 11l7-1 4 6-6 4-5-3zm7-6 10-2 3 8-8 5-6-5z" />
      <path fill="#ffeb52" d="M8 6l9-4-3 7-6 2zm-6 6 6-2-2 5H2zm12 4 7-5-3 6z" />
      <path fill="white" d="M10 5h4v3h-4zM4 12h2v2H4z" />
    </g>
  ),
  drone: (
    <g fill="#8b8fab">
      <path d="M6 8h12v12H6zM2 4h7v3H2zm13 0h7v3h-7z" />
      <path fill="#ffbd24" d="M3 10h18v7H3z" />
      <path fill="#30efff" d="M9 12h6v3H9z" />
    </g>
  ),
  capacitor: (
    <g>
      <path fill="#7e86ae" d="M4 5h16v17H4zM8 2h8v3H8z" />
      <path fill="#ffcf23" d="M12 6h5l-4 6h4l-8 9 2-7H7z" />
    </g>
  ),
  trophy: (
    <path
      fill="#ffbf19"
      d="M6 2h12v2h5v6l-5 3h-2l-3 3v3h5v3H6v-3h5v-3l-3-3H6l-5-3V4h5zm0 5H4v2l3 2zm12 0-1 4 3-2V7z"
    />
  ),
};

export function Icon({ name }: { name: keyof typeof shapes }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      stroke="#161128"
      strokeLinejoin="round"
      width="24"
      height="24"
    >
      {shapes[name]}
    </svg>
  );
}
