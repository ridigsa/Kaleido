// Line icons drawn on a 24-unit grid with a 1.8 stroke, in the current text
// colour. Decorative by default: the label next to an icon names it.

const PATHS = {
  home: 'M4 11 12 4l8 7M6 9.5V20h4.5v-5h3v5H18V9.5',
  wallet: 'M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3M4 7.5V18a2 2 0 0 0 2 2h14v-4M4 7.5A2.5 2.5 0 0 0 6.5 10H20v3M20 13h-4a1.5 1.5 0 0 0 0 3h4z',
  ticket: 'M4 8a2 2 0 0 0 2-2h12a2 2 0 0 0 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 0-2 2H6a2 2 0 0 0-2-2v-2a2 2 0 0 0 0-4zM9.5 6v12',
  qr: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2M14 18h2v2M18 18h2v2h-2',
  calendar: 'M5 6h14v14H5zM5 10h14M9 3.5v4M15 3.5v4',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7.5V12l3 2',
  map: 'M9 5 4 7v13l5-2 6 2 5-2V5l-5 2-6-2zM9 5v13M15 7v13',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM5 20a7 7 0 0 1 14 0',
  users: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3 20a6 6 0 0 1 12 0M16 4.5a3.5 3.5 0 0 1 0 6.5M17.5 14.5A6 6 0 0 1 21 20',
  clipboard: 'M9 4h6v3H9zM8 5.5H6V21h12V5.5h-2M9 12h6M9 16h4',
  star: 'm12 4 2.4 5 5.4.7-4 3.7 1 5.4L12 16.2 7.2 18.8l1-5.4-4-3.7 5.4-.7z',
  scan: 'M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M7 12h10',
  chart: 'M5 20V10M10 20V5M15 20v-7M20 20v-11M3.5 20h17',
  trending: 'M4 17l5.5-5.5 4 4L20 9M14.5 9H20v5.5',
  receipt: 'M6 3.5h12V21l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3',
  store: 'M4 9.5 5.5 4h13L20 9.5a2.5 2.5 0 0 1-5 0 2.5 2.5 0 0 1-5 0 2.5 2.5 0 0 1-5 0M5.5 12v8h13v-8M10 20v-5h4v5',
  building: 'M5 21V4h9v17M14 9h5v12M8 8h3M8 12h3M8 16h3M3 21h18',
  door: 'M6 21V4h10v17M4 21h16M13 12.5v1M16 6.5 20 5v14l-4 2',
  flag: 'M5 21V4M5 4h11l-2 4 2 4H5',
  list: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01',
  megaphone: 'M4 10v4h3l8 4V6l-8 4zM18 9.5a3.5 3.5 0 0 1 0 5M7 14l1.5 5h2.5L10 15',
  bell: 'M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15zM10 20.5a2 2 0 0 0 4 0',
  activity: 'M3 12h4l3-7 4 14 3-7h4',
  logout: 'M10 4H5v16h5M14 8l4 4-4 4M18 12H9',
  moon: 'M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4',
  'arrow-up-right': 'M7 17 17 7M8.5 7H17v8.5',
  'arrow-down-left': 'M17 7 7 17M15.5 17H7V8.5',
  plus: 'M12 5v14M5 12h14',
  check: 'M5 12.5 9.5 17 19 7',
  alert: 'M12 4 2.5 20h19zM12 10v4.5M12 17.5h.01',
  pin: 'M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0C18.5 15.4 12 21 12 21zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
  tag: 'M4 4h7.5l8.5 8.5-7.5 7.5L4 11.5zM8.5 7.5a1 1 0 1 0 0 2 1 1 0 1 0 0-2z',
  sparkle: 'M12 3c.6 4.8 2.2 6.4 7 7-4.8.6-6.4 2.2-7 7-.6-4.8-2.2-6.4-7-7 4.8-.6 6.4-2.2 7-7z',
};

export const ICON_NAMES = Object.keys(PATHS);

export default function Icon({ name, size = 20, label, className }) {
  const d = PATHS[name];
  if (!d) throw new Error(`No icon named ${name}`);
  const labelled = Boolean(label);
  return (
    <svg
      className={className ? `icon ${className}` : 'icon'}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      role={labelled ? 'img' : undefined}
      aria-label={label}
      aria-hidden={labelled ? undefined : 'true'}
      focusable="false"
    >
      <path d={d} />
    </svg>
  );
}
