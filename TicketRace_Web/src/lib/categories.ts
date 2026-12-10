import type { Category } from '../api/types'

export const CATEGORY_LABELS: Record<Category, string> = {
  concert: 'Concerts',
  sports: 'Sports',
  theatre: 'Theatre',
  comedy: 'Comedy',
  conference: 'Conferences',
  festival: 'Festivals',
  other: 'Other',
}

export const CATEGORY_SINGULAR: Record<Category, string> = {
  concert: 'Concert',
  sports: 'Sports',
  theatre: 'Theatre',
  comedy: 'Comedy',
  conference: 'Conference',
  festival: 'Festival',
  other: 'Other',
}

export function categoryLabel(category: Category | null): string {
  return category ? CATEGORY_SINGULAR[category] : 'Event'
}
