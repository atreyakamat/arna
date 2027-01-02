import { isManagement, type AppRole } from '@arna/shared';
import { useRouter } from 'expo-router';
import { useCounts } from '../reviewCount';
import { useServices } from '../services';
import { useSession } from '../session';
import { useAsync } from '../useAsync';
import { AppHeader, HeaderButton } from './ui';

const ROLE: Record<AppRole, string> = { admin: 'Admin · Management', super_user: 'Super User · Management', employee: 'Employee' };

/** Signed-in person's name and role, shown at the top of every main screen. */
export function useMe() {
  const { employees } = useServices();
  const { session } = useSession();
  const { data } = useAsync(() => employees.get(session!.profileId));
  return { id: session!.profileId, name: data?.fullName ?? '', role: session!.role, roleLabel: ROLE[session!.role], management: isManagement(session!.role) };
}

/** Management also gets the bell (activity, with how many are unread) and the gear (settings). */
export function Header() {
  const me = useMe();
  return <AppHeader name={me.name || ' '} subtitle={me.roleLabel} management={me.management} seed={me.id} right={me.management ? <ManagerButtons /> : null} />;
}

function ManagerButtons() {
  const router = useRouter();
  const { unread } = useCounts();
  return (
    <>
      <HeaderButton icon="notifications-outline" label={unread > 0 ? `Activity, ${unread} unread` : 'Activity'} badge={unread} onPress={() => router.navigate('/activity')} />
      <HeaderButton icon="settings-outline" label="Settings" onPress={() => router.navigate('/more')} />
    </>
  );
}
