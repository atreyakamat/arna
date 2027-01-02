import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { SCORECARD_LABEL, SCORECARD_LEVEL_HELP, SCORECARD_MEASURES, type ScorecardLevels, type ScorecardMeasure } from '@arna/business-logic'
import { Button, Card, ErrorBanner, Field, Loading } from './ui'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'

/** What counts as Good and Watch on the scorecard. One set for everyone. */
export function ScorecardLevelsForm() {
  const { reports } = useServices()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['scorecard-levels'], queryFn: () => reports.scorecardLevels() })
  const [draft, setDraft] = useState<Partial<Record<`${ScorecardMeasure}.${'good' | 'watch'}`, string>>>({})
  const save = useMutation({
    mutationFn: () => {
      const level = (m: ScorecardMeasure, k: 'good' | 'watch') => { const v = draft[`${m}.${k}`]; return v === undefined ? q.data![m][k] : v.trim() === '' ? NaN : Number(v) }
      return reports.setScorecardLevels(Object.fromEntries(SCORECARD_MEASURES.map((m) => [m, { good: level(m, 'good'), watch: level(m, 'watch') }])) as ScorecardLevels)
    },
    onSuccess: (levels) => { setDraft({}); qc.setQueryData(['scorecard-levels'], levels); void qc.invalidateQueries({ queryKey: ['scorecard'] }) },
  })
  return (
    <Card className="mt-4 max-w-3xl space-y-4">
      <div>
        <h2 className="text-sm font-semibold">Scorecard levels</h2>
        <p className="mt-1 text-sm text-slate-600">What counts as Good and what to Watch, for everyone. Green means every number is good. Red means two to watch, or an absence with no leave.</p>
      </div>
      <ErrorBanner message={q.isError ? errorMessage(q.error) : save.isError ? errorMessage(save.error) : null} />
      {q.isPending && <Loading />}
      {q.data && SCORECARD_MEASURES.map((m) => (
        <fieldset key={m} className="grid items-start gap-3 border-t border-slate-100 pt-3 sm:grid-cols-[1fr_9rem_9rem]">
          <legend className="sr-only">{SCORECARD_LABEL[m]}</legend>
          <div><p className="text-sm font-medium">{SCORECARD_LABEL[m]}</p><p className="text-xs text-slate-500">{SCORECARD_LEVEL_HELP[m]}</p></div>
          {(['good', 'watch'] as const).map((k) => (
            <Field key={k} type="number" min={0} max={100} step={1} inputMode="numeric"
              label={m === 'hours' ? (k === 'good' ? 'Good: at most % short' : 'Watch: % short or more') : k === 'good' ? 'Good: % or more' : 'Watch: under %'}
              value={draft[`${m}.${k}`] ?? String(q.data[m][k])}
              onChange={(e) => { save.reset(); setDraft({ ...draft, [`${m}.${k}`]: e.target.value }) }} />
          ))}
        </fieldset>
      ))}
      {q.data && (
        <div className="flex items-center gap-3">
          <Button disabled={save.isPending || Object.keys(draft).length === 0} onClick={() => save.mutate()}>Save levels</Button>
          {save.isSuccess && <span role="status" className="text-sm text-slate-600">Saved.</span>}
        </div>
      )}
    </Card>
  )
}
