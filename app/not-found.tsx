'use client'

import { redirect } from 'next/navigation'

// Only redirect when the missing-route boundary is actually rendered.
export default function NotFound() {
  redirect('/')
}
