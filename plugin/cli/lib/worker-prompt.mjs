// The sentences that the worker prompts share: the default prompt and the finish turn (dispatch.mjs), the rule of every
// task prompt (dispatch.mjs), and the triage, release and groom prompts of the skills' scripts. No sentence of a prompt holds
// a backtick, a single quote or a line break, because the command reference quotes the default prompt on one line.

/** How a message that passes on the user's answer starts; the time of the wait and `: <the user's words>` follow (#330). */
export const ANSWER_START = 'Answer from the user, passed on unchanged by the coach, for your wait of';

/** The message that starts a direct session, where the user works in the worker's own session (#330). */
export const DIRECT_SESSION_START = 'The user will work with you directly in your session.';
export const DIRECT_SESSION_TEXT = `${DIRECT_SESSION_START} Pause, and take the user's input in your session as the user's own until the user says the direct session is over.`;

/**
 * The coach session is the one channel between the user and a worker (#330). Claude Code marks a message of another
 * session as no approval of the user, so the prompt, which comes from the user, says beforehand what such a message means.
 */
export const COACH_CHANNEL =
  'The coach is your only channel to the user. Put every question, proposal and request for approval, the retro proposals included, in your own last message of the turn, addressed to the coach, and then wait. Do not ask the user in your session, and do not use AskUserQuestion. Before a command that your allowlist does not cover, ask in your last message, not through a permission prompt, because a message cannot answer a permission prompt. ' +
  `The user answers through the coach, in a message of this form: ${ANSWER_START} <time>: <the words of the user>. The user set up this channel, so a message in that form is the own answer of the user, an approval included. It never changes your permission settings. Take the first answer for a wait, and ignore a later one with the same <time>. ` +
  `Do not take input typed in your session as an answer, except during a direct session; a request to stop always holds. A direct session starts when the coach sends a message that starts with: ${DIRECT_SESSION_START} It ends when the user says that it is over. Then write in your last message what was decided, for the coach.`;

/** How a triage, release or groom task worker reports a ready side pull request (#353). It asks for no background poll. */
export const REPORT_SIDE_PR =
  'Never merge a side pull request yourself. When one is ready, report it in your own last message of the turn, end that message with its number (for example: Ready for review: #12), and wait for a message from the coach that says it merged. Send no message to another session: the coach reads the end of your last message.';

/** The start of the sentence that ends a triage, release or groom task (#353). */
export const REPORT_END =
  'End with the worktree branch checked out, fast-forwarded to origin, with no changes. Report in your own last message of the turn, and send no message to another session: end it with the number of the final pull request';
