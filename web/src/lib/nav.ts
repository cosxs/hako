import {
  ActivityIcon,
  CpuIcon,
  FileStackIcon,
  NetworkIcon,
  ListFilterIcon,
  RouteIcon,
  ScrollTextIcon,
  SettingsIcon,
  WaypointsIcon,
  type LucideIcon,
} from 'lucide-react'

// Sidebar pages in display order.
export type PagePath = '/activity' | '/takeover' | '/policy' | '/endpoints' | '/rules' | '/core' | '/profiles' | '/logs' | '/settings'

type Page = {
  path: PagePath
  label: string
  icon: LucideIcon
}

export const PAGES: Page[] = [
  { path: '/activity', label: '运行状态', icon: ActivityIcon },
  { path: '/takeover', label: '入站配置', icon: RouteIcon },
  { path: '/policy', label: '出站策略', icon: WaypointsIcon },
  { path: '/endpoints', label: '端点配置', icon: NetworkIcon },
  { path: '/rules', label: '路由规则', icon: ListFilterIcon },
  { path: '/core', label: '内核设置', icon: CpuIcon },
  { path: '/profiles', label: '配置文件', icon: FileStackIcon },
  { path: '/logs', label: '运行日志', icon: ScrollTextIcon },
  { path: '/settings', label: '插件设置', icon: SettingsIcon },
]
