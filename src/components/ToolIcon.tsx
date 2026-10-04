import { Image as ImageIcon, Music, Film, FileText, FileStack, Link2 } from "lucide-react";
import type { Category } from "@/lib/capabilities";

export function CategoryIcon({ category, className = "h-5 w-5" }: { category: Category; className?: string }) {
  const I = { image: ImageIcon, audio: Music, video: Film, document: FileText, pdf: FileStack, link: Link2 }[category];
  return <I className={className} aria-hidden />;
}
