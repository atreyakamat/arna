import { TabStack } from '../../../src/stack';

// A screen opened from elsewhere (a notification, another tab) still has this tab's first screen underneath it.
export const unstable_settings = { initialRouteName: 'index' };

/** The People tab. */
export default function Layout() {
  return <TabStack home="People" screens={[['summary'], ['person'], ['add-person', 'Team'], ['team'], ['leave'], ['attendance']]} />;
}
