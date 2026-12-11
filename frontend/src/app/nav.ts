import { Network, FileBarChart, FileText, FolderOpen, Inbox, Building2, CalendarCheck2, ClipboardCheck, ClipboardList, ListTodo, History, House, IdCard, KeyRound, Mail, Settings, UserRound, Users, UsersRound, Wallet, WalletCards, Zap, LayoutGrid, Stamp } from 'lucide-react'
import { t } from '../lib/i18n'
import type { User } from '../api/types'
import { can, scopeOf } from './auth'

export interface NavItem { to: string; label: string; icon: typeof House }

export function navFor(user: User): NavItem[] {
  const items: NavItem[] = [{ to: '/', label: t('الرئيسية'), icon: House }]
  if (user.branch && user.modules?.includes('tasks') && user.field_worker) items.push({ to: '/my-tasks', label: t('مهامي'), icon: ListTodo })
  if (user.branch && user.modules?.includes('attendance')) items.push({ to: '/attendance/me', label: t('حضوري'), icon: CalendarCheck2 })
  if (user.role?.key === 'management' || user.role?.key === 'super_admin') items.push({ to: '/operations', label: t('التوليد والتوزيع'), icon: Zap })
  items.push({ to: '/messages', label: t('المراسلات'), icon: Mail })
  // Personal pay and file only for people who have an employee record.
  if (user.status) items.push({ to: '/requests', label: t('طلباتي'), icon: FileText }, { to: '/my-pay', label: t('رواتبي'), icon: Wallet }, { to: '/me', label: t('ملفي'), icon: IdCard }, { to: '/my-documents', label: t('مستنداتي'), icon: FolderOpen })
  const manager = user.role?.key === 'branch_manager'
  // Whoever decides on something (leaves, requests, payslip notes, pay batches) gets one box for all of it.
  if (['leaves.decide', 'leaves.final', 'payroll.approve', 'payroll.manage', 'attendance.manage'].some((p) => can(user, p))) items.push({ to: '/approvals', label: t('صندوق الاعتماد'), icon: Inbox })
  if (can(user, 'tasks.view') || can(user, 'tasks.manage')) items.push({ to: '/tasks', label: manager ? t('المهام') : t('المهام الميدانية'), icon: ClipboardList })
  if (can(user, 'payroll.view') || can(user, 'payroll.manage')) items.push({ to: '/payroll', label: t('الرواتب'), icon: WalletCards })
  if (can(user, 'attendance.view')) items.push({ to: '/attendance', label: scopeOf(user, 'attendance.view') === 'all' ? t('حضور الفروع') : manager ? t('الحضور') : t('الحضور والانصراف'), icon: ClipboardCheck })
  if (user.branch && can(user, 'generation.view') && user.modules?.includes('generation')) items.push({ to: '/generation', label: t('التوليد'), icon: Zap })
  if (user.branch && can(user, 'distribution.view') && user.modules?.includes('distribution')) items.push({ to: '/distribution', label: t('التوزيع'), icon: LayoutGrid })
  if (user.branch && can(user, 'seals.manage') && user.modules?.includes('seals')) items.push({ to: '/seals', label: t('الأختام'), icon: Stamp })
  if (user.branch && can(user, 'seals.view') && user.modules?.includes('seals')) items.push({ to: '/tasks/seal-work', label: t('كشف أعمال الأختام'), icon: ClipboardList })
  // Weekly and monthly reports of the branch (generation, distribution, tasks, attendance).
  if (user.branch && (can(user, 'permissions.branch_manage') || can(user, 'generation.view') || can(user, 'tasks.view'))) items.push({ to: '/reports', label: t('التقارير'), icon: FileBarChart })
  if (can(user, 'branches.view')) items.push({ to: '/branches', label: t('الفروع'), icon: Building2 })
  if (can(user, 'employees.view') && !manager) items.push({ to: '/org-chart', label: t('الهيكل التنظيمي'), icon: Network })
  if (can(user, 'users.view')) items.push({ to: '/users', label: t('الموظفين'), icon: Users })
  if (manager && user.branch) items.push({ to: '/team', label: t('فريق الفرع'), icon: UsersRound })
  if (can(user, 'permissions.manage')) items.push({ to: '/permissions', label: t('الصلاحيات'), icon: KeyRound })
  if (user.role?.key === 'branch_manager' && (can(user, 'users.manage') || can(user, 'permissions.branch_manage'))) items.push({ to: '/settings', label: t('الإعدادات'), icon: Settings })
  else if (can(user, 'attendance.policy') || can(user, 'holidays.manage') || can(user, 'leaves.decide') || user.role?.key === 'management') items.push({ to: '/settings', label: t('الإعدادات'), icon: Settings })
  if (can(user, 'audit.view')) items.push({ to: '/audit', label: t('سجل الحركات'), icon: History })
  items.push({ to: '/account', label: t('حسابي'), icon: UserRound })
  return items
}
