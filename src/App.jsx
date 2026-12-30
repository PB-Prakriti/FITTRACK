import { BrowserRouter, Routes, Route, Navigate, Outlet, useLocation } from 'react-router-dom'
import { AuthProvider, useAuth } from './auth/AuthContext'
import { Shell } from './components/Layout'
import Dashboard from './pages/Dashboard'
import Workouts from './pages/Workouts'
import Progress from './pages/Progress'
import SettingsPage from './pages/Settings'
import Goals from './pages/Goals'
import Nutrition from './pages/Nutrition'
import College from './pages/College'
import AuthPage from './pages/AuthPage'
import WorkspacePage, { InvitationAcceptancePage } from './pages/Workspace'
import { WorkspaceProvider, useWorkspace } from './workspace/WorkspaceContext'
import { WorkoutCloudProvider } from './workspace/WorkoutCloudContext'
import { PersonalDataProvider } from './personal/PersonalDataContext'

function RoutedPage({Component,eyebrow}) { return <Shell eyebrow={eyebrow}><Component/></Shell> }
function RequireAuth({children}) { const {session,loading,configured}=useAuth(); const location=useLocation(); if(loading)return <main className="auth-loading"><span className="auth-spinner"/>Restoring your FITTRACK session…</main>; if(!configured||!session)return <Navigate to="/login" replace state={{from:location}}/>; return children }
function RequireWorkspace({children}) { const {loading,workspaces}=useWorkspace(); const location=useLocation(); if(loading)return <main className="workspace-loading"><span className="auth-spinner"/>Loading workspace access…</main>; if(!workspaces.length)return <Navigate to="/workspace" replace state={{from:location}}/>; return children }
function ProtectedPage({Component,eyebrow}) { return <RequireAuth><RequireWorkspace><RoutedPage Component={Component} eyebrow={eyebrow}/></RequireWorkspace></RequireAuth> }
function WorkspaceRoute(){return <RequireAuth><RoutedPage Component={WorkspacePage} eyebrow="SHARED WORKSPACE"/></RequireAuth>}
function WorkoutRoutes() {
  const { user } = useAuth()
  const { activeWorkspaceId } = useWorkspace()
  const location = useLocation()
  return <RequireAuth><RequireWorkspace><WorkoutCloudProvider key={(user?.id || '') + ':' + (activeWorkspaceId || '')} pageKey={location.key}><Outlet /></WorkoutCloudProvider></RequireWorkspace></RequireAuth>
}
function AppRoutes() {
  return <Routes>
    <Route path="/login" element={<AuthPage mode="login"/>}/>
    <Route path="/register" element={<AuthPage mode="register"/>}/>
    <Route path="/invite" element={<InvitationAcceptancePage/>}/>
    <Route path="/workspace" element={<WorkspaceRoute/>}/>
    <Route element={<WorkoutRoutes />}>
      <Route path="/" element={<RoutedPage Component={Dashboard} eyebrow="YOUR SPACE"/>}/>
      <Route path="/workouts" element={<RoutedPage Component={Workouts} eyebrow="WORKOUT PLANNER"/>}/>
      <Route path="/progress" element={<RoutedPage Component={Progress} eyebrow="PROGRESS"/>}/>
      <Route path="/college" element={<RoutedPage Component={College} eyebrow="COLLEGE DAY MODE"/>}/>
      <Route path="/settings" element={<RoutedPage Component={SettingsPage} eyebrow="SETTINGS"/>}/>
    </Route>
    <Route path="/goals" element={<ProtectedPage Component={Goals} eyebrow="GOALS"/>}/>
    <Route path="/nutrition" element={<ProtectedPage Component={Nutrition} eyebrow="NUTRITION"/>}/>
    <Route path="*" element={<Navigate to="/" replace/>}/>
  </Routes>
}
function App(){return <AuthProvider><PersonalDataProvider><BrowserRouter><WorkspaceProvider><AppRoutes/></WorkspaceProvider></BrowserRouter></PersonalDataProvider></AuthProvider>}
export default App
