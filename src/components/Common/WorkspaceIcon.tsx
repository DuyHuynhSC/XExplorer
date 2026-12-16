import React from 'react';
import {
  Bookmark,
  Briefcase,
  Code2,
  Folder,
  Globe,
  Layers,
  Sparkles,
  Terminal,
} from 'lucide-react';
import type { WorkspaceIconId } from '../../types/explorer';
import { DEFAULT_WORKSPACE_ICON } from '../../utils/workspaceMeta';

interface WorkspaceIconProps {
  icon?: WorkspaceIconId;
  color?: string;
  className?: string;
}

export const WorkspaceIcon: React.FC<WorkspaceIconProps> = ({
  icon = DEFAULT_WORKSPACE_ICON,
  color,
  className = 'w-3.5 h-3.5',
}) => {
  const style = color ? { color } : undefined;
  switch (icon) {
    case 'briefcase':
      return <Briefcase className={className} style={style} />;
    case 'code':
      return <Code2 className={className} style={style} />;
    case 'folder':
      return <Folder className={className} style={style} />;
    case 'globe':
      return <Globe className={className} style={style} />;
    case 'layers':
      return <Layers className={className} style={style} />;
    case 'terminal':
      return <Terminal className={className} style={style} />;
    case 'sparkles':
      return <Sparkles className={className} style={style} />;
    case 'bookmark':
    default:
      return <Bookmark className={className} style={style} />;
  }
};
