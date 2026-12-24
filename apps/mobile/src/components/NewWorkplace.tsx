import { useState } from 'react';
import { Text } from 'react-native';
import * as Location from 'expo-location';
import { parseCoordinates } from '@arna/business-logic';
import { DEFAULT_WORKPLACE_GRACE_MINUTES, type Workplace } from '@arna/validation';
import { Button, Card, ErrorBanner, Field, Segmented, colors, mono } from './ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';

/**
 * Add a workplace from the phone: stand at the place and tap "Use my location here", or paste the
 * "15.5937, 73.8081" you copied from Google Maps. Check-in works within the radius (default 200 m, at most 1000 m).
 */
export function NewWorkplace({ onCreated, onCancel }: { onCreated: (w: Workplace) => void; onCancel?: () => void }) {
  const { workplaces } = useServices();
  const [kind, setKind] = useState<'property' | 'office'>('property');
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [coords, setCoords] = useState('');
  const [radius, setRadius] = useState('200');
  const [busy, setBusy] = useState<'gps' | 'save' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function useHere() {
    setBusy('gps'); setError(null);
    try {
      let perm = await Location.getForegroundPermissionsAsync();
      if (perm.status !== 'granted') perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== 'granted') throw new Error('Allow location for Arna, or paste the coordinates from Google Maps instead.');
      const p = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      setCoords(`${p.coords.latitude.toFixed(6)}, ${p.coords.longitude.toFixed(6)}`);
    } catch (e) { setError(e instanceof Error && e.message.startsWith('Allow') ? e.message : 'Could not read your location. Switch location on, or paste the coordinates from Google Maps.'); }
    finally { setBusy(null); }
  }

  async function save() {
    const parsed = parseCoordinates(coords);
    if (!parsed) return setError('Use "Use my location here", or enter latitude and longitude like 15.5937, 73.8081');
    const r = Number(radius);
    if (!Number.isInteger(r) || r <= 0 || r > 1000) return setError('The radius must be a whole number of metres, at most 1000');
    setBusy('save'); setError(null);
    try {
      const w = await workplaces.create({ name, ...(address.trim() ? { address: address.trim() } : {}), ...parsed, geofenceRadiusM: r, graceMinutes: DEFAULT_WORKPLACE_GRACE_MINUTES, kind });
      setName(''); setAddress(''); setCoords('');
      onCreated(w);
    } catch (e) { setError(errorMessage(e)); } finally { setBusy(null); }
  }

  return (
    <Card>
      <Text style={{ fontWeight: '700', color: colors.ink, marginBottom: 6 }}>New workplace</Text>
      <ErrorBanner message={error} />
      <Segmented value={kind} options={[{ value: 'property', label: 'Hotel property' }, { value: 'office', label: 'Office' }]} onChange={setKind} />
      <Field label="Name" value={name} onChangeText={setName} maxLength={80} />
      <Field label="Address (optional)" value={address} onChangeText={setAddress} multiline />
      <Button title={busy === 'gps' ? 'Finding you…' : 'Use my location here'} icon="locate-outline" variant="secondary" onPress={() => void useHere()} busy={busy === 'gps'} />
      <Field label="Coordinates" value={coords} onChangeText={setCoords} placeholder="15.5937, 73.8081" autoCapitalize="none" hint="Stand at the place and tap the button above, or paste them from Google Maps." />
      {parseCoordinates(coords) ? <Text style={{ color: colors.ok, fontFamily: mono, marginBottom: 8 }}>✓ Location set</Text> : null}
      <Field label="Check-in radius (metres)" value={radius} onChangeText={setRadius} keyboardType="number-pad" hint="Default 200 m, at most 1000 m." />
      <Button title="Add workplace" onPress={() => void save()} busy={busy === 'save'} disabled={!name.trim() || !coords.trim()} />
      {onCancel ? <Button title="Cancel" variant="secondary" onPress={onCancel} /> : null}
    </Card>
  );
}
