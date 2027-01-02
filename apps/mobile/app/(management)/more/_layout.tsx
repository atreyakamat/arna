import { TabStack } from '../../../src/stack';

// A screen opened from elsewhere (a notification, another tab) still has this tab's first screen underneath it.
export const unstable_settings = { initialRouteName: 'index' };

/** Settings, behind the gear. Its address stays /more, and the screens that moved to a tab still open from their old address. */
export default function Layout() {
  return <TabStack home="Settings" screens={[['setup'], ['workplaces'], ['shifts'], ['holidays'], ['scorecard-levels'], ['password-requests'], ['audit'], ['profile'], ['tickets'], ['written-reports'], ['team'], ['summary'], ['person'], ['add-person'], ['scorecard'], ['leave'], ['checklists'], ['own-tasks'], ['tasks'], ['pay']]} />;
}
