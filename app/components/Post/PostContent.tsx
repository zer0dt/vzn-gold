import React, { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import ReactMarkdown from 'react-markdown';
import dynamic from 'next/dynamic';

import { components as tweetComponents, tweetEmbedClassName } from '../embeds/X/tweet-components'; // Assuming path
import { LazyYouTubeEmbed, LazyDexScreenerEmbed } from './LazyEmbeds';
import {
  TWITTER_PATTERN,
  YOUTUBE_PATTERN,
  DEXSCREENER_PATTERN,
  extractGenericLinkUrls,
  extractTweetId,
  stripEmbeddedUrls,
} from './postUtils';
import type { PostProps } from './postTypes';
// NFT listing feature removed

const CHARACTER_LIMIT = 280; // X/Twitter-like limit
const MATH_DELIM_PATTERN = /\$\$[\s\S]+?\$\$|\$[^$\n]+\$|\\\(|\\\[/;

const DynamicPostMathMarkdown = dynamic(() => import('./PostMathMarkdown'), {
  ssr: false,
});

const DynamicSafeTweet = dynamic(
  () => import('../embeds/X/SafeTweet').then((mod) => mod.SafeTweet),
  { ssr: false }
);

// Dynamic import for LinkCard
const DynamicLinkCard = dynamic(() => import('../LinkCard'), { // Assuming path
  loading: () => (
    <div className="block border rounded-lg overflow-hidden animate-pulse mt-2">
      <div className="p-4">
        <div className="h-5 w-3/4 bg-muted mb-2 rounded" />
        <div className="h-4 w-full bg-muted/50 mb-2 rounded" />
        <div className="flex justify-end">
          <div className="h-3 w-24 bg-muted/30 rounded" />
        </div>
      </div>
    </div>
  ),
  ssr: false
});


type PostContentProps = {
  post: PostProps['post'];
};

/**
 * Renders the main content of the post, including formatted text (Markdown),
 * and embeds for Twitter, YouTube, DexScreener, NFT listings, and generic links.
 */
export const PostContent = React.memo(({ post }: PostContentProps) => {
  const router = useRouter();
  const [isExpanded, setIsExpanded] = useState(false);
  
  const content = post.content || '';
  // Strip any legacy NFT listing comments from content
  const cleanContent = useMemo(() => {
    return content.replace(/<!-- NFT_LISTING:.*? -->/g, '').trim();
  }, [content]);

  // Memoize extracted embed URLs and Tweet ID using clean content
  const { twitterUrl, youtubeUrl, dexscreenerUrl, linkUrls } = useMemo(() => {
    // Explicitly type the results of Array.from
    const twitterMatches = Array.from(cleanContent.matchAll(TWITTER_PATTERN)) as RegExpMatchArray[];
    const youtubeMatches = Array.from(cleanContent.matchAll(YOUTUBE_PATTERN)) as RegExpMatchArray[];
    const dexscreenerMatches = Array.from(cleanContent.matchAll(DEXSCREENER_PATTERN)) as RegExpMatchArray[];

    const twitterMatch = twitterMatches[0] || null;
    const youtubeMatch = youtubeMatches[0] || null;
    const dexscreenerMatch = dexscreenerMatches[0] || null;

    return {
      twitterUrl: twitterMatch?.[0]?.split('?')[0] ?? null, // Add null checks
      youtubeUrl: youtubeMatch?.[0]?.split('&')[0] ?? null, // Add null checks
      dexscreenerUrl: dexscreenerMatch?.[0]?.split('?')[0] ?? null, // Add null checks
      linkUrls: extractGenericLinkUrls(cleanContent),
    };
  }, [cleanContent]);

  const tweetId = useMemo(() => extractTweetId(twitterUrl), [twitterUrl]);

  const textContent = useMemo(() => stripEmbeddedUrls(cleanContent), [cleanContent]);

  const displayContent = useMemo(() => {
    const trimmedContent = textContent.trim();
    const shouldTruncate = trimmedContent.length > CHARACTER_LIMIT && !isExpanded;
    
    if (shouldTruncate) {
      // Find a good place to cut off (try to avoid cutting mid-word)
      let cutPoint = CHARACTER_LIMIT;
      const substring = trimmedContent.substring(0, cutPoint);
      const lastSpace = substring.lastIndexOf(' ');
      
      // If we find a space within 20 characters of our limit, use that
      if (lastSpace > CHARACTER_LIMIT - 20) {
        cutPoint = lastSpace;
      }
      
      return trimmedContent.substring(0, cutPoint) + '...';
    }
    
    return trimmedContent;
  }, [isExpanded, textContent]);

  const shouldShowToggle = textContent.trim().length > CHARACTER_LIMIT;

  const handleContentClick = () => {
    router.push(`/tx/${post.txid}`);
  };

  const stopPropagation = (e: React.MouseEvent) => {
    e.stopPropagation();
  };

  const handleToggleExpand = (e: React.MouseEvent) => {
    e.stopPropagation();
    setIsExpanded(!isExpanded);
  };

  const hasMathSyntax = useMemo(
    () => Boolean(displayContent && MATH_DELIM_PATTERN.test(displayContent)),
    [displayContent]
  );

  return (
    <div
      onClick={handleContentClick}
      className="relative z-[1] cursor-pointer break-words overflow-wrap-anywhere text-[15px] leading-6 font-post-sans"
    >
      {/* Render original text content with links via Markdown (load KaTeX only when math is present) */}
      {displayContent &&
        (hasMathSyntax ? (
          <DynamicPostMathMarkdown
            content={displayContent}
            onLinkClick={stopPropagation}
          />
        ) : (
          <ReactMarkdown
            components={{
              a: ({ node: _node, ...props }) => (
                <a
                  {...props}
                  className="text-primary hover:underline"
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={stopPropagation}
                />
              ),
            }}
          >
            {displayContent}
          </ReactMarkdown>
        ))}

      {/* Show more/less toggle */}
      {shouldShowToggle && (
        <button
          onClick={handleToggleExpand}
          className="text-primary hover:underline text-sm font-medium py-0 -mt-0.5"
        >
          {isExpanded ? 'Show less' : 'Show more'}
        </button>
      )}

      {/* Twitter Embed */}
      {tweetId && (
        <div className={`${tweetEmbedClassName} px-2`} onClick={stopPropagation}>
          <DynamicSafeTweet id={tweetId} components={tweetComponents} />
        </div>
      )}

      {/* YouTube Embed */}
      {youtubeUrl && (
         <div onClick={stopPropagation}>
             <LazyYouTubeEmbed url={youtubeUrl} />
         </div>
      )}

      {/* DexScreener Embed */}
      {dexscreenerUrl && (
        <div onClick={stopPropagation}>
            <LazyDexScreenerEmbed url={dexscreenerUrl} />
        </div>
      )}

      {/* Link Cards */}
      {linkUrls.length > 0 && (
        <div className="mt-2 space-y-2" onClick={stopPropagation}>
          {linkUrls.map((url) => (
             <DynamicLinkCard
                key={`link-${url}-${post.txid}`}
                href={url}
              >
                {url}
             </DynamicLinkCard>
          ))}
        </div>
      )}
    </div>
  );
});

PostContent.displayName = 'PostContent'; 