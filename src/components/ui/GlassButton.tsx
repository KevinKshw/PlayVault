import React from 'react';
import { cn } from '@/lib/utils';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
type ButtonSize = 'sm' | 'md' | 'icon';

interface GlassButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    'bg-[#0A84FF] text-white hover:bg-[#409CFF] border border-white/15 shadow-[inset_0_1px_0_rgba(255,255,255,0.25)]',
  secondary:
    'bg-white/[0.08] text-[#F5F5F7] hover:bg-white/[0.13] border border-white/[0.12] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]',
  ghost:
    'bg-transparent text-[#D1D1D6] hover:text-white hover:bg-white/[0.08] border border-transparent',
  danger:
    'bg-[#FF453A]/15 text-[#FF6961] hover:bg-[#FF453A]/25 border border-[#FF453A]/30',
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: 'h-7 px-2.5 text-[12px] font-medium rounded-[9px] gap-1.5',
  md: 'h-8 px-3.5 text-[13px] font-medium rounded-[10px] gap-1.5',
  icon: 'h-8 w-8 p-0 rounded-[9px] justify-center',
};

export const GlassButton = React.forwardRef<HTMLButtonElement, GlassButtonProps>(
  ({ className, variant = 'secondary', size = 'md', type = 'button', ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(
        'apple-pressable inline-flex items-center justify-center whitespace-nowrap select-none disabled:opacity-40 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF]/70',
        variantClasses[variant],
        sizeClasses[size],
        className
      )}
      {...props}
    />
  )
);

GlassButton.displayName = 'GlassButton';
