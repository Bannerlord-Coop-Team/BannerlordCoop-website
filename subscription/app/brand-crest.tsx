interface BrandCrestProps {
  className?: string;
}

/** The decorative Bannerlord Coop shield SVG; hidden from assistive technology. */
export function BrandCrest({ className = '' }: BrandCrestProps) {
  return (
    <svg
      className={`brand-crest ${className}`.trim()}
      viewBox="0 0 72 80"
      aria-hidden="true"
      focusable="false"
    >
      <path
        className="crest-field"
        d="M36 3 64 13v25c0 18.5-10.8 31.1-28 39C18.8 69.1 8 56.5 8 38V13L36 3Z"
      />
      <path
        className="crest-border"
        d="M36 3 64 13v25c0 18.5-10.8 31.1-28 39C18.8 69.1 8 56.5 8 38V13L36 3Z"
      />
      <path className="crest-blade" d="m22 23 28 34M50 23 22 57" />
      <circle className="crest-rivet" cx="36" cy="40" r="5" />
      <path className="crest-crown" d="M25 18h22l-3 9H28l-3-9Z" />
    </svg>
  );
}
