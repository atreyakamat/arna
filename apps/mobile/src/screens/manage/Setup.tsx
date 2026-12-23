import { useRouter } from 'expo-router';
import { Text, View } from 'react-native';
import { istDate } from '@arna/business-logic';
import { Card, ErrorBanner, ListRow, Loading, Page, Title, colors } from '../../components/ui';
import { errorMessage } from '../../errors';
import { useServices } from '../../services';
import { useAsync, useReloadOnFocus } from '../../useAsync';

/** Everything needed to get going, in order, with a tick against what is already done. */
export default function Setup() {
  const { workplaces, schedules, employees, checklists, pay } = useServices();
  const router = useRouter();
  const { data, error, loading, reload } = useAsync(async () => {
    const [places, shifts, people, duties, rates, holidays] = await Promise.all([workplaces.list(), schedules.listShifts(), employees.list(), checklists.listItems(), pay.listRates(), schedules.listHolidays()]);
    const staff = people.filter((p) => p.role === 'employee' && p.isActive);
    const paid = new Set(rates.map((r) => r.employeeId));
    const unpaid = staff.filter((p) => !paid.has(p.id)).length;
    return [
      { title: 'Workplaces', detail: 'Where people work, and the check-in area', done: places.some((w) => w.isActive), to: '/more/workplaces' },
      { title: 'Shifts', detail: 'Start and end times', done: shifts.length > 0, to: '/more/shifts' },
      { title: 'People', detail: 'Add them, then set workplace, work days and duties', done: staff.length > 0, to: '/more/team' },
      { title: 'Daily duties', detail: 'What people tick off each day', done: duties.some((i) => i.status === 'active'), to: '/more/checklists' },
      { title: 'Salaries', detail: unpaid > 0 ? `${unpaid} without pay set` : 'Pay for each person', done: staff.length > 0 && unpaid === 0, to: '/more/pay' },
      { title: 'Leave and penalty rules', detail: 'Check the yearly allowance', done: null, to: '/more/pay' },
      { title: 'Holidays', detail: 'Days off for everyone', done: holidays.some((h) => h.date >= istDate()), to: '/more/holidays' },
    ];
  });
  useReloadOnFocus(reload);
  const counted = (data ?? []).filter((s) => s.done !== null);
  return (
    <Page>
      <Title overline={data ? `${counted.filter((s) => s.done).length} of ${counted.length} done` : undefined}>Set up</Title>
      <ErrorBanner message={error ? errorMessage(error) : null} />
      {loading && !data ? <Loading /> : null}
      {data ? (
        <Card>
          <View style={{ height: 8, borderRadius: 4, backgroundColor: colors.outline, overflow: 'hidden' }}>
            <View style={{ height: 8, width: `${Math.round((counted.filter((s) => s.done).length / counted.length) * 100)}%`, backgroundColor: colors.primary }} />
          </View>
          <Text style={{ color: colors.muted, marginTop: 8 }}>Go top to bottom. You can come back and change anything later.</Text>
        </Card>
      ) : null}
      {data?.map((s, i) => (
        <ListRow key={s.title} icon={s.done === null ? 'options-outline' : s.done ? 'checkmark-circle' : 'ellipse-outline'} title={`${i + 1}. ${s.title}`} detail={s.detail} onPress={() => router.push(s.to as never)} />
      ))}
    </Page>
  );
}
