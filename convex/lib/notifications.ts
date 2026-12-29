import type { CalendarDate } from "./dates";
import type { RequestEventType } from "./eventKeys";

// Notification content, built in Convex when n8n claims an event, so the
// webhook itself carries no personal data and the text reflects the state at
// send time. Plain text only.

export type NotificationContext = {
  toolName: string;
  startDate: CalendarDate;
  endDate: CalendarDate;
  borrowerName: string;
  ownerName: string;
  decisionReason?:
    "owner_decision" | "superseded" | "tool_removed" | "borrower_cancelled";
};

export type NotificationRecipientRole = "owner" | "borrower";

export type NotificationContent = {
  recipientRole: NotificationRecipientRole;
  subject: string;
  text: string;
};

const DECLINE_REASONS = {
  owner_decision: "The owner declined it.",
  superseded: "The owner approved another request for overlapping dates.",
  tool_removed: "The listing was removed.",
  borrower_cancelled: "It was cancelled.",
} as const;

export function recipientRoleFor(
  type: RequestEventType,
): NotificationRecipientRole {
  return type === "request.created" || type === "request.cancelled"
    ? "owner"
    : "borrower";
}

export function composeNotification(
  type: RequestEventType,
  c: NotificationContext,
): NotificationContent {
  const dates = `${c.startDate} to ${c.endDate}`;
  switch (type) {
    case "request.created":
      return {
        recipientRole: "owner",
        subject: `New request for your ${c.toolName}`,
        text: `${c.borrowerName} asked to borrow your ${c.toolName} from ${dates}. Review it in LendLoop under Incoming requests.`,
      };
    case "request.approved":
      return {
        recipientRole: "borrower",
        subject: `Approved: ${c.toolName}`,
        text: `${c.ownerName} approved your request to borrow the ${c.toolName} from ${dates}. Open the loan in LendLoop to arrange the handover.`,
      };
    case "request.declined":
      return {
        recipientRole: "borrower",
        subject: `Request declined: ${c.toolName}`,
        text: `Your request to borrow the ${c.toolName} from ${dates} was declined. ${DECLINE_REASONS[c.decisionReason ?? "owner_decision"]}`,
      };
    case "request.cancelled":
      return {
        recipientRole: "owner",
        subject: `Request cancelled: ${c.toolName}`,
        text: `${c.borrowerName} cancelled their request to borrow your ${c.toolName} from ${dates}.`,
      };
  }
}

export type ReminderContext = {
  toolName: string;
  dueDate: CalendarDate;
  daysOverdue: number;
  lenderName: string;
};

/** Daily reminder to the borrower of an overdue loan. */
export function composeOverdueReminder(
  c: ReminderContext,
): NotificationContent {
  const days = c.daysOverdue === 1 ? "1 day" : `${c.daysOverdue} days`;
  return {
    recipientRole: "borrower",
    subject: `Reminder: please return the ${c.toolName}`,
    text: `The ${c.toolName} you borrowed from ${c.lenderName} was due back on ${c.dueDate} and is now ${days} overdue. Please return it as soon as you can, or contact the lender from the loan page in LendLoop.`,
  };
}
