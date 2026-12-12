import { Link } from 'react-router-dom'
import { PageHeader } from '@/components/layout/PageHeader'
import { useLedger } from '@/components/layout/ledger-context'
import { ImportFlow } from '@/components/settings/ImportFlow'
import { ImportManager } from '@/components/settings/ImportManager'
export default function ReviewPage() {
  const { counts } = useLedger()
  return <>
    <PageHeader title="核对" period />
    <div className="gutter space-y-5">
      <h2>待核对 {counts.total}</h2>
      <Link className="nav-row" to="/history?dedup=1">疑似重复 · {counts.duplicates} 组</Link>
      <Link className="nav-row" to="/ai-workspace">分类与异常 · {counts.suggestions} 项</Link>
      <h2>导入草稿与历史</h2>
      <ImportFlow>{flow => <ImportManager busy={flow.isImporting} onResume={flow.resume} />}</ImportFlow>
      {!counts.drafts && <p className="text-sm text-text-muted">没有待处理的草稿。使用上方导入按钮核对新账单。</p>}
    </div>
  </>
}
