"use client"

import { bananaBlocksTxUrl } from "@/app/lib/explorer"

type TxPageTitleProps = {
  txid: string
}

export default function TxPageTitle({ txid }: TxPageTitleProps) {
  const truncatedTxid = `${txid.slice(0, 6)}...${txid.slice(-6)}`
  const explorerUrl = bananaBlocksTxUrl(txid)

  return (
    <h1 className="font-mono text-xs font-semibold tracking-[0.08em]">
      <a
        href={explorerUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="vzn-liquid-glass-btn inline-flex items-center rounded-full px-3.5 py-1.5 text-foreground hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/45"
        title="Open transaction on BananaBlocks"
        aria-label="Open transaction on BananaBlocks"
      >
        {truncatedTxid}
      </a>
    </h1>
  )
}
