import { TabStack } from '../../../src/stack';

// A screen opened from elsewhere (a notification, another tab) still has this tab's first screen underneath it.
export const unstable_settings = { initialRouteName: 'index' };

/** The Pay tab. Its address is /salary because /pay is the employee's own pay. */
export default function Layout() {
  return <TabStack home="Pay" screens={[]} />;
}
