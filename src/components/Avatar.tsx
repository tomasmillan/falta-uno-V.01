import { useState } from 'react'

interface Props {
  name: string
  url?: string | null
  size?: 'sm' | 'md' | 'lg'
  highlight?: boolean
  title?: string
}

const initialsOf = (name: string) =>
  name.split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('')

/** Profile photo with initials as fallback (no photo, or the image fails to load). */
export default function Avatar({ name, url, size = 'md', highlight = false, title }: Props) {
  const [failed, setFailed] = useState(false)
  const className = `avatar-img avatar-${size} ${highlight ? 'is-me' : ''}`
  if (url && !failed) {
    return (
      <img
        className={className}
        src={url}
        alt=""
        title={title ?? name}
        referrerPolicy="no-referrer"
        loading="lazy"
        onError={() => setFailed(true)}
      />
    )
  }
  return (
    <span className={className} title={title ?? name} aria-hidden="true">
      {initialsOf(name)}
    </span>
  )
}
