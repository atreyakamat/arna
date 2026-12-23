import { Redirect } from 'expo-router';

// Removed on the owner's instruction (23 Dec 2026). Old links land on the home screen.
export default function Removed() {
  return <Redirect href="/" />;
}
