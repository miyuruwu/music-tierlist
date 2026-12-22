import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement>;

const baseProps: IconProps = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.5,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
};

export function IconDisc({ className = 'h-4 w-4 shrink-0', ...props }: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <circle cx="12" cy="12" r="10" />
      <circle cx="12" cy="12" r="3" />
      <path d="M6.5 12a5.5 5.5 0 0 1 5.5-5.5" />
    </svg>
  );
}

export function IconPlay({ className = 'h-4 w-4 shrink-0', ...props }: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <polygon points="7 4 19 12 7 20 7 4" />
    </svg>
  );
}

export function IconPause({ className = 'h-4 w-4 shrink-0', ...props }: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <rect x="6" y="4" width="4" height="16" rx="1" />
      <rect x="14" y="4" width="4" height="16" rx="1" />
    </svg>
  );
}

export function IconExternalLink({
  className = 'h-4 w-4 shrink-0',
  ...props
}: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <path d="M15 3h6v6" />
      <path d="M10 14 21 3" />
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
    </svg>
  );
}

export function IconUndo({ className = 'h-4 w-4 shrink-0', ...props }: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
    </svg>
  );
}

export function IconUpload({ className = 'h-4 w-4 shrink-0', ...props }: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="17 8 12 3 7 8" />
      <line x1="12" y1="3" x2="12" y2="15" />
    </svg>
  );
}

export function IconFolder({ className = 'h-4 w-4 shrink-0', ...props }: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z" />
    </svg>
  );
}

export function IconCopy({ className = 'h-4 w-4 shrink-0', ...props }: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <rect x="9" y="9" width="13" height="13" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

export function IconDownload({
  className = 'h-4 w-4 shrink-0',
  ...props
}: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  );
}

export function IconLink({ className = 'h-4 w-4 shrink-0', ...props }: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </svg>
  );
}

export function IconRadio({ className = 'h-4 w-4 shrink-0', ...props }: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <polygon points="10 9 15 12 10 15 10 9" />
    </svg>
  );
}

export function IconArrowUp({ className = 'h-4 w-4 shrink-0', ...props }: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <path d="M12 19V5" />
      <path d="m5 12 7-7 7 7" />
    </svg>
  );
}

export function IconListMusic({
  className = 'h-4 w-4 shrink-0',
  ...props
}: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <path d="M9 18V6l10-2v12" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="16" cy="16" r="3" />
    </svg>
  );
}

export function IconX({ className = 'h-4 w-4 shrink-0', ...props }: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}
