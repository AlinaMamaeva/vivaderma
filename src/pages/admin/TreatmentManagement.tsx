import { AssistedTextarea } from '../../components/WritingAssistant'
import { useEffect, useState, type FormEvent } from 'react'
import { ArrowLeft, CheckCircle2, Image, Layers, Plus, Search, Sparkles } from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  getCategories, getManagedTreatments, saveCategory, saveTreatment, treatmentImageUrl, uploadTreatmentImage,
  type Category, type ManagedTreatment,
} from '../../services/api/clinicManagement'
import { AdminFeedback, UpdateFeedback } from './AdminUi'
import { AdminActionMenu, WorkspaceMetrics } from './AdminWorkspace'
import shared from './AdminWorkspace.module.scss'
import styles from './TreatmentManagement.module.scss'
import editor from './ClinicManagement.module.scss'

const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const treatmentsKey = ['admin', 'treatments']
const categoriesKey = ['admin', 'treatment-categories']

function TreatmentEditor({ initial, categories, saved, imageVersion, imageUploaded }: {
  initial?: ManagedTreatment; categories: Category[]; saved: (id: string) => void; imageVersion?: number; imageUploaded: () => void
}) {
  const client = useQueryClient()
  const [image, setImage] = useState<File>()
  const [preview, setPreview] = useState<string>()
  useEffect(() => {
    if (!image) { setPreview(undefined); return }
    const url = URL.createObjectURL(image)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [image])
  const update = useMutation({
    mutationFn: (data: FormData) => {
      const string = (key: string) => String(data.get(key) ?? '').trim()
      return saveTreatment({
        name: string('name'), categoryId: string('categoryId') || null,
        summary: string('summary'), details: string('details'), preparation: string('preparation') || null,
        aftercare: string('aftercare') || null, priceCents: string('priceCents') ? Number(string('priceCents')) : null,
        duration: Number(string('duration')), displayOrder: Number(string('displayOrder')), isActive: data.has('active'),
      }, initial?.id)
    },
    onSuccess: async ({ id }) => {
      await Promise.all([
        client.invalidateQueries({ queryKey: treatmentsKey }),
        client.invalidateQueries({ queryKey: ['treatments'] }),
        client.invalidateQueries({ queryKey: ['appointments', 'availability'] }),
      ])
      saved(id)
    },
  })
  const upload = useMutation({
    mutationFn: ({ id, file }: { id: string; file: File }) => uploadTreatmentImage(id, file),
    onSuccess: async () => {
      setImage(undefined)
      imageUploaded()
      await Promise.all([
        client.invalidateQueries({ queryKey: treatmentsKey }),
        client.invalidateQueries({ queryKey: ['treatments'] }),
      ])
    },
  })
  const submitting = update.isPending || upload.isPending
  const picture = image ? preview : initial?.hasImage ? treatmentImageUrl(initial.id, true, imageVersion) : undefined

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!submitting) update.mutate(new FormData(event.currentTarget))
  }

  return <div className={styles.editor}>
    <form className={`${editor.form} ${shared.card} ${styles.settingsCard}`} onSubmit={submit}>
      <h2>Treatment details</h2>
      <fieldset disabled={submitting} className={editor.fields}>
        <label>Treatment name<input name="name" required maxLength={120} defaultValue={initial?.name} /></label>
        <label>Category<select name="categoryId" defaultValue={initial?.categoryId ?? ''}>
          <option value="">Uncategorized</option>
          {categories.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        <label>Price in cents<input name="priceCents" type="number" min={0} max={10000000} step={1} defaultValue={initial?.priceCents ?? ''} placeholder="Leave blank for no listed price" /></label>
        <label>Duration in minutes<input name="duration" required type="number" min={1} max={720} step={1} defaultValue={initial?.duration ?? 60} /></label>
        <label>Display order<input name="displayOrder" required type="number" min={0} max={10000} step={1} defaultValue={initial?.displayOrder ?? 100} /></label>
        <label className={editor.check}><input name="active" type="checkbox" defaultChecked={initial?.isActive ?? false} /> Active and bookable</label>
      </fieldset>
      <fieldset disabled={submitting} className={editor.fields}>
        <legend>Descriptions and care instructions</legend>
        <AssistedTextarea className={editor.full} scope={{ context: 'treatment', id: initial?.id }} label="Short description" name="summary" rows={2} maxLength={500} defaultValue={initial?.summary} />
        <AssistedTextarea className={editor.full} scope={{ context: 'treatment', id: initial?.id }} label="Full description" name="details" rows={4} maxLength={5000} defaultValue={initial?.details} />
        <label>Preparation<textarea name="preparation" rows={3} maxLength={5000} defaultValue={initial?.preparation ?? ''} /></label>
        <label>Aftercare<textarea name="aftercare" rows={3} maxLength={5000} defaultValue={initial?.aftercare ?? ''} /></label>
      </fieldset>
      <div><button className={shared.primary} type="submit" disabled={submitting}>Save treatment</button></div>
      <UpdateFeedback pending={update.isPending} error={update.error} success={update.isSuccess} />
    </form>
    {initial && <form className={`${editor.form} ${shared.card} ${styles.settingsCard}`} onSubmit={(event) => {
      event.preventDefault()
      if (image && !submitting) {
        upload.mutate({ id: initial.id, file: image })
      }
    }}>
      <h2>Public treatment image</h2>
      {picture ? <img className={styles.preview} src={picture} alt={image ? 'New treatment image preview' : 'Current treatment image'} />
        : <span className={styles.previewPlaceholder}><Image size={28} aria-hidden="true" />No image uploaded</span>}
      <label>Choose a public image<input key={imageVersion} type="file" accept="image/jpeg,image/png,image/webp" disabled={submitting} onChange={(event) => setImage(event.target.files?.[0])} /></label>
      <div><button className={shared.secondary} type="submit" disabled={!image || submitting}>{initial.hasImage ? 'Replace image' : 'Upload image'}</button></div>
      <UpdateFeedback pending={upload.isPending} error={upload.error} success={upload.isSuccess} />
    </form>}
  </div>
}

function CategoryEditor({ categories }: { categories: Category[] }) {
  const client = useQueryClient()
  const [id, setId] = useState('')
  const category = categories.find((item) => item.id === id)
  const update = useMutation({
    mutationFn: (form: FormData) => saveCategory({ name: String(form.get('name')), acneProgram: form.has('acne') }, id || undefined),
    onSuccess: async () => {
      await Promise.all([categoriesKey, treatmentsKey, ['treatments']].map((queryKey) => client.invalidateQueries({ queryKey })))
    },
  })
  return <section className={`${shared.card} ${styles.settingsCard}`}>
    <h2>Treatment categories</h2>
    <p>Organize treatments and choose which categories appear in Acne Program.</p>
    <form className={editor.form} key={id} onSubmit={(event) => {
      event.preventDefault()
      if (!update.isPending) update.mutate(new FormData(event.currentTarget))
    }}>
      <fieldset className={editor.fields} disabled={update.isPending}>
        <label>Category to edit<select value={id} onChange={(event) => { update.reset(); setId(event.target.value) }}>
          <option value="">Create a category</option>
          {categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <label>Category name<input name="name" required maxLength={120} defaultValue={category?.name} /></label>
        <label className={editor.check}><input name="acne" type="checkbox" defaultChecked={category?.acneProgram ?? false} /> Show active treatments in Acne Program</label>
      </fieldset>
      <div><button className={shared.primary} type="submit" disabled={update.isPending}>Save category</button></div>
      <UpdateFeedback pending={update.isPending} error={update.error} success={update.isSuccess} />
    </form>
  </section>
}

const statusFilters = [
  { value: '', label: 'All treatments' }, { value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' },
]

function TreatmentTable({ items, imageVersions, edit }: {
  items: ManagedTreatment[]; imageVersions: Record<string, number>; edit: (id: string) => void
}) {
  return <table className={`${shared.table} ${styles.table}`} aria-label="Treatments" role="table">
    <thead role="rowgroup"><tr role="row">
      {['Treatment', 'Category', 'Price', 'Duration', 'Status', 'Order', 'Actions'].map(label =>
        <th role="columnheader" key={label} scope="col"><span className={label === 'Actions' ? shared.srOnly : undefined}>{label}</span></th>)}
    </tr></thead>
    <tbody role="rowgroup">{items.map(item => <tr key={item.id} role="row">
      <th className={styles.name} scope="row" role="rowheader">
        <button className={shared.clientButton} type="button" onClick={() => edit(item.id)}>
          <span className={styles.thumbnail}>{item.hasImage
            ? <img src={treatmentImageUrl(item.id, true, imageVersions[item.id])} alt="" loading="lazy" />
            : <Image size={19} strokeWidth={1.6} aria-hidden="true" />}</span>
          <span title={item.name}>{item.name}</span>
        </button>
      </th>
      <td role="cell" className={styles.category}><span className={styles.mobileLabel}>Category </span>{item.category?.name ?? 'Uncategorized'}</td>
      <td role="cell" className={styles.price} aria-label={item.priceCents === null ? 'Price not listed' : undefined}>
        <span className={styles.mobileLabel}>Price </span>{item.priceCents === null ? '—' : currency.format(item.priceCents / 100)}</td>
      <td role="cell" className={styles.duration}><span className={styles.mobileLabel}>Duration </span>{item.duration} min</td>
      <td role="cell" className={styles.status}><span className={styles.badge} data-active={item.isActive}>{item.isActive ? 'Active' : 'Inactive'}</span></td>
      <td role="cell" className={styles.order}><span className={styles.mobileLabel}>Display order </span>{item.displayOrder}</td>
      <td role="cell" className={styles.actions}><AdminActionMenu label={`Actions for ${item.name}`}
        items={[{ label: 'Edit treatment', onSelect: () => edit(item.id) }]} /></td>
    </tr>)}</tbody>
  </table>
}

export function AdminTreatments() {
  const [tab, setTab] = useState<'treatments' | 'categories'>('treatments')
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [status, setStatus] = useState('')
  const [editorId, setEditorId] = useState<string | null>()
  const [created, setCreated] = useState(false)
  const [imageVersions, setImageVersions] = useState<Record<string, number>>({})
  const categories = useQuery({ queryKey: categoriesKey, queryFn: ({ signal }) => getCategories(signal) })
  const catalog = useQuery({ queryKey: treatmentsKey, queryFn: ({ signal }) => getManagedTreatments({}, signal) })
  const filtered = Boolean(search || categoryId || status)
  const params = { search: search || undefined, categoryId: categoryId || undefined, status: status || undefined }
  const matches = useQuery({
    queryKey: [...treatmentsKey, params], enabled: filtered && tab === 'treatments' && editorId === undefined,
    queryFn: ({ signal }) => getManagedTreatments(params, signal),
  })
  const list = filtered ? matches : catalog
  const treatment = catalog.data?.find(({ id }) => id === editorId)
  const editing = editorId !== undefined

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), 300)
    return () => clearTimeout(timer)
  }, [searchInput])

  function clear() {
    setSearchInput('')
    setSearch('')
    setCategoryId('')
    setStatus('')
  }

  function edit(id: string | null) {
    setCreated(false)
    setEditorId(id)
  }

  function editOrClose() {
    setCreated(false)
    setEditorId(undefined)
  }

  return <div className={shared.page}>
    {editing ? <>
      <button type="button" className={styles.back} onClick={editOrClose}>
        <ArrowLeft size={17} aria-hidden="true" /> Back to treatments
      </button>
      <header className={shared.pageHeader}><h1>{editorId ? treatment?.name ?? 'Edit treatment' : 'Add Treatment'}</h1>
        <p>{editorId ? 'Update catalog details, booking settings, and the public image.' : 'Set up a treatment. You can upload its public image after saving.'}</p>
      </header>
      {created && <p className={styles.success} role="status"><CheckCircle2 size={18} aria-hidden="true" />Treatment created. You can now add its public image.</p>}
      <AdminFeedback loading={categories.isPending || catalog.isPending} error={categories.error ?? catalog.error}
        retry={() => { void categories.refetch(); void catalog.refetch() }} />
      {categories.data && (editorId === null || treatment) && <TreatmentEditor key={editorId ?? 'new'} initial={treatment}
        categories={categories.data} imageVersion={editorId ? imageVersions[editorId] : undefined}
        imageUploaded={() => { if (editorId) setImageVersions(versions => ({ ...versions, [editorId]: Date.now() })) }}
        saved={id => {
          if (editorId === null) { clear(); setCreated(true); setEditorId(id) }
        }} />}
    </> : <>
      <header className={`${shared.pageHeader} ${styles.header}`}>
        <div><h1>Treatments</h1><p>Manage your treatment catalog, booking options, and categories.</p></div>
        <button type="button" className={shared.primary} onClick={() => { setTab('treatments'); edit(null) }}>
          <Plus size={18} aria-hidden="true" /> Add Treatment
        </button>
      </header>
      <div className={styles.metrics}><WorkspaceMetrics label="Treatment catalog totals" items={[
        { label: 'Total Treatments', icon: Sparkles, value: catalog.data?.length },
        { label: 'Active Treatments', icon: CheckCircle2, category: 'confirmed', value: catalog.data?.filter(item => item.isActive).length },
        { label: 'Categories', icon: Layers, value: categories.data?.length },
      ]} /></div>
      <div className={`${shared.tabs} ${styles.views}`} role="group" aria-label="Catalog sections">
        <button type="button" aria-pressed={tab === 'treatments'} onClick={() => setTab('treatments')}>Treatments</button>
        <button type="button" aria-pressed={tab === 'categories'} onClick={() => setTab('categories')}>Categories</button>
      </div>
      <div className={shared.feedback}><AdminFeedback loading={categories.isPending} error={categories.error} retry={() => void categories.refetch()} />
        {(tab === 'categories' || filtered) && <AdminFeedback loading={catalog.isPending} error={catalog.error} retry={() => void catalog.refetch()} />}</div>
      {tab === 'categories' ? categories.data && <CategoryEditor categories={categories.data} /> : <section className={shared.card} aria-label="Treatment catalog">
        <div className={shared.tabs} role="group" aria-label="Filter by treatment status">{statusFilters.map(filter =>
          <button type="button" key={filter.value} aria-pressed={status === filter.value} onClick={() => setStatus(filter.value)}>{filter.label}</button>)}</div>
        <div className={shared.filters}>
          <label className={shared.search}><span className={shared.srOnly}>Search treatments</span><Search size={17} aria-hidden="true" />
            <input type="search" maxLength={120} placeholder="Search treatments" value={searchInput} onChange={event => setSearchInput(event.target.value)} />
          </label>
          <label className={styles.categoryFilter}>Category <select value={categoryId} onChange={event => setCategoryId(event.target.value)}>
            <option value="">All categories</option>
            {categories.data?.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select></label>
          <button type="button" className={shared.clear} onClick={clear} disabled={!filtered && !searchInput}>Clear filters</button>
        </div>
        <div className={shared.feedback}><AdminFeedback loading={list.isPending} error={list.error} retry={() => void list.refetch()} /></div>
        {list.data && (list.data.length ? <TreatmentTable items={list.data} imageVersions={imageVersions} edit={edit} />
          : <div className={shared.empty}><Sparkles size={23} aria-hidden="true" />
            <h2>{filtered ? 'No matching treatments' : 'No treatments yet'}</h2>
            {filtered ? <button type="button" className={shared.secondary} onClick={clear}>Clear filters</button>
              : <p>Add your first treatment to start building the catalog.</p>}
          </div>)}
      </section>}
    </>}
  </div>
}
