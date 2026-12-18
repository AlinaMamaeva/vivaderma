import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Plus, Search, UserRound, UserRoundCheck, Users } from 'lucide-react'
import { Link, useSearchParams } from 'react-router'
import { getAdminPatients } from '../../services/api/patients'
import type { PatientAccountFilter, PatientDirectoryStats, PatientListRow } from '../../types/patients'
import { ShopPagination } from '../../components/ShopPagination'
import { AdminFeedback, rowsPerPage } from './AdminUi'
import { AdminActionMenu, InitialsAvatar, PatientAccountBadge, WorkspaceMetrics } from './AdminWorkspace'
import shared from './AdminWorkspace.module.scss'
import styles from './Patients.module.scss'

const accountFilters: { label: string; value: PatientAccountFilter | '' }[] = [
  { label: 'All patients', value: '' },
  { label: 'Registered', value: 'registered' },
  { label: 'Without account', value: 'without-account' },
]
const metrics = [
  { label: 'Total Patients', key: 'total', icon: Users },
  { label: 'Registered', key: 'registered', icon: UserRoundCheck, category: 'confirmed' },
  { label: 'Without Account', key: 'withoutAccount', icon: UserRound },
] as const

import { useAuth } from '../../context/AuthContext'

function PatientTable({ items, timeZone }: { items: PatientListRow[]; timeZone: string }) {
  const owner = useAuth().user?.staffRole === 'OWNER'
  const formatDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone })
  return <table className={`${shared.table} ${styles.table}`} aria-label="Patients" role="table">
    <thead role="rowgroup"><tr role="row">
      <th role="columnheader" scope="col">Patient</th>
      <th role="columnheader" scope="col">Email</th>
      <th role="columnheader" scope="col">Phone</th>
      <th role="columnheader" scope="col">Account</th>
      <th role="columnheader" scope="col">Last completed visit</th>
      <th role="columnheader" scope="col"><span className={shared.srOnly}>Actions</span></th>
    </tr></thead>
    <tbody role="rowgroup">{items.map((patient) => {
      const path = '/admin/patients/' + patient.id
      return <tr key={patient.id} role="row">
        <th className={`${shared.clientCell} ${styles.clientCell}`} role="rowheader" scope="row">
          <Link className={`${shared.clientButton} ${styles.clientLink}`} to={path}>
            <InitialsAvatar name={patient.fullName ?? ''} />
            <span className={shared.truncate} title={patient.fullName}>{patient.fullName}</span>
          </Link>
        </th>
        <td className={styles.emailCell} role="cell"><span className={shared.truncate} title={patient.email}>{patient.email}</span></td>
        <td className={styles.phoneCell} role="cell"><span className={shared.truncate} title={patient.phone ?? undefined}>{patient.phone || '—'}</span></td>
        <td className={styles.accountCell} role="cell"><PatientAccountBadge registered={patient.hasAccount} /></td>
        <td className={styles.visitCell} role="cell"><span className={styles.mobileLabel}>Last completed visit </span>
          {patient.lastCompletedVisit ? <time dateTime={patient.lastCompletedVisit}>{formatDate.format(new Date(patient.lastCompletedVisit))}</time> : '—'}</td>
        <td className={styles.actionCell} role="cell">
          <AdminActionMenu label={`Actions for ${patient.fullName}`} items={[
            { label: 'View profile', to: path },
            ...(owner ? [
              { label: 'Edit profile', to: path + '?edit=1' },
              { label: 'Account linking', to: path + '/account-linking' },
            ] : []),
          ]} />
        </td>
      </tr>
    })}</tbody>
  </table>
}

export function AdminPatients() {
  const [page, setPage] = useState(1)
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [params] = useSearchParams()
  const [account, setAccount] = useState<PatientAccountFilter | ''>(params.get('account') === 'registered' ? 'registered' : '')
  const offset = (page - 1) * rowsPerPage
  const filters = { page, limit: rowsPerPage, search: search || undefined, account: account || undefined }
  const query = useQuery({
    queryKey: ['admin', 'patients', filters],
    queryFn: ({ signal }) => getAdminPatients(filters, signal),
  })
  const data = query.data
  const lastStats = useRef<PatientDirectoryStats>(undefined)

  useEffect(() => {
    if (!data) return
    lastStats.current = data.stats
    const lastPage = Math.max(1, Math.ceil(data.total / rowsPerPage))
    if (page > lastPage) setPage(lastPage)
  }, [data, page])

  useEffect(() => {
    const value = searchInput.trim()
    if (value === search) return
    const timer = setTimeout(() => { setSearch(value); setPage(1) }, 300)
    return () => clearTimeout(timer)
  }, [searchInput, search])

  const stats = data?.stats ?? lastStats.current
  const filtered = Boolean(search || account)
  function clear() {
    setSearchInput('')
    setSearch('')
    setAccount('')
    setPage(1)
  }

  return <div className={shared.page}>
    <header className={`${shared.pageHeader} ${styles.pageHeader}`}>
      <div><h1>Patients</h1><p>Manage patient profiles and account access.</p></div>
      <Link to="/admin/patients/new" className={`${shared.primary} ${styles.primaryLink}`}><Plus size={18} aria-hidden="true" />Add patient</Link>
    </header>
    <div className={styles.directoryMetrics}>
      <WorkspaceMetrics label="Patient directory totals" items={metrics.map(({ key, ...item }) => ({ ...item, value: stats?.[key] }))} />
    </div>
    <section className={shared.card} aria-label="Patient directory">
      <div role="group" aria-label="Filter by account status" className={shared.tabs}>
        {accountFilters.map(({ value, label }) => <button type="button" key={value} aria-pressed={account === value}
          onClick={() => { setAccount(value); setPage(1) }}>{label}</button>)}
      </div>
      <div className={shared.filters}>
        <label className={shared.search}>
          <span className={shared.srOnly}>Search patients</span><Search size={17} aria-hidden="true" />
          <input type="search" name="search" placeholder="Name, email, phone or ID" value={searchInput} maxLength={120}
            onChange={(event) => setSearchInput(event.target.value)} />
        </label>
        <button type="button" className={shared.clear} onClick={clear} disabled={!filtered && !searchInput}>Clear filters</button>
      </div>
      <div className={shared.feedback}>
        <AdminFeedback loading={query.isPending} error={query.error} retry={() => void query.refetch()} />
      </div>
      {data && <>
        {data.items.length ? <PatientTable items={data.items} timeZone={data.timeZone} />
          : <div className={shared.empty}><Users size={23} aria-hidden="true" />
            <h2>{filtered ? 'No matching patients' : 'No patients yet'}</h2>
            {filtered && <button type="button" className={shared.secondary} onClick={clear}>Clear filters</button>}
          </div>}
        {data.total > rowsPerPage && <div className={styles.paging}>
          <span role="status">Showing {offset + 1}–{offset + data.items.length} of {data.total} patients</span>
          <ShopPagination numbered iconOnly label="Patient pages" pageSize={rowsPerPage}
            page={page} total={data.total} onPage={setPage} />
        </div>}
      </>}
    </section>
  </div>
}
