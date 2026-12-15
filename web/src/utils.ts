import { clsx, type ClassValue } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

// Custom font sizes from index.css @theme; without this, twMerge reads text-body as a colour and drops text-* colours.
const twMerge = extendTailwindMerge({
  extend: { theme: { text: ['micro', 'caption', 'body', 'title'] } },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
