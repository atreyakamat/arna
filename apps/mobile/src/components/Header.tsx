import { isManagement, type AppRole } from '@arna/shared';
import { useServices } from '../services';
import { useSession } from '../session';
import { useAsync } from '../useAsync';
import { AppHeader } from './ui';

const ROLE: Record<AppRole, string> = { admin: 'Admin · Management', super_user: 'Super User · Management', employee: 'Employee' };

/** Signed-in person's name and role, shown at the top of every main screen. */
export function useMe() {
  const { employees } = useServices();
  const { session } = useSession();
  const { data } = useAsync(() => employees.get(session!.profileId));
  return { id: session!.profileId, name: data?.fullName ?? '', role: session!.role, roleLabel: ROLE[session!.role], management: isManagement(session!.role) };
}

export function Header() {
  const me = useMe();
  return <AppHeader name={me.name || ' '} subtitle={me.roleLabel} management={me.management} seed={me.id} />;
}
