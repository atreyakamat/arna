import { View } from 'react-native';
import { Empty, Title } from '../components/ui';

export default function Placeholder({ title }: { title: string }) {
  return (
    <View style={{ padding: 20 }}>
      <Title>{title}</Title>
      <Empty title="Coming in a later increment" />
    </View>
  );
}
