import { Suspense, lazy } from 'react'
import { Navigate, Outlet, createBrowserRouter, useLocation } from 'react-router'
// Each page is loaded the first time it is opened, so the app starts light.
// After a new version is published an old page file may be gone: reload once to get the new one.
const retry = <T,>(load: () => Promise<T>) => load().catch((e: unknown) => {
  try { if (!sessionStorage.getItem('af-reloaded')) { sessionStorage.setItem('af-reloaded', '1'); window.location.reload() } } catch { /* private mode */ }
  throw e
})
const loaders: (() => Promise<unknown>)[] = []
function page<M, C extends React.ComponentType<never>>(load: () => Promise<M>, pick: (m: M) => C) {
  loaders.push(load)
  return () => retry(load).then((m) => ({ default: pick(m) }))
}
// Once the first screen is up, the other pages are fetched quietly, so moving between them is instant.
const warm = () => window.setTimeout(() => loaders.forEach((l) => void l().catch(() => undefined)), 1200)
if (document.readyState === 'complete') warm(); else window.addEventListener('load', warm, { once: true })
const Guide = lazy(page(() => import('../pages/Guide'), (m) => m.Guide))
import { RouteError } from '../pages/states'
const OperationsPage = lazy(page(() => import('../pages/command/OperationsPage'), (m) => m.OperationsPage))
const ReportsPage = lazy(page(() => import('../pages/reports/ReportsPage'), (m) => m.ReportsPage))
const More = lazy(page(() => import('../pages/More'), (m) => m.More))
const Account = lazy(page(() => import('../pages/Account'), (m) => m.Account))
const Audit = lazy(page(() => import('../pages/Audit'), (m) => m.Audit))
const Inbox = lazy(page(() => import('../pages/messages/Inbox'), (m) => m.Inbox))
const DailyTasks = lazy(page(() => import('../pages/tasks/DailyTasks'), (m) => m.DailyTasks))
const SubscriberTasks = lazy(page(() => import('../pages/tasks/SubscriberTasks'), (m) => m.SubscriberTasks))
const TasksBoard = lazy(page(() => import('../pages/tasks/Board'), (m) => m.TasksBoard))
const LinkPage = lazy(page(() => import('../pages/tasks/LinkPage'), (m) => m.LinkPage))
const MyTasks = lazy(page(() => import('../pages/tasks/MyTasks'), (m) => m.MyTasks))
const TaskSettings = lazy(page(() => import('../pages/tasks/Settings'), (m) => m.TaskSettings))
const PersonPay = lazy(page(() => import('../pages/payroll/PersonPay'), (m) => m.PersonPay))
const BatchPage = lazy(page(() => import('../pages/payroll/BatchPage'), (m) => m.BatchPage))
const Extras = lazy(page(() => import('../pages/payroll/Extras'), (m) => m.Extras))

const MyPay = lazy(page(() => import('../pages/payroll/MyPay'), (m) => m.MyPay))
const PayrollHome = lazy(page(() => import('../pages/payroll/PayrollHome'), (m) => m.PayrollHome))
const PayrollSettings = lazy(page(() => import('../pages/payroll/SettingsPage'), (m) => m.PayrollSettings))
const SealWorkPage = lazy(page(() => import('../pages/tasks/SealWorkPage'), (m) => m.SealWorkPage))
const DistributionEntryPage = lazy(page(() => import('../pages/distribution/DistributionPage'), (m) => m.DistributionEntryPage))
const DistributionReportPage = lazy(page(() => import('../pages/distribution/DistributionReportPage'), (m) => m.DistributionReportPage))
const DistributionHistoryPage = lazy(page(() => import('../pages/distribution/DistributionHistoryPage'), (m) => m.DistributionHistoryPage))
const SealIssuePage = lazy(page(() => import('../pages/seals/IssuePage'), (m) => m.SealIssuePage))
const SealLogPage = lazy(page(() => import('../pages/seals/LogPage'), (m) => m.SealLogPage))
const SealRecentPage = lazy(page(() => import('../pages/seals/RecentPage'), (m) => m.SealRecentPage))
const SealUnrecordedPage = lazy(page(() => import('../pages/seals/UnrecordedPage'), (m) => m.SealUnrecordedPage))
const SealLedger = lazy(page(() => import('../pages/seals/repo'), (m) => m.SealLedger))
const Board = lazy(page(() => import('../pages/attendance/Board'), (m) => m.Board))
const GenerationEntryPage = lazy(page(() => import('../pages/generation/GenerationPage'), (m) => m.GenerationEntryPage))
const GenerationReportPage = lazy(page(() => import('../pages/generation/GenerationReportPage'), (m) => m.GenerationReportPage))
const MyAttendance = lazy(page(() => import('../pages/attendance/MyAttendance'), (m) => m.MyAttendance))
const Points = lazy(page(() => import('../pages/attendance/Points'), (m) => m.Points))
const Scan = lazy(page(() => import('../pages/attendance/Scan'), (m) => m.Scan))
const BranchDetail = lazy(page(() => import('../pages/BranchDetail'), (m) => m.BranchDetail))
const BranchSettings = lazy(page(() => import('../pages/BranchSettings'), (m) => m.BranchSettings))
const SystemSettings = lazy(page(() => import('../pages/settings/SystemSettings'), (m) => m.SystemSettings))
const BranchTeam = lazy(page(() => import('../pages/BranchTeam'), (m) => m.BranchTeam))
const Branches = lazy(page(() => import('../pages/Branches'), (m) => m.Branches))
const EmployeeFile = lazy(page(() => import('../pages/EmployeeFile'), (m) => m.EmployeeFile))
const SheetsPage = lazy(page(() => import('../pages/payroll/SheetsPage'), (m) => m.SheetsPage))
import { ForcedPasswordChange } from '../pages/ChangePassword'
const Home = lazy(page(() => import('../pages/Home'), (m) => m.Home))
import { Login } from '../pages/Login'
const Permissions = lazy(page(() => import('../pages/Permissions'), (m) => m.Permissions))
const Users = lazy(page(() => import('../pages/Users'), (m) => m.Users))
const MyRequests = lazy(page(() => import('../pages/self/MyRequests'), (m) => m.MyRequests))
const MyDocuments = lazy(page(() => import('../pages/self/MyDocuments'), (m) => m.MyDocuments))
const Approvals = lazy(page(() => import('../pages/self/Approvals'), (m) => m.Approvals))
const AttendanceMatrix = lazy(page(() => import('../pages/attendance/Matrix'), (m) => m.AttendanceMatrix))
const OrgChart = lazy(page(() => import('../pages/OrgChart'), (m) => m.OrgChart))
const NotificationsPage = lazy(page(() => import('../pages/Notifications'), (m) => m.NotificationsPage))
const RequestDocument = lazy(page(() => import('../pages/self/RequestDocument'), (m) => m.RequestDocument))
import { AppShell } from './AppShell'
import { can, useAuth, useUser, isFull } from './auth'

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
  if (user.role?.key === 'branch_manager' && (can(user, 'permissions.branch_manage') || can(user, 'users.manage'))) return <BranchSettings />
  return <SystemSettings />
}

function ExecutiveGate({ children }: { children: React.ReactNode }) {
  const user = useUser()
  return user.role?.key === 'management' || isFull(user) ? <>{children}</> : <Navigate to="/" replace />
}

function BranchTeamGate() {
  const user = useUser()
  return user.role?.key === 'branch_manager' && user.branch ? <BranchTeam /> : <Navigate to="/" replace />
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
          { path: 'org-chart', element: <Need permission="employees.view"><OrgChart /></Need> },
          { path: 'users', element: <Need permission="users.view"><Users /></Need> },
          { path: 'settings', element: <BranchSettingsGate /> },
          { path: 'team', element: <BranchTeamGate /> },
          { path: 'operations', element: <ExecutiveGate><OperationsPage /></ExecutiveGate> },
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
          { path: 'requests', element: <MyRequests /> },
          { path: 'notifications', element: <NotificationsPage /> },
          { path: 'approvals', element: <Approvals /> },
          { path: 'my-documents', element: <MyDocuments /> },
          { path: 'requests/:id/document', element: <RequestDocument /> },
          { path: 'payroll', element: <NeedAny permissions={['payroll.view', 'payroll.manage']}><PayrollHome /></NeedAny> },
          { path: 'payroll/extras', element: <Need permission="payroll.manage"><Extras /></Need> },
          { path: 'payroll/settings', element: <Need permission="payroll.manage"><PayrollSettings /></Need> },
          { path: 'payroll/:id/sheets', element: <NeedAny permissions={['payroll.view', 'payroll.manage']}><SheetsPage /></NeedAny> },
          { path: 'payroll/:id/people/:user', element: <NeedAny permissions={['payroll.view', 'payroll.manage']}><PersonPay /></NeedAny> },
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
          { path: 'attendance/matrix', element: <Need permission="attendance.view"><AttendanceMatrix /></Need> },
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
