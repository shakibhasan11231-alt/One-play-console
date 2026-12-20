import React, { useState } from 'react';
import { Package } from 'lucide-react';

interface AppIconProps {
  src: string;
  name: string;
  sizeClass?: string;
}

export const AppIcon: React.FC<AppIconProps> = ({
  src,
  name,
  sizeClass = 'w-14 h-14 rounded-xl',
}) => {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    const initial = (name || 'A').trim().charAt(0).toUpperCase();
    return (
      <div
        className={`${sizeClass} bg-gradient-to-br from-emerald-50 to-slate-100 border border-slate-200 flex items-center justify-center shrink-0 text-emerald-800 font-bold select-none`}
        aria-label={`${name} icon`}
      >
        {initial ? (
          <span className="text-lg tracking-tight">{initial}</span>
        ) : (
          <Package className="w-6 h-6 text-emerald-700" />
        )}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={`${name} icon`}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${sizeClass} object-cover bg-slate-100 border border-slate-200 shrink-0`}
    />
  );
};
