import {
  ActivityIcon,
  CpuIcon,
  FileStackIcon,
  ListFilterIcon,
  RouteIcon,
  ScrollTextIcon,
  SettingsIcon,
  WaypointsIcon,
  type LucideIcon,
} from 'lucide-react'

// Sidebar pages in display order.
export type PagePath = '/activity' | '/takeover' | '/policy' | '/rules' | '/core' | '/profiles' | '/logs' | '/settings'

export type Page = {
  path: PagePath
  label: string
  icon: LucideIcon
}

export const PAGES: Page[] = [
  { path: '/activity', label: '活动', icon: ActivityIcon },
  { path: '/takeover', label: '接管', icon: RouteIcon },
  { path: '/policy', label: '策略', icon: WaypointsIcon },
  { path: '/rules', label: '规则', icon: ListFilterIcon },
  { path: '/core', label: '内核设置', icon: CpuIcon },
  { path: '/profiles', label: '配置文件', icon: FileStackIcon },
  { path: '/logs', label: '日志', icon: ScrollTextIcon },
  { path: '/settings', label: '设置', icon: SettingsIcon },
]
