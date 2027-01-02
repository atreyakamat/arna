import { TabStack } from '../../../src/stack';

// A screen opened from elsewhere (a notification, another tab) still has this tab's first screen underneath it.
export const unstable_settings = { initialRouteName: 'index' };

/** The Tasks tab. Its address is /work because /tasks is the employee's own list. */
export default function Layout() {
  return <TabStack home="Tasks" screens={[['checklists'], ['own-tasks'], ['reports']]} />;
}
