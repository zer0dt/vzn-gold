import { ImageResponse } from 'next/og'

import { fetchHydratedOverlayPostByTxid } from '@/app/lib/overlay/hydrate-post'

export async function GET(
  _request: Request,
  props: { params: Promise<{ txid: string }> }
) {
  const params = await props.params
  try {
    const post = await fetchHydratedOverlayPostByTxid(params.txid)

    if (!post) {
      return new Response('Not found', { status: 404 })
    }

    const content = post.content ?? ''
    const contentSnippet =
      content.substring(0, 150) + (content.length > 150 ? '...' : '')

    return new ImageResponse(
      (
        <div
          style={{
            background: 'linear-gradient(to bottom right, #f97316, #fbbf24)',
            width: '100%',
            height: '100%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '40px',
          }}
        >
          <div
            style={{
              background: 'rgba(0, 0, 0, 0.7)',
              padding: '20px',
              borderRadius: '10px',
              maxWidth: '80%',
              textAlign: 'center',
            }}
          >
            <p
              style={{
                fontSize: '32px',
                color: 'white',
                fontFamily: 'Inter',
                lineHeight: '1.4',
              }}
            >
              {contentSnippet}
            </p>
          </div>
        </div>
      ),
      {
        width: 1200,
        height: 630,
      }
    )
  } catch (e) {
    console.error(e)
    return new Response('Error', { status: 500 })
  }
}
