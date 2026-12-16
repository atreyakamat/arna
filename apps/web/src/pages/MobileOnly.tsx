import { Button, Card } from '../components/ui'
import { useSession } from '../lib/session'

export default function MobileOnly() {
  const { signOut } = useSession()
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
      <Card className="w-full max-w-sm text-center">
        <h1 className="text-lg font-semibold">Use the Arna mobile app</h1>
        <p className="my-3 text-sm text-slate-500">The web dashboard is for Admin and Super User accounts. Employees use the mobile app.</p>
        <Button variant="secondary" onClick={() => void signOut()}>Sign out</Button>
      </Card>
    </div>
  )
}
