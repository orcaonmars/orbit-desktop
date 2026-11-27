import type { WebContents } from 'electron';
import { waitFor } from './polish-fixture';

/** Real renderer check: typing a draft, switching chats, and returning must not lose it. */
export async function verifyDraftRetention(contents: WebContents): Promise<string> {
  const clickChat = (title: string) => contents.executeJavaScript(
    "(() => { const button = [...document.querySelectorAll('.chat-history-title')].find(element => element.textContent.includes(" +
      JSON.stringify(title) +
    ")); if (!button) throw new Error('Missing fixture chat'); button.click(); })()",
  );
  const type = async (value: string) => {
    await contents.executeJavaScript("document.querySelector('.composer textarea').focus()");
    await contents.insertText(value);
    await waitFor(contents, "document.querySelector('.composer textarea')?.value === " + JSON.stringify(value));
  };
  const equals = (value: string) => "document.querySelector('.composer textarea')?.value === " + JSON.stringify(value);
  await waitFor(contents, "['Update the field guide', 'Draft an email'].every(title => [...document.querySelectorAll('.chat-history-title')].some(element => element.textContent.includes(title)))");
  await clickChat('Update the field guide');
  await waitFor(contents, equals(''));
  await type('First draft remains private to chat A');
  await clickChat('Draft an email');
  await waitFor(contents, equals(''));
  await type('Second draft remains private to chat B');
  await clickChat('Update the field guide');
  await waitFor(contents, equals('First draft remains private to chat A'));
  await clickChat('Draft an email');
  await waitFor(contents, equals('Second draft remains private to chat B'));
  await contents.executeJavaScript("document.querySelector('.sidebar-row').click()");
  await waitFor(contents, equals(''));
  return 'Two unsent drafts survived chat switches; a new chat did not inherit either.';
}
