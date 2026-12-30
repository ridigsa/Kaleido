// The building blocks every page is made of: a title row (with optional stat
// cards beside it) and soft rounded cards below it.
import { useId } from 'react';
import Icon from './Icon.jsx';

export function PageHeader({ title, subtitle, actions, stats }) {
  return (
    <header className="page-header">
      <div className="page-header-text">
        <h1>{title}</h1>
        {subtitle && <p className="page-header-sub">{subtitle}</p>}
      </div>
      {actions && <div className="actions">{actions}</div>}
      {stats && <dl className="stat-cards">{stats}</dl>}
    </header>
  );
}

/** One figure in a PageHeader's row of stats. */
export function StatCard({ label, value, icon, hint }) {
  return (
    <div className="stat-card">
      <dt className="stat-card-label">
        {icon && <Icon name={icon} size={16} />}
        {label}
      </dt>
      <dd className="stat-card-value">{value}</dd>
      {hint && <dd className="stat-card-hint">{hint}</dd>}
    </div>
  );
}

/** A card with an optional heading row; the heading names the section for screen readers. */
export function Card({ title, subtitle, actions, level = 2, className, children }) {
  const id = useId();
  const Heading = `h${level}`;
  return (
    <section className={className ? `card ${className}` : 'card'} aria-labelledby={title ? id : undefined}>
      {(title || actions) && (
        <div className="card-head">
          <div>
            {title && (
              <Heading id={id} className="card-title">
                {title}
              </Heading>
            )}
            {subtitle && <p className="card-sub">{subtitle}</p>}
          </div>
          {actions && <div className="card-actions">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}
