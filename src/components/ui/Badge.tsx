import React from 'react';
import { cn } from '@/lib/utils';

type BadgeTone = 'neutral' | 'blue' | 'amber' | 'green' | 'red' | 'purple';

interface BadgeProps {
  tone?: BadgeTone;
  children: React.ReactNode;
  className?: string;
}

const toneClasses: Record<BadgeTone, string> = {
  neutral: 'bg-black/60 text-white/90 border-white/15',
  blue: 'bg-[#0A84FF]/80 text-white border-white/20',
  amber: 'bg-[#FFD60A]/85 text-[#111114] border-white/25',
  green: 'bg-[#30D158]/85 text-[#09180D] border-white/20',
  red: 'bg-[#FF453A]/85 text-white border-white/20',
  purple: 'bg-[#BF5AF2]/80 text-white border-white/20',
};

export const Badge: React.FC<BadgeProps> = ({ tone = 'neutral', children, className }) => (
  <span
    className={cn(
      'inline-flex items-center gap-1 rounded-[6px] border px-1.5 py-[2px] text-[10px] font-semibold leading-none tracking-[0.03em] backdrop-blur-md tabular-nums',
      toneClasses[tone],
      className
    )}
  >
    {children}
  </span>
);
