import { ArrowLeft } from "lucide-react"

import BackButton from "@/app/components/BackButton"
import { LeaderboardSkeleton } from "./LeaderboardSkeleton"

export default function LeaderboardLoading() {
  return (
    <div className="w-full max-w-2xl lg:mt-8 mt-8 mx-auto px-4 pb-8">
      <div className="hidden lg:flex items-center gap-3 mb-6">
        <BackButton>
          <ArrowLeft className="h-5 w-5" />
        </BackButton>
        <h1 className="sr-only">Leaderboard</h1>
      </div>

      <LeaderboardSkeleton />
    </div>
  )
}
