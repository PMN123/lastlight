// External runtimes feed agent instructions to a model, but need not expose
// metadata.records. Build a compact textual counterpart from those same rows.
import {time,validateBoard} from './policy.mjs'
export function specialist(kind,records) {
  const rail=kind==='rail'
  const intro=rail?'Board. Return the train options and walks to the planner.':
    'Gates. Return each requested ferry and its gate closing time, or the full board when unspecified.'
  const header='ID pier departure arrival USD/person seats stepFree '+(rail?'walkMinutes':'cutoffMinutes gateCloses')
  const rows=validateBoard(records,kind).map(r=>[
    r.id,r.pier,time(r.depart),time(r.arrive),r.fare,r.seats,r.stepFree?'yes':'no',
    ...(rail?[r.walk]:[r.cutoff,time(r.depart-r.cutoff)])
  ].join(' '))
  return [intro+' Synthetic local times. Use only these records. No reservations.',header,...rows].join('\n')
}
export const crossingInstruction='Delegate. Ask the gate specialist for the fictional timetable. Report gate closure separately from departure. Do not infer availability beyond the published records or claim a reservation.'
