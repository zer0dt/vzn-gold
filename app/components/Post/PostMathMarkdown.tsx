'use client'

import React from 'react'
import ReactMarkdown from 'react-markdown'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import 'katex/dist/katex.min.css'

type PostMathMarkdownProps = {
  content: string
  onLinkClick: (e: React.MouseEvent) => void
}

export default function PostMathMarkdown({
  content,
  onLinkClick,
}: PostMathMarkdownProps) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkMath]}
      rehypePlugins={[rehypeKatex]}
      components={{
        a: ({ node: _node, ...props }) => (
          <a
            {...props}
            className="text-primary hover:underline"
            target="_blank"
            rel="noopener noreferrer"
            onClick={onLinkClick}
          />
        ),
      }}
    >
      {content}
    </ReactMarkdown>
  )
}
