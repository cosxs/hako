import { lazyRouteComponent } from '@tanstack/react-router'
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
} from 'lucide-react'

// Navigation and routes share one list. Only loaders are imported at startup.
export const PAGES = [
  { path: '/activity', label: '运行状态', icon: ActivityIcon, component: lazyRouteComponent(() => import('@/pages/activity'), 'ActivityPage') },
  { path: '/takeover', label: '入站配置', icon: RouteIcon, component: lazyRouteComponent(() => import('@/pages/takeover'), 'TakeoverPage') },
  { path: '/policy', label: '出站策略', icon: WaypointsIcon, component: lazyRouteComponent(() => import('@/pages/policy'), 'PolicyPage') },
  { path: '/endpoints', label: '端点配置', icon: NetworkIcon, component: lazyRouteComponent(() => import('@/pages/endpoints'), 'EndpointsPage') },
  { path: '/rules', label: '路由规则', icon: ListFilterIcon, component: lazyRouteComponent(() => import('@/pages/rules'), 'RulesPage') },
  { path: '/core', label: '内核设置', icon: CpuIcon, component: lazyRouteComponent(() => import('@/pages/core'), 'CorePage') },
  { path: '/profiles', label: '配置文件', icon: FileStackIcon, component: lazyRouteComponent(() => import('@/pages/profiles'), 'ProfilesPage') },
  { path: '/logs', label: '运行日志', icon: ScrollTextIcon, component: lazyRouteComponent(() => import('@/pages/logs'), 'LogsPage') },
  { path: '/settings', label: '插件设置', icon: SettingsIcon, component: lazyRouteComponent(() => import('@/pages/settings'), 'SettingsPage') },
] as const
