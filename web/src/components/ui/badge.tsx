import { cva, type VariantProps } from 'class-variance-authority';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils.ts';

const badgeVariants = cva('inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-xs whitespace-nowrap [&_svg]:size-3', {
  variants: {
    variant: {
      default: 'text-muted',
      moon: 'border-moon/50 text-moon',
      blood: 'border-blood/50 text-blood',
      sky: 'border-sky/50 text-sky',
      leaf: 'border-leaf/50 text-leaf',
    },
  },
  defaultVariants: { variant: 'default' },
});

export type BadgeVariant = NonNullable<VariantProps<typeof badgeVariants>['variant']>;

export function Badge({ className, variant, ...props }: ComponentProps<'span'> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
