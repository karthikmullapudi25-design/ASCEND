import React from 'react';

interface AscendLogoProps {
  size?: number;
  showWordmark?: boolean;
  className?: string;
}

/**
 * Ascend brand mark using the user's provided logo image,
 * styled cleanly so it stays crisp on both Dark and Light themes.
 */
export const AscendLogo: React.FC<AscendLogoProps> = ({
  size = 32,
  showWordmark = true,
  className = '',
}) => {
  return (
    <div className={`inline-flex items-center gap-3 select-none ${className}`}>
      <img
        src="/ascend-logo.jpg"
        alt="Ascend logo"
        width={size}
        height={size}
        style={{ width: size, height: size }}
        className="shrink-0 rounded-[10px] object-cover ring-1 ring-white/15 shadow-[0_0_16px_rgba(139,92,246,0.35)]"
      />

      {showWordmark && (
        <span className="text-[21px] font-bold tracking-[-0.02em] text-white leading-none">
          Ascend
        </span>
      )}
    </div>
  );
};
