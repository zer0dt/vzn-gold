import { redirect } from 'next/navigation'

/** Legacy path — app wallet lives at `/basket`. */
export default async function WalletIndexPage() {
  redirect('/basket')
}
