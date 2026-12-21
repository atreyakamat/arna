import { TaskPhotos } from './TaskPhotos';
import { MessageThread } from './MessageThread';
import { useServices } from '../services';

/** The conversation on one task. Writing is only possible while the task is open. */
export function TaskChat({ itemId, open }: Readonly<{ itemId: string; open: boolean }>) {
  const { assigned } = useServices();
  return (
    <MessageThread
      threadKey={itemId}
      open={open}
      load={() => assigned.messages(itemId)}
      post={(body) => assigned.postMessage({ itemId, body })}
      emptyText={`No messages yet.${open ? ' Write the first one below.' : ''}`}
      closedText="This task is closed, so no new messages."
      header={<TaskPhotos itemId={itemId} open={open} />}
    />
  );
}
