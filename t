- Pages with in-flight submission/upload or modal state (`WorkspaceArea`, `PostsPage`, `PostComposerPage`, `MediaPage`) define `restore` sanitizers that clear transient flags (`bulkBusy`, `submitting`, open overlays with the command palette's and the shortcut sheet's queries and a shortcut sheet still pending on the palette, uploading attachments, and keyboard modality).

## 7. Signed-out pages' focus

The signed-out pages (`/login` and its second step, `/signup`, `/forgot-password`, `/reset-password`, `/verify-email`, `/confirm-email`, `/invitations/:id`, `/device`) and the workspace creation form (DESIGN.md, Signed-out pages):

- On submit the browser checks what it can (a required field, an email's shape, a new password's `12` characters) and focuses the first invalid field; nothing is sent until they pass.
- When the server refuses what one field holds (an invalid email, a password too short or too long, an address already in use, a wrong code, the device code), its error shows under the field and focus moves to that field (`HtmlCommand.focus` on the field's ref), whose `aria-describedby` reads the error; the error itself is no alert, so it is read once. A refusal about no one field ("The email or the password is incorrect.", a rate limit) is the form's alert above the main action, and focus stays where it was.
- On `/device`, when a session that ended (`401`) swaps Allow for "Sign in", focus moves to that link (`HtmlCommand.focus` on `DeviceSignInLink`), which took the place of the button just pressed (WCAG 2.4.3); the form's alert above it says why.
- When a form gives way to the next form on the same page (the password to the second step's code), focus moves to the new form's first field.
- When a form gives way to its status on the same page (Check your inbox after signing up or asking for a reset link, Email confirmed, a reset or confirmation link that no longer works, the command line connected), focus moves to the page's `h1` (`tabindex="-1"`, `SignedOutHeading`), so a screen reader reads the new state.
