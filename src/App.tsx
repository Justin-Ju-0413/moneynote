import { lazy, Suspense, useLayoutEffect } from 'react'
import { Routes, Route, useLocation } from 'react-router-dom'
import { AppShell } from '@/components/layout/AppShell'
import { ToastProvider } from '@/components/ui/Toast'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { UpdatePrompt } from '@/components/ui/UpdatePrompt'

// 路由级懒加载：把 recharts(统计页)/表格解析器(设置页)等拆出首屏 bundle
const HomePage = lazy(() => import('@/pages/HomePage').then((m) => ({ default: m.HomePage })))
const ReviewPage = lazy(() => import('@/pages/ReviewPage'))
const StatsPage = lazy(() => import('@/pages/StatsPage').then((m) => ({ default: m.StatsPage })))
const HistoryPage = lazy(() => import('@/pages/HistoryPage').then((m) => ({ default: m.HistoryPage })))
const BudgetPage = lazy(() => import('@/pages/BudgetPage').then((m) => ({ default: m.BudgetPage })))
const AIWorkspacePage = lazy(() => import('@/pages/AIWorkspacePage').then((m) => ({ default: m.AIWorkspacePage })))
const SettingsPage = lazy(() => import('@/pages/SettingsPage').then((m) => ({ default: m.SettingsPage })))

const PageFallback = (
  <div className="flex items-center justify-center min-h-[60vh]">
    <span className="text-xs text-text-muted">加载中…</span>
  </div>
)

function AnimatedRoutes() {
  const location = useLocation()
  // A departing route must not push the next page below the viewport.
  useLayoutEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' })
  }, [location.pathname])

  return (
    <div key={location.pathname} className="motion-safe:animate-fade-in">
      <Suspense fallback={PageFallback}>
        <Routes location={location}>
          <Route path="/" element={<HomePage />} />
          <Route path="/review" element={<ReviewPage />} />
          <Route path="/stats" element={<StatsPage />} />
          <Route path="/history" element={<HistoryPage />} />
          <Route path="/budget" element={<BudgetPage />} />
          <Route path="/ai-workspace" element={<AIWorkspacePage />} />
          <Route path="/settings" element={<SettingsPage />} />
        </Routes>
      </Suspense>
    </div>
  )
}

export default function App() {
  return (
    <ToastProvider>
      <AppShell>
        <ErrorBoundary>
          <AnimatedRoutes />
        </ErrorBoundary>
      </AppShell>
      <UpdatePrompt />
    </ToastProvider>
  )
}
