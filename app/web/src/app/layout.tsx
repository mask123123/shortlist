import './style.css'
import '../shortlist.css'
import '../dashboard.css'
export const metadata = {
  title: 'Shortlist · 申请工作台',
  description: '在同一处管理选校、材料和申请进度',
  icons: { icon: '/art/logo.svg' },
}
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  )
}
