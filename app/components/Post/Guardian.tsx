import { useId } from 'react'
import styles from './Guardian.module.css'

// Separate the head at the neck so the bars and tail stay put on hover.
const head = 'M12.2 5.3Q8.8 3.7 7.9 .5Q13.9 3.6 19.2 3.5L22 2.3 21.2 5 24.2 8 29.8 9.2 29 13.1 26.4 15.1 25.7 13 20.3 12.1 18 13.3 15.3 10.4Q12 12.2 10.5 14.7L5.2 13 .6 13.2Q3.1 9.3 8.5 8.3Q4.8 6.7 2.5 2.9Q8.2 5.3 12.2 5.3Z'
const eye = 'M16.8 6.45 21.8 8.1Q19.8 10.7 16.8 6.45Z'
const tail = 'M5.2 13Q.9 16.9 .4 22.2L3.6 20.2Q5.2 31.1 16.7 31.1Q24 31.1 28.8 27.4Q12 29.5 10 22.4Q7.4 14.8 15.3 10.4L8.5 8.3Z'
const bars = 'M16.4 16H22.6L23.7 20H15.3Z M11.9 21.6H18L19 25.6H11Z M21 21.6H27.1L28.3 25.6H20Z'

type GuardianProps = {
  state: 'empty' | 'active' | 'mine'
  confirmed?: boolean
  className?: string
}

export function Guardian({ state, confirmed = false, className }: GuardianProps) {
  const clipId = useId()

  return (
    <svg
      viewBox="0 0 32 32"
      aria-hidden="true"
      className={className ? `${styles.guardian} ${className}` : styles.guardian}
      data-state={state}
    >
      <g className={styles.dragon} fill="currentColor">
        <path d={tail} />
        <g className={styles.head}>
          <path d={head + eye} fillRule="evenodd" />
          <path d={eye} className={styles.eye} />
        </g>
      </g>
      <path d={bars} className={styles.bars} />
      {confirmed && (
        <g className={styles.shimmer}>
          <clipPath id={clipId}>
            <path d={head} />
            <path d={tail} />
            <path d={bars} />
          </clipPath>
          <g clipPath={`url(#${clipId})`}>
            <path d="M-10 32 2 0H9L-3 32Z" />
          </g>
        </g>
      )}
    </svg>
  )
}
