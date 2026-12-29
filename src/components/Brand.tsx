import { letterPaths } from './brandArtwork';
import { useId } from 'react';
import './visuals.css';

export interface BrandProps {
  compact?: boolean;
  className?: string;
}

/** Vector lockup adapted for the dark interface from the supplied AMNG logo. */
export function Brand({ compact = false, className = '' }: BrandProps) {
  const titleId = useId();
  return (
    <svg
      className={`visuals-brand ${compact ? 'visuals-brand--compact' : ''} ${className}`.trim()}
      viewBox={compact ? '0 0 48 44' : '0 0 312 65'}
      role="img"
      aria-labelledby={titleId}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <title id={titleId}>AMNG — Cloud Mining Service</title>
      {[0, 12, 24, 36].map((y, index) => (
        <g className={`visuals-brand-bar visuals-brand-bar--${index + 1}`} key={y}>
          <path d={`M0 ${y}h48v7H0z`} fill="#F32135" />
          <path d={`M0 ${y}h7v7H0z`} fill="#234CF2" />
        </g>
      ))}
      {!compact && (
        <>
          <g fill="currentColor">
            {letterPaths.map(({ d, x }) => (
              <path key={d} d={d} fillRule="evenodd" transform={`translate(${x} 0)`} />
            ))}
          </g>
          <text x="65" y="62" fill="currentColor" className="visuals-brand-tagline" textLength="243" lengthAdjust="spacing">CLOUD MINING SERVICE</text>
        </>
      )}
    </svg>
  );
}

export default Brand;
