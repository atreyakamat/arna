import { Text } from 'react-native';
import { OwnTaskRequests } from '../../components/OwnTaskRequests';
import { Page, Title, colors } from '../../components/ui';

/** Management: every task staff added for themselves that waits for a yes or no. */
export default function OwnTasks() {
  return (
    <Page>
      <Title>Tasks from staff</Title>
      <Text style={{ color: colors.muted, marginBottom: 16 }}>Approve a task to put it on the person’s checklist. You can edit or delete it there afterwards.</Text>
      <OwnTaskRequests />
    </Page>
  );
}
