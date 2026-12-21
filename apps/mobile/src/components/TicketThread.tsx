import { MessageThread } from './MessageThread';
import { useServices } from '../services';

/** The conversation on one ticket. Writing is only possible while the ticket is open. */
export function TicketThread({ ticketId, open }: Readonly<{ ticketId: string; open: boolean }>) {
  const { tickets } = useServices();
  return (
    <MessageThread
      threadKey={ticketId}
      open={open}
      load={() => tickets.messages(ticketId)}
      post={(body) => tickets.post({ ticketId, body })}
      emptyText={`No replies yet.${open ? ' Write below.' : ''}`}
      closedText="This ticket is closed, so no new messages."
      fieldHint="Type it, or speak it with your keyboard's microphone."
    />
  );
}
