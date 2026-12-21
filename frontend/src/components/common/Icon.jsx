import React from 'react';
import Badge from 'lucide-react/dist/esm/icons/badge.mjs';
import BadgeDollarSign from 'lucide-react/dist/esm/icons/badge-dollar-sign.mjs';
import Bell from 'lucide-react/dist/esm/icons/bell.mjs';
import FileText from 'lucide-react/dist/esm/icons/file-text.mjs';
import BadgeCheck from 'lucide-react/dist/esm/icons/badge-check.mjs';
import Ban from 'lucide-react/dist/esm/icons/ban.mjs';
import BriefcaseBusiness from 'lucide-react/dist/esm/icons/briefcase-business.mjs';
import Building2 from 'lucide-react/dist/esm/icons/building-2.mjs';
import CalendarClock from 'lucide-react/dist/esm/icons/calendar-clock.mjs';
import Camera from 'lucide-react/dist/esm/icons/camera.mjs';
import MapPin from 'lucide-react/dist/esm/icons/map-pin.mjs';
import Check from 'lucide-react/dist/esm/icons/check.mjs';
import ChevronDown from 'lucide-react/dist/esm/icons/chevron-down.mjs';
import ChevronLeft from 'lucide-react/dist/esm/icons/chevron-left.mjs';
import ChevronRight from 'lucide-react/dist/esm/icons/chevron-right.mjs';
import ChevronUp from 'lucide-react/dist/esm/icons/chevron-up.mjs';
import Circle from 'lucide-react/dist/esm/icons/circle.mjs';
import CircleUserRound from 'lucide-react/dist/esm/icons/circle-user-round.mjs';
import ClipboardCheck from 'lucide-react/dist/esm/icons/clipboard-check.mjs';
import Clock3 from 'lucide-react/dist/esm/icons/clock-3.mjs';
import Ellipsis from 'lucide-react/dist/esm/icons/ellipsis.mjs';
import ExternalLink from 'lucide-react/dist/esm/icons/external-link.mjs';
import Home from 'lucide-react/dist/esm/icons/home.mjs';
import ImageIcon from 'lucide-react/dist/esm/icons/image.mjs';
import Info from 'lucide-react/dist/esm/icons/info.mjs';
import LayoutDashboard from 'lucide-react/dist/esm/icons/layout-dashboard.mjs';
import LockKeyhole from 'lucide-react/dist/esm/icons/lock-keyhole.mjs';
import Truck from 'lucide-react/dist/esm/icons/truck.mjs';
import Package from 'lucide-react/dist/esm/icons/package.mjs';
import LogOut from 'lucide-react/dist/esm/icons/log-out.mjs';
import Mail from 'lucide-react/dist/esm/icons/mail.mjs';
import Menu from 'lucide-react/dist/esm/icons/menu.mjs';
import Minus from 'lucide-react/dist/esm/icons/minus.mjs';
import Pencil from 'lucide-react/dist/esm/icons/pencil.mjs';
import Bookmark from 'lucide-react/dist/esm/icons/bookmark.mjs';
import CircleX from 'lucide-react/dist/esm/icons/circle-x.mjs';
import Trash2 from 'lucide-react/dist/esm/icons/trash-2.mjs';
import Phone from 'lucide-react/dist/esm/icons/phone.mjs';
import Plus from 'lucide-react/dist/esm/icons/plus.mjs';
import RefreshCcw from 'lucide-react/dist/esm/icons/refresh-ccw.mjs';
import Save from 'lucide-react/dist/esm/icons/save.mjs';
import Search from 'lucide-react/dist/esm/icons/search.mjs';
import ShieldCheck from 'lucide-react/dist/esm/icons/shield-check.mjs';
import SlidersHorizontal from 'lucide-react/dist/esm/icons/sliders-horizontal.mjs';
import Sparkles from 'lucide-react/dist/esm/icons/sparkles.mjs';
import TriangleAlert from 'lucide-react/dist/esm/icons/triangle-alert.mjs';
import Upload from 'lucide-react/dist/esm/icons/upload.mjs';
import Paperclip from 'lucide-react/dist/esm/icons/paperclip.mjs';
import Copy from 'lucide-react/dist/esm/icons/copy.mjs';
import Download from 'lucide-react/dist/esm/icons/download.mjs';
import Eye from 'lucide-react/dist/esm/icons/eye.mjs';
import Calculator from 'lucide-react/dist/esm/icons/calculator.mjs';
import UserCog from 'lucide-react/dist/esm/icons/user-cog.mjs';
import UserPlus from 'lucide-react/dist/esm/icons/user-plus.mjs';
import Users from 'lucide-react/dist/esm/icons/users.mjs';
import X from 'lucide-react/dist/esm/icons/x.mjs';
import CalendarPlain from 'lucide-react/dist/esm/icons/calendar.mjs';
import CircleDollarSign from 'lucide-react/dist/esm/icons/circle-dollar-sign.mjs';
import List from 'lucide-react/dist/esm/icons/list.mjs';
import Tag from 'lucide-react/dist/esm/icons/tag.mjs';
import UserRound from 'lucide-react/dist/esm/icons/user-round.mjs';

const icons = {
  badge: Badge,
  badgeDollar: BadgeDollarSign,
  bell: Bell,
  fileText: FileText,
  badgeCheck: BadgeCheck,
  briefcase: BriefcaseBusiness,
  building: Building2,
  calendar: CalendarClock,
  camera: Camera,
  image: ImageIcon,
  check: Check,
  chevronDown: ChevronDown,
  chevronLeft: ChevronLeft,
  chevronRight: ChevronRight,
  chevronUp: ChevronUp,
  clipboard: ClipboardCheck,
  clock: Clock3,
  close: X,
  // "void / withdraw", NOT "reject". Added 2026-08-10 because the leave review queue rendered ปฏิเสธ (reject a
  // pending request) and ยกเลิก (void an already-decided one) as two IDENTICAL `close` ✕ glyphs side by side,
  // told apart only by border colour and a tooltip -- owner-reported as confusing.
  ban: Ban,
  moreHorizontal: Ellipsis,
  externalLink: ExternalLink,
  dashboard: LayoutDashboard,
  home: Home,
  info: Info,
  lock: LockKeyhole,
  truck: Truck,
  package: Package,
  logout: LogOut,
  mail: Mail,
  menu: Menu,
  minus: Minus,
  pencil: Pencil,
  bookmark: Bookmark,
  circleX: CircleX,
  trash: Trash2,
  phone: Phone,
  mapPin: MapPin,
  plus: Plus,
  refresh: RefreshCcw,
  save: Save,
  search: Search,
  setting: SlidersHorizontal,
  sparkles: Sparkles,
  shield: ShieldCheck,
  triangleAlert: TriangleAlert,
  upload: Upload,
  paperclip: Paperclip,
  calculator: Calculator,
  copy: Copy,
  download: Download,
  eye: Eye,
  user: CircleUserRound,
  userCog: UserCog,
  userPlus: UserPlus,
  users: Users,
  calendarPlain: CalendarPlain,
  circleDollar: CircleDollarSign,
  list: List,
  tag: Tag,
  userRound: UserRound,
};

export function Icon({ name, size = 18, strokeWidth = 2, ...props }) {
  const Component = icons[name] ?? Circle;
  return <Component aria-hidden="true" focusable="false" size={size} strokeWidth={strokeWidth} {...props} />;
}
