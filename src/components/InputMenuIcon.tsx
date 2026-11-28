import { ArrowRightLeft, Brain, ClipboardList, Command, FilePlus2, FolderPlus, Gauge, ImagePlus, Minimize2, Puzzle, Server, Sparkles, Target, Zap } from 'lucide-react';

export const menuIcons = {
  'clipboard-list': ClipboardList, 'minimize-2': Minimize2, gauge: Gauge, zap: Zap,
  target: Target, 'arrow-right-left': ArrowRightLeft, brain: Brain, command: Command,
  puzzle: Puzzle, server: Server, sparkles: Sparkles, 'image-plus': ImagePlus, 'folder-plus': FolderPlus, 'file-plus': FilePlus2,
};

export default function InputMenuIcon({ icon, svg, fallback = 'command' }: { icon?: string; svg?: string; fallback?: keyof typeof menuIcons }) {
  const Icon = icon && Object.hasOwn(menuIcons, icon) ? menuIcons[icon as keyof typeof menuIcons] : menuIcons[fallback];
  return svg ? <img className="input-menu-icon" width={16} height={16} alt="" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`} /> : <Icon size={16} aria-hidden="true" />;
}
