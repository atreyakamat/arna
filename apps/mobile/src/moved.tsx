import { Redirect, useLocalSearchParams, type Href } from 'expo-router';

/** A screen that moved when the menu became four tabs (2 Jan 2027). Its old address still opens it, with the same details. */
export function moved(to: string) {
  return function Moved() {
    const params = useLocalSearchParams();
    return <Redirect href={{ pathname: to, params } as Href} />;
  };
}
