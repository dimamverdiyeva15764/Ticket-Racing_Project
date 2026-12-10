import { Link } from 'react-router-dom'
import { EmptyState } from '../components/StateViews'
import { useDocumentTitle } from '../lib/hooks'

export function NotFoundPage() {
  useDocumentTitle('Page not found')
  return (
    <div className="container page">
      <EmptyState
        icon="search"
        title="This page is not on the programme"
        action={
          <>
            <Link to="/" className="btn btn--primary">
              Go to home
            </Link>
            <Link to="/events" className="btn btn--secondary">
              Browse events
            </Link>
          </>
        }
      >
        The page you are looking for does not exist or has moved. Error 404.
      </EmptyState>
    </div>
  )
}
