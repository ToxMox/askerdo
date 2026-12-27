// Shared by manual and connected checks. No private text is interpolated.
export const completionAdvice = [
  'Before finishing, compare the requested outcome and latest user directions with what you completed and verified.',
  'Respect pauses, cancellations, handoffs and scope limits. A question or an open task alone does not assign more work.',
  'If authorized work remains, take the next concrete step now and continue through the remaining work and checks.',
  'A milestone, progress report or reply footer does not establish completion.',
  'If a decision is pending, continue only work that does not depend on it.',
  'If done or unable to proceed, finish with the result or the specific input needed.',
].join(' ');

export const reviewReason = 'AskerDo finish check. ' + completionAdvice;
