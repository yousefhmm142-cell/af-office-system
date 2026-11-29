import { Suspense, lazy } from 'react'
import { Navigate, Outlet, createBrowserRouter, useLocation } from 'react-router'
// Each page is loaded the first time it is opened, so the app starts light.
// After a new version is published an old page file may be gone: reload once to get the new one.
const retry = <T,>(load: () => Promise<T>) => load().catch((e: unknown) => {
  try { if (!sessionStorage.getItem('af-reloaded')) { sessionStorage.setItem('af-reloaded', '1'); window.location.reload() } } catch { /* private mode */ }
  throw e
})
const Guide = lazy(() => retry(() => import('../pages/Guide')).then((m) => ({ default: m.Guide })))
import { RouteError } from '../pages/states'
const ReportsPage = lazy(() => retry(() => import('../pages/reports/ReportsPage')).then((m) => ({ default: m.ReportsPage })))
const More = lazy(() => retry(() => import('../pages/More')).then((m) => ({ default: m.More })))
const Account = lazy(() => retry(() => import('../pages/Account')).then((m) => ({ default: m.Account })))
const Audit = lazy(() => retry(() => import('../pages/Audit')).then((m) => ({ default: m.Audit })))
const Inbox = lazy(() => retry(() => import('../pages/messages/Inbox')).then((m) => ({ default: m.Inbox })))
const DailyTasks = lazy(() => retry(() => import('../pages/tasks/DailyTasks')).then((m) => ({ default: m.DailyTasks })))
const SubscriberTasks = lazy(() => retry(() => import('../pages/tasks/SubscriberTasks')).then((m) => ({ default: m.SubscriberTasks })))
const TasksBoard = lazy(() => retry(() => import('../pages/tasks/Board')).then((m) => ({ default: m.TasksBoard })))
const LinkPage = lazy(() => retry(() => import('../pages/tasks/LinkPage')).then((m) => ({ default: m.LinkPage })))
const MyTasks = lazy(() => retry(() => import('../pages/tasks/MyTasks')).then((m) => ({ default: m.MyTasks })))
const TaskSettings = lazy(() => retry(() => import('../pages/tasks/Settings')).then((m) => ({ default: m.TaskSettings })))
const BatchPage = lazy(() => retry(() => import('../pages/payroll/BatchPage')).then((m) => ({ default: m.BatchPage })))
const Extras = lazy(() => retry(() => import('../pages/payroll/Extras')).then((m) => ({ default: m.Extras })))

const MyPay = lazy(() => retry(() => import('../pages/payroll/MyPay')).then((m) => ({ default: m.MyPay })))
const PayrollHome = lazy(() => retry(() => import('../pages/payroll/PayrollHome')).then((m) => ({ default: m.PayrollHome })))
const PayrollSettings = lazy(() => retry(() => import('../pages/payroll/SettingsPage')).then((m) => ({ default: m.PayrollSettings })))
const SealWorkPage = lazy(() => retry(() => import('../pages/tasks/SealWorkPage')).then((m) => ({ default: m.SealWorkPage })))
const DistributionEntryPage = lazy(() => retry(() => import('../pages/distribution/DistributionPage')).then((m) => ({ default: m.DistributionEntryPage })))
const DistributionReportPage = lazy(() => retry(() => import('../pages/distribution/DistributionReportPage')).then((m) => ({ default: m.DistributionReportPage })))
const DistributionHistoryPage = lazy(() => retry(() => import('../pages/distribution/DistributionHistoryPage')).then((m) => ({ default: m.DistributionHistoryPage })))
const SealIssuePage = lazy(() => retry(() => import('../pages/seals/IssuePage')).then((m) => ({ default: m.SealIssuePage })))
const SealLogPage = lazy(() => retry(() => import('../pages/seals/LogPage')).then((m) => ({ default: m.SealLogPage })))
const SealRecentPage = lazy(() => retry(() => import('../pages/seals/RecentPage')).then((m) => ({ default: m.SealRecentPage })))
const SealUnrecordedPage = lazy(() => retry(() => import('../pages/seals/UnrecordedPage')).then((m) => ({ default: m.SealUnrecordedPage })))
const SealLedger = lazy(() => retry(() => import('../pages/seals/repo')).then((m) => ({ default: m.SealLedger })))
const Board = lazy(() => retry(() => import('../pages/attendance/Board')).then((m) => ({ default: m.Board })))
const GenerationEntryPage = lazy(() => retry(() => import('../pages/generation/GenerationPage')).then((m) => ({ default: m.GenerationEntryPage })))
const GenerationReportPage = lazy(() => retry(() => import('../pages/generation/GenerationReportPage')).then((m) => ({ default: m.GenerationReportPage })))
const MyAttendance = lazy(() => retry(() => import('../pages/attendance/MyAttendance')).then((m) => ({ default: m.MyAttendance })))
const Points = lazy(() => retry(() => import('../pages/attendance/Points')).then((m) => ({ default: m.Points })))
const Scan = lazy(() => retry(() => import('../pages/attendance/Scan')).then((m) => ({ default: m.Scan })))
const BranchDetail = lazy(() => retry(() => import('../pages/BranchDetail')).then((m) => ({ default: m.BranchDetail })))
const BranchSettings = lazy(() => retry(() => import('../pages/BranchSettings')).then((m) => ({ default: m.BranchSettings })))
const Branches = lazy(() => retry(() => import('../pages/Branches')).then((m) => ({ default: m.Branches })))
const EmployeeFile = lazy(() => retry(() => import('../pages/EmployeeFile')).then((m) => ({ default: m.EmployeeFile })))
const SheetsPage = lazy(() => retry(() => import('../pages/payroll/SheetsPage')).then((m) => ({ default: m.SheetsPage })))
import { ForcedPasswordChange } from '../pages/ChangePassword'
const Home = lazy(() => retry(() => import('../pages/Home')).then((m) => ({ default: m.Home })))
import { Login } from '../pages/Login'
const Permissions = lazy(() => retry(() => import('../pages/Permissions')).then((m) => ({ default: m.Permissions })))
const Users = lazy(() => retry(() => import('../pages/Users')).then((m) => ({ default: m.Users })))
import { AppShell } from './AppShell'
import { can, useAuth, useUser } from './auth'

function Splash() {
  return <div className="splash" role="status" aria-label="جارٍ التحميل"><span className="spinner" aria-hidden="true" /></div>
}

/** Signed out → login (or first setup); temporary password → choose your own first. */
function Gate() {
  const { state } = useAuth()
  const { pathname } = useLocation()
  if (state.status === 'loading') return <Splash />
  if (state.status !== 'signed_in') return <Login />
  if (state.user.must_change_password) return <ForcedPasswordChange />
  if (state.user.needs_profile_completion && pathname !== "/me") return <Navigate to="/me" replace />
  return <Suspense fallback={<Splash />}><Outlet /></Suspense>
}

function Need({ permission, children }: { permission: string; children: React.ReactNode }) {
  const user = useUser()
  return can(user, permission) ? <>{children}</> : <Navigate to="/" replace />
}

function NeedAny({ permissions, children }: { permissions: string[]; children: React.ReactNode }) {
  const user = useUser()
  return permissions.some((p) => can(user, p)) ? <>{children}</> : <Navigate to="/" replace />
}

function BranchSettingsGate() {
  const user = useUser()
  return user.role?.key === 'branch_manager' && (can(user, 'permissions.branch_manage') || can(user, 'users.manage'))
    ? <BranchSettings />
    : <Navigate to="/" replace />
}

export const router = createBrowserRouter([
  // A technician's private task link: opens without signing in.
  { path: 't/:token', element: <Suspense fallback={<Splash />}><LinkPage /></Suspense>, errorElement: <RouteError /> },
  {
    element: <Gate />,
    errorElement: <RouteError />,
    children: [
      { path: 'a/:code', element: <Scan /> },
      {
        element: <AppShell />,
        children: [
          { index: true, element: <Home /> },
          { path: 'branches', element: <Need permission="branches.view"><Branches /></Need> },
          { path: 'branches/:id', element: <Need permission="branches.view"><BranchDetail /></Need> },
          { path: 'users', element: <Need permission="users.view"><Users /></Need> },
          { path: 'settings', element: <BranchSettingsGate /> },
          { path: 'permissions', element: <Need permission="permissions.manage"><Permissions /></Need> },
          { path: 'audit', element: <Need permission="audit.view"><Audit /></Need> },
          { path: 'account', element: <Account /> },
          { path: 'more', element: <More /> },
          { path: 'guide', element: <Guide /> },
          { path: 'reports', element: <NeedAny permissions={['permissions.branch_manage', 'generation.view', 'tasks.view']}><ReportsPage /></NeedAny> },
          { path: 'me', element: <EmployeeFile /> },
          { path: 'attendance/me', element: <MyAttendance /> },
          { path: 'my-tasks', element: <MyTasks /> },
          { path: 'tasks', element: <NeedAny permissions={['tasks.view', 'tasks.manage']}><TasksBoard /></NeedAny> },
          { path: 'subscriber', element: <NeedAny permissions={['tasks.view', 'tasks.manage']}><SubscriberTasks /></NeedAny> },
          { path: 'tasks/seal-work', element: <Need permission="seals.view"><SealWorkPage /></Need> },
          { path: 'my-attendance', element: <Navigate to="/attendance/me" replace /> },
          { path: 'tasks/daily', element: <NeedAny permissions={['tasks.view', 'tasks.manage']}><DailyTasks /></NeedAny> },
          { path: 'tasks/settings', element: <Need permission="tasks.manage"><TaskSettings /></Need> },
          { path: 'messages', element: <Inbox /> },
          { path: 'messages/:id', element: <Inbox /> },
          { path: 'leaves', element: <Navigate replace to="/messages?folder=leaves" /> },
          { path: 'my-pay', element: <MyPay /> },
          { path: 'payroll', element: <NeedAny permissions={['payroll.view', 'payroll.manage']}><PayrollHome /></NeedAny> },
          { path: 'payroll/extras', element: <Need permission="payroll.manage"><Extras /></Need> },
          { path: 'payroll/settings', element: <Need permission="payroll.manage"><PayrollSettings /></Need> },
          { path: 'payroll/:id/sheets', element: <NeedAny permissions={['payroll.view', 'payroll.manage']}><SheetsPage /></NeedAny> },
          { path: 'payroll/:id', element: <NeedAny permissions={['payroll.view', 'payroll.manage']}><BatchPage /></NeedAny> },
          { path: 'distribution', element: <Need permission="distribution.view"><DistributionReportPage /></Need> },
          { path: 'distribution/history', element: <Need permission="distribution.view"><DistributionHistoryPage /></Need> },
          { path: 'distribution/:date', element: <Need permission="distribution.view"><DistributionReportPage /></Need> },
          { path: 'seals', element: <Need permission="seals.manage"><SealLedger><Outlet /></SealLedger></Need>, children: [
            { index: true, element: <SealIssuePage /> },
            { path: 'recent', element: <SealRecentPage /> },
            { path: 'unrecorded', element: <SealUnrecordedPage /> },
            { path: 'log', element: <SealLogPage /> },
          ] },
          { path: 'attendance', element: <Need permission="attendance.view"><Board /></Need> },
          { path: 'generation', element: <Need permission="generation.view"><GenerationReportPage /></Need> },
          { path: 'generation/:date', element: <Need permission="generation.view"><GenerationReportPage /></Need> },
          { path: 'entry/:date', element: <Need permission="generation.fill"><GenerationEntryPage /></Need> },
          { path: 'sheet', element: <Need permission="distribution.fill"><DistributionEntryPage /></Need> },
          { path: 'sheet/:date', element: <Need permission="distribution.fill"><DistributionEntryPage /></Need> },
          { path: 'distribution/entry/:date', element: <Need permission="distribution.fill"><DistributionEntryPage /></Need> },
          { path: 'attendance/points', element: <Need permission="attendance.points"><Points /></Need> },
          { path: 'employees/:id', element: <EmployeeFile /> },
          { path: '*', element: <Navigate to="/" replace /> },
        ],
      },
    ],
  },
])
