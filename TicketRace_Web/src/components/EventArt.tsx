import { useState, type ReactNode } from 'react'
import type { Category } from '../api/types'
import { Icon, type IconName } from './Icon'
import './EventArt.css'

const CATEGORY_ICONS: Record<Category, IconName> = {
  concert: 'music',
  sports: 'trophy',
  theatre: 'mask',
  comedy: 'laugh',
  conference: 'briefcase',
  festival: 'tent',
  other: 'sparkles',
}

interface EventArtProps {
  category: Category | null
  imageUrl: string | null
  size?: 'card' | 'hero'
  children?: ReactNode
}

/**
 * Event image, or a generated CSS-only artwork per category when the event has
 * no image (or it fails to load). Only https images are rendered.
 */
export function EventArt({ category, imageUrl, size = 'card', children }: EventArtProps) {
  const [failed, setFailed] = useState(false)
  const useImage = !!imageUrl && imageUrl.startsWith('https://') && !failed
  const key = category ?? 'other'

  return (
    <div className={`event-art event-art--${size} event-art--${key}`}>
      {useImage ? (
        <img
          className="event-art__img"
          src={imageUrl}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="event-art__glyph" aria-hidden="true">
          <Icon name={CATEGORY_ICONS[key]} size={size === 'hero' ? 72 : 44} />
        </span>
      )}
      {children}
    </div>
  )
}
