import { redirect } from 'next/navigation'

import { getSessionUser } from '@/app/lib/auth/session'
import { resolveSessionDisplayProfile } from '@/app/lib/auth/session-profile'

/** Own profile lives at the public `/bap/<id>` page. */
export default async function ProfilePage() {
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
