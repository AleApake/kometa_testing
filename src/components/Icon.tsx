import React from 'react';
import {
  AlertCircle,
  Archive,
  ArrowLeft,
  ArrowRight,
  Bell,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Copy,
  Download,
  Edit3,
  Eye,
  FilePlus,
  FileText,
  FileUp,
  GitBranch,
  History,
  Home,
  Inbox,
  Info,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Mail,
  Maximize2,
  Menu,
  Moon,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  ScanLine,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Sliders,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  UserCheck,
  Users,
  X,
  XCircle,
} from 'lucide-react';

export const BrandCrest: React.FC<{ size?: number }> = ({ size = 22 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path
      d="M12 2.5L4 6.2V11.8C4 16.7 7.4 21 12 22.5C16.6 21 20 16.7 20 11.8V6.2L12 2.5Z"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinejoin="round"
    />
    <path d="M9 12.2L11.2 14.4L15.4 9.8" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const MAP = {
  dashboard: LayoutDashboard,
  inbox: Inbox,
  plus: FilePlus,
  add: Plus,
  edit: Edit3,
  history: History,
  archive: Archive,
  calendar: Calendar,
  bell: Bell,
  settings: Settings,
  workflow: GitBranch,
  users: Users,
  building: Building2,
  template: FileText,
  search: Search,
  sun: Sun,
  moon: Moon,
  menu: Menu,
  logout: LogOut,
  back: ArrowLeft,
  next: ArrowRight,
  prev: ChevronLeft,
  chevRight: ChevronRight,
  check: Check,
  ok: CheckCircle2,
  warn: AlertCircle,
  err: XCircle,
  info: Info,
  qr: QrCode,
  scan: ScanLine,
  download: Download,
  print: Printer,
  eye: Eye,
  maximize: Maximize2,
  upload: Upload,
  fileUp: FileUp,
  send: Send,
  mail: Mail,
  copy: Copy,
  refresh: RefreshCw,
  trash: Trash2,
  close: X,
  clock: Clock,
  shield: ShieldCheck,
  key: KeyRound,
  sliders: Sliders,
  userCheck: UserCheck,
  clipboard: ClipboardCheck,
  home: Home,
  sparkles: Sparkles,
};

export type IconName = keyof typeof MAP;

export const Icon: React.FC<{ name: IconName; size?: number; className?: string }> = ({
  name,
  size = 18,
  className,
}) => {
  const Comp = MAP[name] || FileText;
  return <Comp size={size} className={className} aria-hidden="true" />;
};
