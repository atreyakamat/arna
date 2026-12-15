import { Empty, PageHeader } from '../components/ui'

export default function Placeholder({ title }: { title: string }) {
  return (
    <>
      <PageHeader title={title} />
      <Empty title="Coming in a later increment" />
    </>
  )
}
