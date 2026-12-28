import type { Services } from './types';

/**
 * A view of the services for ONE load of a screen: the same list asked for twice is fetched once and shared.
 * The board's parts (who is in, flags, averages) each need the people, today's check-ins and the schedules, and every
 * request to the database takes a full trip there and back. Make a new view for every load, so nothing goes stale.
 */
export function readOnce(services: Services): Services {
  const kept = new Map<string, Promise<unknown>>();
  const once = <A extends unknown[], R>(name: string, read: (...args: A) => Promise<R>) => (...args: A): Promise<R> => {
    const key = `${name} ${JSON.stringify(args)}`;
    const had = kept.get(key) as Promise<R> | undefined;
    if (had) return had;
    const asked = read(...args);
    kept.set(key, asked);
    return asked;
  };
  const { employees, attendance, workplaces, schedules } = services;
  return {
    ...services,
    employees: { ...employees, list: once('people', () => employees.list()), listDetails: once('details', () => employees.listDetails()) },
    attendance: { ...attendance, list: once('attendance', (filter?: Parameters<typeof attendance.list>[0]) => attendance.list(filter)) },
    workplaces: { ...workplaces, list: once('workplaces', () => workplaces.list()) },
    schedules: { ...schedules, listInputsFor: once('schedules', (ids: readonly string[]) => schedules.listInputsFor(ids)) },
  };
}
