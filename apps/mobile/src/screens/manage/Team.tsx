import { Linking, RefreshControl, Text, View } from 'react-native';
import type { AppRole } from '@arna/shared';
import { loadTeamToday } from '@arna/services';
import { Header } from '../../components/Header';
import { Avatar, Badge, Button, Card, Empty, ErrorBanner, Loading, Page, SectionTitle, Title, colors } from '../../components/ui';
import { errorMessage } from '../../errors';
import { useServices } from '../../services';
import { useAsync, useReloadOnFocus } from '../../useAsync';
import { STATUS_TEXT, STATUS_TONE } from './Overview';

const ROLE: Record<AppRole, string> = { admin: 'Admin', super_user: 'Super User', employee: 'Employee' };

/** Everyone, with today's status and a one-tap call. Adding and editing people happens on the web dashboard. */
export default function Team() {
  const services = useServices();
  const { data, error, loading, reload } = useAsync(async () => {
    const [people, team] = await Promise.all([services.employees.list(), loadTeamToday(services)]);
    return { people, status: new Map(team.rows.map((r) => [r.employee.id, r])) };
  });
  useReloadOnFocus(reload);
  const active = data?.people.filter((p) => p.isActive) ?? [];
  const staff = active.filter((p) => p.role === 'employee');
  const managers = active.filter((p) => p.role !== 'employee');
  const inactive = data?.people.filter((p) => !p.isActive) ?? [];

  const person = (p: (typeof active)[number]) => {
    const today = data?.status.get(p.id);
    return (
      <Card key={p.id}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Avatar name={p.fullName} size={40} tone={p.role === 'employee' ? 'primary' : 'teal'} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '700', color: colors.ink }}>{p.fullName}</Text>
            <Text style={{ color: colors.muted, marginTop: 2 }}>{ROLE[p.role]} · {p.phone}</Text>
          </View>
          {today ? <Badge text={STATUS_TEXT[today.status]} tone={STATUS_TONE[today.status]} icon={null} /> : null}
        </View>
        {p.mustChangePassword ? <Text style={{ color: colors.warn, marginTop: 8 }}>Has not signed in yet (temporary password not changed)</Text> : null}
        <Button title={`Call ${p.fullName.split(' ')[0]}`} variant="secondary" icon="call-outline" onPress={() => void Linking.openURL(`tel:${p.phone}`)} />
      </Card>
    );
  };

  return (
    <Page header={<Header />} refreshControl={<RefreshControl refreshing={loading && !!data} onRefresh={() => void reload()} />}>
      <Title>Team</Title>
      <ErrorBanner message={error ? errorMessage(error) : null} />
      {loading && !data ? <Loading /> : null}
      {data ? (
        <>
          <SectionTitle>Employees ({staff.length})</SectionTitle>
          {staff.length === 0 ? <Empty title="No employees yet" hint="Add employees from the web dashboard." icon="people-outline" /> : staff.map(person)}
          {managers.length > 0 ? <SectionTitle>Management ({managers.length})</SectionTitle> : null}
          {managers.map(person)}
          {inactive.length > 0 ? (
            <>
              <SectionTitle>Deactivated ({inactive.length})</SectionTitle>
              {inactive.map((p) => (
                <Card key={p.id}><Text style={{ color: colors.muted }}>{p.fullName} · {p.phone}</Text></Card>
              ))}
            </>
          ) : null}
        </>
      ) : null}
    </Page>
  );
}
