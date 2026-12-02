import { Suspense } from 'react'
import { redirect } from 'next/navigation'

import { getSessionUser } from '@/app/lib/auth/session'
import { resolveSessionDisplayProfile } from '@/app/lib/auth/session-profile'

export const dynamic = 'force-dynamic'

async function ProfileRedirect(): Promise<React.ReactNode> {
  const session = await getSessionUser()

  if (!session) {
    redirect('/login')
  }

  let bapId = session.bapId
  if (!bapId) {
    const display = await resolveSessionDisplayProfile({
      ownerAddress: session.ownerAddress,
      bapId: session.bapId,
      paymentAddress: session.paymentAddress,
    })
    bapId = display.bap_id
  }

  redirect(bapId ? `/bap/${bapId}` : '/')
}

/** Own profile lives at the public `/bap/<id>` page. */
export default function ProfilePage() {
  return (
    <Suspense fallback={null}>
      <ProfileRedirect />
    </Suspense>
  )
}
