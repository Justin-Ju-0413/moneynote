import { useEffect, useState } from 'react'
import dayjs from 'dayjs'

const localDate = () => dayjs().format('YYYY-MM-DD')

/** Refresh after local midnight, also when a suspended PWA becomes visible. */
export function useToday() {
  const [today, setToday] = useState(localDate)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    function refresh() {
      clearTimeout(timer)
      setToday(localDate())
      const now = dayjs()
      timer = setTimeout(refresh, now.add(1, 'day').startOf('day').diff(now) + 100)
    }
    refresh()
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  return today
}
