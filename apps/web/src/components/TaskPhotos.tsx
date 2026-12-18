import { useState, type ChangeEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { checkPhoto, PHOTO_MAX_PER_TASK, type TaskPhoto } from '@arna/validation'
import { ErrorBanner } from './ui'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'

function Thumb({ photo, n }: { photo: TaskPhoto; n: number }) {
  const { assigned } = useServices()
  const url = useQuery({ queryKey: ['photo-url', photo.path], queryFn: () => assigned.photoUrl(photo.path), staleTime: 50 * 60_000 })
  return url.data
    ? <a href={url.data} target="_blank" rel="noreferrer"><img src={url.data} alt={`Task photo ${n}`} className="h-20 w-20 rounded-md border border-slate-200 object-cover" /></a>
    : <span className="flex h-20 w-20 items-center justify-center rounded-md bg-slate-100 text-xs text-slate-500" role="img" aria-label={`Task photo ${n}`}>{url.isError ? 'Unavailable' : '…'}</span>
}

/** Photos on one task: up to 5, 6 MB each, removed automatically after 30 days. */
export function TaskPhotos({ itemId, open }: { itemId: string; open: boolean }) {
  const { assigned } = useServices()
  const qc = useQueryClient()
  const [problem, setProblem] = useState<string | null>(null)
  const key = ['item-photos', itemId]
  const list = useQuery({ queryKey: key, queryFn: () => assigned.photos(itemId) })
  const add = useMutation({
    mutationFn: (f: File) => assigned.addPhoto({ itemId, data: f, contentType: f.type }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key }),
  })
  const photos = list.data ?? []

  function pick(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    const bad = checkPhoto({ size: f.size, contentType: f.type })
    setProblem(bad)
    if (!bad) add.mutate(f)
  }

  return (
    <section className="mb-3" aria-label="Photos">
      <h4 className="mb-1 text-sm font-semibold text-slate-700">Photos</h4>
      <ErrorBanner message={problem ?? (list.isError ? errorMessage(list.error) : add.isError ? errorMessage(add.error) : null)} />
      {list.isPending ? <p className="text-sm text-slate-500">Loading…</p> : photos.length === 0 ? <p className="text-sm text-slate-500">No photos yet.</p> : (
        <ul className="mb-2 flex flex-wrap gap-2">
          {photos.map((p, i) => <li key={p.id}><Thumb photo={p} n={i + 1} /></li>)}
        </ul>
      )}
      {open && photos.length < PHOTO_MAX_PER_TASK ? (
        <label className="inline-block cursor-pointer rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-100">
          {add.isPending ? 'Uploading…' : 'Add photo'}
          <input type="file" accept="image/jpeg,image/png,image/webp" aria-label="Add photo" className="sr-only" disabled={add.isPending} onChange={pick} />
        </label>
      ) : null}
      <p className="mt-1 text-xs text-slate-500">{photos.length} of {PHOTO_MAX_PER_TASK} photos · JPEG, PNG or WebP up to 6 MB · removed automatically after 30 days</p>
    </section>
  )
}
