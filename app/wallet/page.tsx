import { redirect } from 'next/navigation'

/** Legacy path — app wallet lives at `/basket`. */
export default async function WalletIndexPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>
}) {
  const { view } = await searchParams
  if (view === 'tokens' || view === 'details') {
    redirect(`/basket?view=${view}`)
  }
  redirect('/basket')
}
